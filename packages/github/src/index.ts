import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod/mini";
import { articleFiles, discoverStore, livePosts } from "./article-storage";
import {
  publicSections,
  reservedSections,
  rewriteFiles,
} from "./rewrite-paths";
import { GithubError, readJson } from "./http";
import {
  analyzeRepository,
  connectedRepository,
  repositoryFiles,
  repositoryOption,
  type ConnectedRepository,
  type RepositoryOption,
} from "@repo/contracts";

import {
  openRepository,
  request,
  type App,
  type Config,
} from "./repository-client";
export {
  appCredentials,
  githubConfig,
  repositoryAccess,
} from "./repository-client";
export { GithubError };
export {
  repositoryArchive,
  repositorySource,
  safeSourceText,
  safePublicationPath,
} from "./native-source";
export { publishRepository } from "./publish";
export { validateSourceChanges } from "./source-validation";

export async function authorizedRepositories(
  config: Config,
  code: string,
  verifier: string,
  redirect: string,
  selected: number | null,
) {
  const response = await readJson(
    "oauth",
    fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      headers: { Accept: "application/json" },
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        code,
        code_verifier: verifier,
        redirect_uri: redirect,
      }),
    }),
  );
  const { access_token: token } = z
    .object({ access_token: z.string() })
    .parse(response);
  const { login } = z
    .object({ login: z.string() })
    .parse(await request("resource", "/user", token));
  const options: RepositoryOption[] = [];
  for (let page = 1; page <= 10; page++) {
    const { installations } = z
      .object({
        installations: z.array(
          z.object({
            id: z.int(),
            app_id: z.int(),
            suspended_at: z.nullable(z.string()),
          }),
        ),
      })
      .parse(
        await request(
          "resource",
          "/user/installations?per_page=100&page=" + page,
          token,
        ),
      );
    for (const i of installations) {
      if (
        String(i.app_id) !== config.id ||
        i.suspended_at ||
        (selected !== null && selected !== i.id)
      )
        continue;
      for (let n = 1; n <= 20; n++) {
        const { repositories } = z
          .object({
            repositories: z.array(
              z.object({
                id: z.int(),
                full_name: z.string(),
                archived: z.boolean(),
                disabled: z.boolean(),
              }),
            ),
          })
          .parse(
            await request(
              "resource",
              "/user/installations/" +
                i.id +
                "/repositories?per_page=100&page=" +
                n,
              token,
            ),
          );
        for (const r of repositories) {
          if (!r.archived && !r.disabled)
            options.push(
              repositoryOption.parse({
                installationId: i.id,
                repositoryId: r.id,
                fullName: r.full_name,
              }),
            );
        }
        if (repositories.length < 100) break;
      }
    }
    if (installations.length < 100) break;
  }
  return { options, login };
}

export async function checkRepository(app: App, repo: ConnectedRepository) {
  try {
    const head = await openRepository(app, repo, "read");
    return head.branch === repo.branch &&
      head.sha === repo.sha &&
      head.protectedBranch === repo.report.protectedBranch
      ? "ready"
      : "changed";
  } catch (error) {
    if (error instanceof GithubError && error.code === "GITHUB_ACCESS")
      return "revoked";
    throw error;
  }
}

async function deployments(get: (path: string) => Promise<unknown>) {
  const list = z
    .array(z.object({ id: z.int(), environment: z.string() }))
    .parse(await get("/deployments?per_page=20"));
  for (const item of list
    .filter((d) => /^(production|prod)$/i.test(d.environment))
    .slice(0, 3)) {
    const [last] = z
      .array(
        z.object({ state: z.string(), environment_url: z.nullish(z.string()) }),
      )
      .parse(await get("/deployments/" + item.id + "/statuses?per_page=1"));
    if (last?.state === "success" && last.environment_url)
      return [last.environment_url];
  }
  return [];
}

