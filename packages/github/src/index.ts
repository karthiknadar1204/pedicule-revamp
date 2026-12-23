import { createHmac, sign, timingSafeEqual } from "node:crypto";
import { z } from "zod/mini";
import { articleFiles, discoverStore, livePosts } from "./article-storage";
import {
  analyzeRepository,
  connectedRepository,
  repositoryFiles,
  repositoryOption,
  type ConnectedRepository,
  type RepositoryOption,
} from "@repo/contracts";

type Environment = Record<string, string | undefined>;
export function appCredentials(env: Environment) {
  const id = env.GITHUB_APP_ID;
  const key = env.GITHUB_APP_PRIVATE_KEY_BASE64;
  return id && /^\d+$/.test(id) && key ? { id, key } : null;
}
export function githubConfig(env: Environment) {
  const app = appCredentials(env);
  const slug = env.GITHUB_APP_SLUG;
  const clientId = env.GITHUB_APP_CLIENT_ID;
  const clientSecret = env.GITHUB_APP_CLIENT_SECRET;
  if (!app || !slug || !/^[\w-]+$/.test(slug) || !clientId || !clientSecret)
    return null;
  return { ...app, slug, clientId, clientSecret };
}
type App = NonNullable<ReturnType<typeof appCredentials>>;
type Config = NonNullable<ReturnType<typeof githubConfig>>;

export class GithubError extends Error {
  constructor(
    readonly code: "GITHUB_ACCESS" | "GITHUB_UNAVAILABLE" | "GITHUB_CHANGED",
  ) {
    super(code);
  }
}

function bearer(app: App) {
  const now = Math.floor(Date.now() / 1000);
  const part = (v: object) =>
    Buffer.from(JSON.stringify(v)).toString("base64url");
  const body =
    part({ alg: "RS256", typ: "JWT" }) +
    "." +
    part({ iss: app.id, iat: now - 60, exp: now + 480 });
  const signature = sign(
    "RSA-SHA256",
    Buffer.from(body),
    Buffer.from(app.key, "base64"),
  );
  return body + "." + signature.toString("base64url");
}

async function request(path: string, token: string, body?: object) {
  const response = await fetch("https://api.github.com" + path, {
    method: body ? "POST" : "GET",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: "Bearer " + token,
      Accept: "application/vnd.github+json",
      "User-Agent": "Pedicule",
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    await response.body?.cancel();
    if ([404, 410, 422].includes(response.status))
      throw new GithubError("GITHUB_ACCESS");
    throw new GithubError("GITHUB_UNAVAILABLE");
  }
  return response.json() as Promise<unknown>;
}

export async function authorizedRepositories(
  config: Config,
  code: string,
  verifier: string,
  redirect: string,
  selected: number | null,
) {
  const response = await fetch("https://github.com/login/oauth/access_token", {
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
  });
  if (!response.ok) throw new GithubError("GITHUB_ACCESS");
  const { access_token: token } = z
    .object({ access_token: z.string() })
    .parse(await response.json());
  const { login } = z
    .object({ login: z.string() })
    .parse(await request("/user", token));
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
        await request("/user/installations?per_page=100&page=" + page, token),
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

export async function repositoryAccess(app: App, option: RepositoryOption) {
  try {
    const { id, suspended_at } = z
      .object({ id: z.int(), suspended_at: z.nullable(z.string()) })
      .parse(
        await request(
          "/repos/" + option.fullName + "/installation",
          bearer(app),
        ),
      );
    return id === option.installationId && suspended_at === null
      ? "active"
      : "revoked";
  } catch (error) {
    return error instanceof GithubError && error.code === "GITHUB_ACCESS"
      ? "revoked"
      : "unknown";
  }
}

async function openRepository(app: App, option: RepositoryOption) {
  const grant = await repositoryAccess(app, option);
  if (grant !== "active")
    throw new GithubError(
      grant === "revoked" ? "GITHUB_ACCESS" : "GITHUB_UNAVAILABLE",
    );
  const { token } = z.object({ token: z.string() }).parse(
    await request(
      "/app/installations/" + option.installationId + "/access_tokens",
      bearer(app),
      {
        repository_ids: [option.repositoryId],
        permissions: {
          contents: "read",
          metadata: "read",
          deployments: "read",
        },
      },
    ),
  );
  const base = "/repos/" + option.fullName;
  const get = (path: string) => request(base + path, token);
  const repo = z
    .object({
      id: z.int(),
      full_name: z.string(),
      default_branch: z.string(),
      homepage: z.nullable(z.string()),
      archived: z.boolean(),
      disabled: z.boolean(),
    })
    .parse(await get(""));
  if (
    repo.id !== option.repositoryId ||
    repo.full_name !== option.fullName ||
    repo.archived ||
    repo.disabled
  )
    throw new GithubError("GITHUB_ACCESS");
  const branch = repo.default_branch;
  const info = z
    .object({ protected: z.boolean(), commit: z.object({ sha: z.string() }) })
    .parse(await get("/branches/" + encodeURIComponent(branch)));
  return {
    get,
    homepage: repo.homepage,
    branch,
    sha: info.commit.sha,
    protectedBranch: info.protected,
  };
}

export async function checkRepository(app: App, repo: ConnectedRepository) {
  try {
    const head = await openRepository(app, repo);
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
  const [treeData, deploymentUrls] = await Promise.all([
    get("/git/trees/" + sha + "?recursive=1"),
    deployments(get),
  ]);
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
  if (report.status === "ready" && posts.length && !store) {
    report.status = "attention";
    report.reason =
      "The article folder could not be matched to live URLs and titles. Check the collection before publishing.";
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
