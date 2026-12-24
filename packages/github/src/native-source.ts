import { safeRepositoryPath, type ConnectedRepository } from "@repo/contracts";
import { z } from "zod/mini";
import { GithubError } from "./http";
import {
  assertHead,
  openRepository,
  type App,
  type Client,
} from "./repository-client";

export const fileLimit = 512 * 1024;
export const readLimit = 4 * 1024 * 1024;

const privatePath =
  /(^|\/)(?:\.|\((?:auth|app|private|admin|dashboard|internal)\)|(?:api|oauth|secrets?|config-service|keys?|payments?|webhook|openai|stripe|instrumentation|posthog|server|session|env|auth|admin|login|signin|sign-in|signup|sign-up|dashboard|account|billing|internal|private|database|db|migrations?|prisma|drizzle|generated|scripts?|functions|webhooks?|workers?|vendor|node_modules|configurations)(?:\/|[-._]))/i;
const sourceExtension =
  /\.(?:[cm]?[jt]sx?|html?|css|s[ac]ss|less|astro|vue|svelte|mdx?|markdown|json|xml|yaml|yml|toml|liquid|njk|hbs|ejs|erb|templ|twig|gohtml|txt|svg)$/i;
const disallowedWrite =
  /(?:^|\/)(?:.*\.config|(?:readme|license|changelog|codeowners|package(?:-lock)?|tsconfig(?:\..+)?|jsconfig|components|turbo|wrangler|vercel|netlify|robots|middleware|proxy|instrumentation(?:-client)?|route|actions?|server|_app|_document|_error|global-error|error|loading|layout|app|main|root|hooks|(?:next|node)-env|service[-.]worker|sw|_redirects|_headers))\.[^/]+$|\.(?:d\.[cm]?ts|test\.[^/]+|spec\.[^/]+|ya?ml|toml|txt|svg)$/i;
const secrets =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|xox[baprs]-|sk-(?:live-|proj-)?|AIza|sk_live_|rk_live_)[a-zA-Z0-9_.-]{16,}|\beyJ[\w-]{12,}\.[\w-]{12,}\.[\w-]+|\b\w+:\/\/[^\s/:@"'<>]+:[^/\s"'<>]+@|(?:api[_-]?key|access[_-]?token|secret|password|private[_-]?key|auth[_-]?token|database[_-]?url)["']?\s*[:=]\s*["'\x60][^"'\x60\r\n]{4,}["'\x60]|\bBearer\s+[\w+./=-]{12,}/i;

export function safeSourceText(content: string) {
  return (
    !content.includes("\0") &&
    !/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/.test(content) &&
    !secrets.test(content)
  );
}

function inside(path: string, root: string) {
  return root === "." || path.startsWith(root + "/");
}

export function sourcePath(path: string, root: string) {
  const shared =
    /^(?:packages|libs)\/(?:ui|design-system|theme|components|styles)\//i.test(
      path,
    );
  return (
    (inside(path, root) || shared) &&
    safeRepositoryPath(path) &&
    !privatePath.test(path) &&
    sourceExtension.test(path) &&
    !/(?:^|\/)(?:AGENTS|CLAUDE|GEMINI|CONTRIBUTING|SECURITY|CODE_OF_CONDUCT)\.md$/i.test(
      path,
    ) &&
    !/(?:^|[-._])(?:webhooks?|server|auth|session|payments?|private|secret|admin|internal)\./i.test(
      path,
    ) &&
    !/(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$/.test(path)
  );
}

export function safePublicationPath(path: string, root: string) {
  return (
    inside(path, root) && sourcePath(path, root) && !disallowedWrite.test(path)
  );
}

const treeEntry = z.object({
  type: z.string(),
  mode: z.string(),
  sha: z.string().check(z.regex(/^[0-9a-f]{40}$/)),
  path: z.string(),
  size: z.optional(z.int().check(z.nonnegative())),
});

export type Entry = z.infer<typeof treeEntry>;

export async function treeEntries(client: Client, sha: string) {
  const result = z
    .object({
      sha: z.string().check(z.regex(/^[0-9a-f]{40}$/)),
      truncated: z.boolean(),
      tree: z.array(treeEntry),
    })
    .parse(await client.get("/git/trees/" + sha + "?recursive=1"));
  if (result.truncated) throw new GithubError("GITHUB_TOO_LARGE");
  return {
    sha: result.sha,
    entries: new Map(result.tree.map((entry) => [entry.path, entry])),
  };
}

export function readable(entry: Entry, root: string) {
  return (
    entry.type === "blob" &&
    (entry.mode === "100644" || entry.mode === "100755") &&
    entry.size !== undefined &&
    entry.size <= fileLimit &&
    sourcePath(entry.path, root)
  );
}

export async function readSources(
  client: Client,
  tree: Map<string, Entry>,
  root: string,
  paths: string[],
) {
  const selected = [...new Set(paths)]
    .map((path) => tree.get(path))
    .filter((entry): entry is Entry => !!entry && readable(entry, root));
  if (
    selected.length > 48 ||
    selected.reduce((total, entry) => total + entry.size!, 0) > readLimit
  )
    throw new GithubError("GITHUB_TOO_LARGE");
  const results: Record<string, string> = {};
  for (let index = 0; index < selected.length; index += 6) {
    await Promise.all(
      selected.slice(index, index + 6).map(async (file) => {
        const blob = z
          .object({
            sha: z.string(),
            encoding: z.literal("base64"),
            content: z.string(),
          })
          .parse(await client.get("/git/blobs/" + file.sha));
        const bytes = Buffer.from(blob.content, "base64");
        if (blob.sha !== file.sha || bytes.byteLength !== file.size)
          throw new GithubError("GITHUB_CHANGED");
        let text: string;
        try {
          text = new TextDecoder("utf-8", {
            fatal: true,
            ignoreBOM: true,
          }).decode(bytes);
        } catch {
          return;
        }
        if (safeSourceText(text)) results[file.path] = text;
      }),
    );
  }
  return results;
}

export async function repositorySource(app: App, repo: ConnectedRepository) {
  const client = await openRepository(app, repo, "read");
  assertHead(client, repo);
  const { entries } = await treeEntries(client, repo.sha);
  const root = repo.report.root;
  return {
    writable: client.writable,
    close: client.revoke,
    paths: [...entries.values()]
      .filter((file) => readable(file, root))
      .map((file) => file.path),
    read: (paths: string[]) => readSources(client, entries, root, paths),
  };
}

export async function repositoryArchive(app: App, repo: ConnectedRepository) {
  const client = await openRepository(app, repo, "read");
  try {
    assertHead(client, repo);
    return await client.archive(repo.sha);
  } finally {
    await client.revoke();
  }
}
