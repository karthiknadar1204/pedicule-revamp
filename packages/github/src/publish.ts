import { createHash } from "node:crypto";
import { type ConnectedRepository } from "@repo/contracts";
import { z } from "zod/mini";
import { GithubError } from "./http";
import {
  assertHead,
  openRepository,
  type App,
  type Client,
} from "./repository-client";
import {
  fileLimit,
  readLimit,
  readSources,
  safePublicationPath,
  safeSourceText,
  treeEntries,
  type Entry,
} from "./native-source";

type Ref = { branch: string; sha: string };
type Publication = { title: string; files: Record<string, string>; base?: Ref };
const sha = z.string().check(z.regex(/^[0-9a-f]{40}$/));
const object = z.object({ sha });
const commit = z.object({ sha, tree: object, parents: z.array(object) });
const side = z.object({
  sha,
  ref: z.string(),
  repo: z.nullable(z.object({ id: z.int() })),
});
const pull = z.object({
  number: z.int().check(z.positive()),
  state: z.string(),
  head: side,
  base: side,
});

export function publicationPlan(repo: ConnectedRepository, input: Publication) {
  const title = input.title.trim().replace(/\s+/g, " ").replaceAll("@", "＠");
  const base = input.base ?? { branch: repo.branch, sha: repo.sha };
  if (
    input.base &&
    (!/^pedicule\/content-[a-f0-9]{24}$/.test(base.branch) ||
      !sha.safeParse(base.sha).success ||
      base.branch === repo.branch)
  )
    throw new GithubError("GITHUB_UNSAFE");
  const paths = Object.keys(input.files).sort();
  if (
    !title ||
    title.length > 250 ||
    !safeSourceText(title) ||
    !paths.length ||
    !["ready", "blog_required"].includes(repo.report.status)
  )
    throw new GithubError("GITHUB_UNSAFE");
  let size = 0;
  const seen = new Set<string>();
  const tree = paths.map((path) => {
    const content = input.files[path]!;
    if (
      !safePublicationPath(path, repo.report.root) ||
      !content.trim() ||
      !safeSourceText(content) ||
      seen.has(path.toLowerCase())
    )
      throw new GithubError("GITHUB_UNSAFE");
    size += Buffer.byteLength(content);
    if (
      Buffer.byteLength(content) > fileLimit ||
      paths.length > 48 ||
      size > readLimit
    )
      throw new GithubError("GITHUB_TOO_LARGE");
    seen.add(path.toLowerCase());
    return { path, content, type: "blob", mode: "100644" };
  });
  const digest = createHash("sha256")
    .update(JSON.stringify([repo.repositoryId, base.branch, base.sha, tree]))
    .digest("hex");
  return {
    title,
    tree,
    base,
    branch: "pedicule/content-" + digest.slice(0, 24),
  };
}

export function validatePaths(entries: Map<string, Entry>, paths: string[]) {
  const index = new Map(
    [...entries].map(([path, entry]) => [path.toLowerCase(), entry]),
  );
  for (const path of paths) {
    const segments = path.split("/");
    for (let depth = 1; depth <= segments.length; depth++) {
      const prefix = segments.slice(0, depth).join("/");
      const entry = index.get(prefix.toLowerCase());
      if (
        entry &&
        (entry.path !== prefix ||
          (depth === segments.length
            ? entry.mode !== "100644"
            : entry.type !== "tree"))
      )
        throw new GithubError("GITHUB_UNSAFE");
    }
  }
}

async function refSha(client: Client, branch: string) {
  const ref = z
    .object({ ref: z.string(), object })
    .parse(await client.get("/git/ref/heads/" + branch));
  if (ref.ref !== "refs/heads/" + branch)
    throw new GithubError("GITHUB_CHANGED");
  return ref.object.sha;
}

async function verifyBase(
  client: Client,
  repo: ConnectedRepository,
  base: Ref,
) {
  assertHead(await client.latest(), repo);
  if (
    base.branch !== repo.branch &&
    (await refSha(client, base.branch)) !== base.sha
  )
    throw new GithubError("GITHUB_CHANGED");
}

async function existingPull(
  client: Client,
  repo: ConnectedRepository,
  branch: string,
) {
  const owner = repo.fullName.split("/")[0]!;
  const query = new URLSearchParams({
    state: "all",
    head: owner + ":" + branch,
  });
  const list = z.array(pull).parse(await client.get("/pulls?" + query));
  if (list.length > 1 || (list[0] && list[0].state !== "open"))
    throw new GithubError("GITHUB_CHANGED");
  return list[0];
}