async function repositoryTree(
  get: (path: string) => Promise<unknown>,
  sha: string,
) {
  const treeData = await get("/git/trees/" + sha + "?recursive=1");
  const { tree, truncated } = z
    .object({
      truncated: z.boolean(),
      tree: z.array(
        z.object({
          path: z.string(),
          type: z.string(),
          mode: z.string(),
          sha: z.string(),
          size: z.optional(z.int()),
        }),
      ),
    })
    .parse(treeData);
  const blobs = new Map(
    tree
      .filter((b) => b.type === "blob" && b.mode.startsWith("100"))
      .map((b) => [b.path, b]),
  );
  const paths = [...blobs.keys()];
  const files: Record<string, string> = {};
  async function loadFiles(candidates: string[]) {
    for (let i = 0; i < candidates.length; i += 6) {
      await Promise.all(
        candidates.slice(i, i + 6).map(async (path) => {
          const blob = blobs.get(path);
          if (!blob?.size || blob.size > 192_000) return;
          const body = z
            .object({ content: z.string(), encoding: z.literal("base64") })
            .parse(await get("/git/blobs/" + blob.sha));
          files[path] = Buffer.from(body.content, "base64").toString("utf8");
        }),
      );
    }
  }
  return { paths, files, loadFiles, truncated };
}

export async function repositoryCrawlSections(
  app: App,
  repository: ConnectedRepository,
) {
  const client = await openRepository(app, repository, "read");
  try {
    if (client.branch !== repository.branch) return [];
    const { files, loadFiles } = await repositoryTree(client.get, client.sha);
    await loadFiles(rewriteFiles(repository.report.root));
    return publicSections(files);
  } finally {
    await client.revoke();
  }
}

export async function inspectRepository(
  app: App,
  option: RepositoryOption,
  login: string | null,
  site: Pick<
    Parameters<typeof analyzeRepository>[0],
    "hostname" | "brand" | "sitePages"
  >,
): Promise<ConnectedRepository> {
  const { get, branch, sha, protectedBranch, homepage } = await openRepository(
    app,
    option,
    "inspect",
  );
  if (
    login &&
    login.toLowerCase() !== option.fullName.split("/")[0]?.toLowerCase()
  ) {
    const { permission } = z
      .object({ permission: z.string() })
      .parse(
        await get(
          "/collaborators/" + encodeURIComponent(login) + "/permission",
        ),
      );
    if (!["admin", "write", "maintain"].includes(permission))
      throw new GithubError("GITHUB_ACCESS");
  }
  const [{ paths, files, loadFiles, truncated }, deploymentUrls] =
    await Promise.all([repositoryTree(get, sha), deployments(get)]);
  await loadFiles(repositoryFiles(paths));
  const context = {
    ...site,
    homepage,
    protectedBranch,
    paths,
    files,
    truncated,
    deploymentUrls,
  };
  const initial = analyzeRepository(context);
  const posts = livePosts(site.hostname, site.sitePages ?? []);
  const candidates =
    initial.status === "unrelated"
      ? []
      : articleFiles(paths, initial.root, posts);
  await loadFiles(candidates.filter((p) => !Object.hasOwn(files, p)));
  const store = discoverStore(
    posts,
    Object.fromEntries(
      candidates.flatMap((path) => (files[path] ? [[path, files[path]]] : [])),
    ),
  );
  const report = candidates.length
    ? analyzeRepository({ ...context, store: store ?? undefined })
    : initial;
  if (
    report.status === "ready" &&
    posts.length &&
    !store &&
    report.format !== "Page routes"
  ) {
    report.status = "attention";
    report.reason =
      "The article folder could not be matched to live URLs and titles. Check the collection before publishing.";
  }
  if (report.status === "blog_required") {
    await loadFiles(
      rewriteFiles(report.root).filter((path) => !Object.hasOwn(files, path)),
    );
    report.reservedSections = reservedSections(report.root, paths, files);
  }
  return connectedRepository.parse({
    installationId: option.installationId,
    repositoryId: option.repositoryId,
    fullName: option.fullName,
    branch,
    sha,
    report,
  });
}

export function validWebhook(
  secret: string,
  body: Uint8Array,
  signature: string | undefined,
) {
  if (!secret || !signature || !/^sha256=[a-f0-9]{64}$/.test(signature))
    return false;
  const expected = createHmac("sha256", secret).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(7), "hex"));
}