function matchesPull(
  request: z.infer<typeof pull>,
  repo: ConnectedRepository,
  head: Ref,
  base: Ref,
) {
  return (
    request.state === "open" &&
    request.head.repo?.id === repo.repositoryId &&
    request.base.repo?.id === repo.repositoryId &&
    request.head.ref === head.branch &&
    request.head.sha === head.sha &&
    request.base.ref === base.branch &&
    request.base.sha === base.sha
  );
}

async function verifyPull(
  client: Client,
  repo: ConnectedRepository,
  number: number,
  head: Ref,
  base: Ref,
) {
  const current = pull.parse(await client.get("/pulls/" + number));
  if (current.number !== number || !matchesPull(current, repo, head, base))
    throw new GithubError("GITHUB_CHANGED");
}

function collision(error: unknown) {
  return (
    error instanceof GithubError &&
    (error.status === 422 || error.status === 409)
  );
}

async function ensureBranch(
  client: Client,
  plan: ReturnType<typeof publicationPlan>,
  tree: string,
  guard: () => Promise<void>,
) {
  const { branch, base, title } = plan;
  await guard();
  const made = object.parse(
    await client.post("/git/commits", {
      message: title,
      tree,
      parents: [base.sha],
    }),
  );
  await guard();
  try {
    await client.post("/git/refs", {
      ref: "refs/heads/" + branch,
      sha: made.sha,
    });
  } catch (error) {
    if (!collision(error)) throw error;
  }
  return await refSha(client, branch);
}

export async function publishRepository(
  app: App,
  repo: ConnectedRepository,
  input: Publication,
  guard: () => Promise<void>,
) {
  const plan = publicationPlan(repo, input);
  const { branch, base, title, tree } = plan;
  const client = await openRepository(app, repo, "publish");
  try {
    assertHead(client, repo);
    const parent = commit.parse(await client.get("/git/commits/" + base.sha));
    if (
      parent.sha !== base.sha ||
      (input.base &&
        (parent.parents.length !== 1 || parent.parents[0]?.sha !== repo.sha))
    )
      throw new GithubError("GITHUB_CHANGED");
    const setup = input.base
      ? await existingPull(client, repo, base.branch)
      : undefined;
    if (input.base && (!setup || !matchesPull(setup, repo, base, repo)))
      throw new GithubError("GITHUB_CHANGED");
    const initial = await treeEntries(client, parent.tree.sha);
    if (initial.sha !== parent.tree.sha)
      throw new GithubError("GITHUB_CHANGED");
    const paths = tree.map((entry) => entry.path);
    validatePaths(initial.entries, paths);
    const originals = await readSources(
      client,
      initial.entries,
      repo.report.root,
      paths,
    );
    if (
      paths.some(
        (path) => initial.entries.has(path) && !Object.hasOwn(originals, path),
      )
    )
      throw new GithubError("GITHUB_UNSAFE");
    let request = await existingPull(client, repo, branch);
    await guard();
    const next = object.parse(
      await client.post("/git/trees", { base_tree: initial.sha, tree }),
    );
    if (next.sha === initial.sha) throw new GithubError("GITHUB_CHANGED");
    await verifyBase(client, repo, base);
    const head = request
      ? await refSha(client, branch)
      : await ensureBranch(client, plan, next.sha, guard);
    const actual = commit.parse(await client.get("/git/commits/" + head));
    if (
      actual.sha !== head ||
      actual.tree.sha !== next.sha ||
      actual.parents.length !== 1 ||
      actual.parents[0]?.sha !== base.sha
    )
      throw new GithubError("GITHUB_CHANGED");
    if (!request) {
      await verifyBase(client, repo, base);
      if (setup) await verifyPull(client, repo, setup.number, base, repo);
      if ((await refSha(client, branch)) !== head)
        throw new GithubError("GITHUB_CHANGED");
      await guard();
      try {
        request = pull.parse(
          await client.post("/pulls", {
            head: branch,
            base: base.branch,
            title,
            body:
              "Generated by Pedicule from the verified preview at `" +
              base.sha +
              "`.",
          }),
        );
      } catch (error) {
        if (!collision(error)) throw error;
        request = await existingPull(client, repo, branch);
        if (!request) throw error;
      }
    }
    if (setup) await verifyPull(client, repo, setup.number, base, repo);
    await verifyPull(client, repo, request.number, { branch, sha: head }, base);
    return {
      branch,
      sha: head,
      number: request.number,
      url: "https://github.com/" + repo.fullName + "/pull/" + request.number,
    };
  } finally {
    await client.revoke();
  }
}
