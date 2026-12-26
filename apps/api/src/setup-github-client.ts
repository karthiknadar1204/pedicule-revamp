import { downloadArchive } from "./repository-archive";
import { sign } from "node:crypto";
import { verificationBody } from "@repo/google";
import {
  setupRepository,
  setupRepositoryOption,
  type SetupRepository,
  type SetupRepositoryOption,
} from "@repo/contracts";
import { WorkspaceError } from "@repo/db";
import { z } from "zod/mini";

export function githubApp(env: Record<string, string | undefined>) {
  const {
    GITHUB_APP_ID: id,
    GITHUB_APP_PRIVATE_KEY_BASE64: key,
    GITHUB_APP_SLUG: slug,
    GITHUB_APP_CLIENT_ID: clientId,
    GITHUB_APP_CLIENT_SECRET: clientSecret,
  } = env;
  if (
    !id ||
    !/^\d+$/.test(id) ||
    !key ||
    !slug ||
    !/^[\w-]+$/.test(slug) ||
    !clientId ||
    !clientSecret
  )
    return null;
  return { id, key, slug, clientId, clientSecret };
}
type App = NonNullable<ReturnType<typeof githubApp>>;
type Installer = Pick<SetupRepository, "login" | "githubUserId">;
const id = setupRepositoryOption.shape.repositoryId;
const level = z.optional(z.string());
const permissions = z.object({
  admin: z.optional(z.boolean()),
  maintain: z.optional(z.boolean()),
  push: z.optional(z.boolean()),
});
const githubUser = z.object({ id, login: setupRepository.shape.login });
const permission = z.object({
  permission: level,
  user: z.nullish(z.object({ id, permissions: z.nullish(permissions) })),
});
const repository = z.object({
  id,
  full_name: setupRepositoryOption.shape.fullName,
  disabled: z.boolean(),
  archived: z.boolean(),
});
const installation = z.object({
  id,
  app_id: id,
  permissions: z.object({
    contents: level,
    pull_requests: level,
    deployments: level,
    pages: level,
  }),
  suspended_at: z.nullable(z.string()),
});

function bearer(app: App) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (obj: object) =>
    Buffer.from(JSON.stringify(obj)).toString("base64url");
  const payload =
    encode({ alg: "RS256", typ: "JWT" }) +
    "." +
    encode({ iss: app.id, iat: now - 60, exp: now + 480 });
  const signature = sign(
    "RSA-SHA256",
    Buffer.from(payload),
    Buffer.from(app.key, "base64"),
  );
  return payload + "." + signature.toString("base64url");
}

export async function githubRequest<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof WorkspaceError) throw error;
    throw new WorkspaceError(409, "GITHUB_UNAVAILABLE");
  }
}

export function githubFailure(
  status: number,
  headers: Headers,
  message: string,
) {
  if (status >= 300 && status < 400) return "GITHUB_CHANGED";
  if (status === 409) return "GITHUB_EMPTY";
  if (status === 404 || status === 422) return "GITHUB_ACCESS";
  if (
    status === 403 &&
    !headers.has("retry-after") &&
    headers.get("x-ratelimit-remaining") !== "0" &&
    !/rate limit/i.test(message)
  )
    return "GITHUB_ACCESS";
  return "GITHUB_UNAVAILABLE";
}

async function request(token: string, path: string, body?: object) {
  const response = await fetch("https://api.github.com" + path, {
    method: body ? "POST" : "GET",
    redirect: "manual",
    signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: "Bearer " + token,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "User-Agent": "Pedicule",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    const message = response.status === 403 ? await response.text() : "";
    if (!response.bodyUsed) await response.body?.cancel();
    throw new WorkspaceError(
      409,
      githubFailure(response.status, response.headers, message),
    );
  }
  return response.json();
}

async function appToken(
  app: App,
  installationId: number,
  repositoryId: number | null,
  permission: "read" | "write",
) {
  const { token } = z.object({ token: z.string().check(z.minLength(1)) }).parse(
    await request(
      bearer(app),
      "/app/installations/" + installationId + "/access_tokens",
      repositoryId
        ? {
            repository_ids: [repositoryId],
            permissions: { contents: permission },
          }
        : { permissions: { metadata: "read" } },
    ),
  );
  return token;
}

function pushAllowed(access: z.infer<typeof permissions>) {
  return !!(access.admin || access.maintain || access.push);
}

export function installerAccess(result: unknown, userId: number) {
  const data = permission.parse(result);
  if (data.permission && ["none", "read", "triage"].includes(data.permission))
    return false;
  if (!data.user) throw new WorkspaceError(409, "GITHUB_UNAVAILABLE");
  if (data.user.id !== userId) return false;
  if (data.permission)
    return ["admin", "maintain", "write"].includes(data.permission);
  if (data.user.permissions) return pushAllowed(data.user.permissions);
  throw new WorkspaceError(409, "GITHUB_UNAVAILABLE");
}

async function canPush(token: string, repo: string, who: Installer) {
  const path = "/repos/" + repo + "/collaborators/" + who.login + "/permission";
  return installerAccess(await request(token, path), who.githubUserId);
}

const pageSize = 100;
const count = z.int().check(z.nonnegative());
const repositoryBatch = z.object({
  total_count: count,
  repositories: z.array(
    z.object({ ...repository.shape, permissions: z.nullish(permissions) }),
  ),
});
const installationBatch = z.object({
  total_count: count,
  installations: z.array(installation),
});

function morePages(rows: { id: number }[], total: number, seen: Set<number>) {
  for (const item of rows) {
    if (seen.has(item.id)) throw new WorkspaceError(409, "GITHUB_UNAVAILABLE");
    seen.add(item.id);
  }
  if (seen.size > total || (rows.length === 0 && seen.size < total))
    throw new WorkspaceError(409, "GITHUB_UNAVAILABLE");
  return seen.size < total;
}

export function repositoryPage(
  input: unknown,
  seen: Set<number>,
  inherited: boolean,
) {
  const { repositories, total_count } = repositoryBatch.parse(input);
  const more = morePages(repositories, total_count, seen);
  const eligible = repositories.filter(
    (r) =>
      !r.disabled &&
      !r.archived &&
      (inherited || !r.permissions || pushAllowed(r.permissions)),
  );
  return { eligible, more };
}

async function repositories(
  token: string,
  installationId: number,
  who: Installer,
  inherited: boolean,
) {
  const path = inherited
    ? "/installation/repositories"
    : "/user/installations/" + installationId + "/repositories";
  const options: SetupRepositoryOption[] = [];
  const seen = new Set<number>();
  for (let page = 1; ; page++) {
    const { eligible, more } = repositoryPage(
      await request(token, path + "?per_page=" + pageSize + "&page=" + page),
      seen,
      inherited,
    );
    const concurrency = 10;
    for (let at = 0; at < eligible.length; at += concurrency) {
      const batch = eligible.slice(at, at + concurrency);
      const allowed = await Promise.all(
        batch.map(async (r) => {
          if (!inherited && r.permissions) return true;
          try {
            return await canPush(token, r.full_name, who);
          } catch (error) {
            if (
              error instanceof WorkspaceError &&
              error.code === "GITHUB_ACCESS"
            )
              return false;
            throw error;
          }
        }),
      );
      batch.forEach((r, index) => {
        if (allowed[index])
          options.push({
            installationId,
            repositoryId: r.id,
            fullName: r.full_name,
          });
      });
    }
    if (!more) return options;
  }
}

export function installationCapability(
  raw: unknown,
  appId: string,
  installationId: number,
) {
  const grant = installation.parse(raw);
  if (
    grant.id !== installationId ||
    String(grant.app_id) !== appId ||
    grant.suspended_at !== null ||
    !["read", "write"].includes(grant.permissions.contents ?? "")
  )
    return "revoked";
  return grant.permissions.contents === "write" &&
    grant.permissions.pull_requests === "write"
    ? "ready"
    : "read_only";
}

async function capability(app: App, installationId: number) {
  const grant = await request(
    bearer(app),
    "/app/installations/" + installationId,
  );
  const status = installationCapability(grant, app.id, installationId);
  if (status === "revoked") throw new WorkspaceError(409, "GITHUB_ACCESS");
  return { status, permissions: installation.parse(grant).permissions };
}

export async function reuseInstallation(
  app: App,
  previous: Installer & Pick<SetupRepository, "installationId">,
) {
  await capability(app, previous.installationId);
  const token = await appToken(app, previous.installationId, null, "read");
  return repositories(token, previous.installationId, previous, true);
}

export async function authorizedRepositories(
  app: App,
  code: string,
  verifier: string,
  redirectUri: string,
  selected: number | null,
) {
  const response = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    headers: { Accept: "application/json" },
    body: new URLSearchParams({
      client_id: app.clientId,
      client_secret: app.clientSecret,
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
    }),
  });
  if (!response.ok) throw new WorkspaceError(409, "GITHUB_ACCESS");
  const { access_token: token } = z
    .object({ access_token: z.string() })
    .parse(await response.json());
  const user = githubUser.parse(await request(token, "/user"));
  const installer = { login: user.login, githubUserId: user.id };
  const options: SetupRepositoryOption[] = [];

  const seen = new Set<number>();
  for (let page = 1; ; page++) {
    const { installations, total_count } = installationBatch.parse(
      await request(
        token,
        "/user/installations?per_page=" + pageSize + "&page=" + page,
      ),
    );
    const more = morePages(installations, total_count, seen);
    for (const grant of installations) {
      if (selected && grant.id !== selected) continue;
      if (installationCapability(grant, app.id, grant.id) === "revoked")
        continue;
      options.push(...(await repositories(token, grant.id, installer, false)));
    }
    if (!more || (selected && seen.has(selected)))
      return { ...installer, options };
  }
}

const details = z.object({
  ...repository.shape,
  default_branch: setupRepository.shape.branch,
  homepage: z.nullish(z.string()),
  has_pages: z.optional(z.boolean()),
});
const commit = z.object({ sha: setupRepository.shape.sha });

async function openRepository(
  app: App,
  option: SetupRepositoryOption,
  installer: Installer,
) {
  const { status, permissions } = await capability(app, option.installationId);
  const token = await appToken(
    app,
    option.installationId,
    option.repositoryId,
    "read",
  );
  const data = details.parse(
    await request(token, "/repositories/" + option.repositoryId),
  );
  if (data.id !== option.repositoryId)
    throw new WorkspaceError(409, "GITHUB_CHANGED");
  if (
    data.archived ||
    data.disabled ||
    !(await canPush(token, data.full_name, installer))
  )
    throw new WorkspaceError(409, "GITHUB_ACCESS");
  const base = "/repos/" + data.full_name;
  const commits = z
    .array(commit)
    .parse(await request(token, base + "/commits?per_page=1"));
  const latest = commits[0];
  if (!latest) throw new WorkspaceError(409, "GITHUB_EMPTY");
  const head = {
    fullName: data.full_name,
    branch: data.default_branch,
    sha: latest.sha,
    canPublish: status === "ready",
  };
  return {
    head,
    token,
    permissions,
    homepage: data.homepage ?? null,
    pages: data.has_pages,
  };
}

export async function repositoryHead(
  app: App,
  option: SetupRepositoryOption,
  installer: Installer,
) {
  return (await openRepository(app, option, installer)).head;
}

const tree = z.object({
  truncated: z.boolean(),
  tree: z
    .array(z.object({ type: z.string(), path: z.string() }))
    .check(z.maxLength(100000)),
});

async function files(token: string, fullName: string, sha: string) {
  const result = tree.parse(
    await request(
      token,
      "/repos/" + fullName + "/git/trees/" + sha + "?recursive=1",
    ),
  );
  return {
    paths: result.tree
      .filter((item) => item.type === "blob")
      .map((item) => item.path),
    truncated: result.truncated,
  };
}

async function pinnedRepository(app: App, repository: SetupRepository) {
  const pinned = await openRepository(app, repository, repository);
  const { head } = pinned;
  if (
    head.fullName !== repository.fullName ||
    head.branch !== repository.branch ||
    head.sha !== repository.sha
  )
    throw new WorkspaceError(409, "GITHUB_CHANGED");
  return pinned;
}

export async function repositoryPaths(
  app: App,
  option: SetupRepositoryOption,
  installer: Installer,
) {
  const { head, token } = await openRepository(app, option, installer);
  return { ...head, ...(await files(token, head.fullName, head.sha)) };
}

export async function commitVerification(
  app: App,
  repository: SetupRepository,
  file: string,
) {
  const content = verificationBody(file.split("/").at(-1)!);
  if (!/^(?:[a-zA-Z0-9_-][a-zA-Z0-9._-]*\/)*google[\w-]+\.html$/.test(file))
    throw new WorkspaceError(409, "GITHUB_CHANGED");
  const { head, token } = await pinnedRepository(app, repository);
  if (!head.canPublish) throw new WorkspaceError(403, "GITHUB_ACCESS");
  const current = await files(token, head.fullName, head.sha);
  if (current.truncated || current.paths.includes(file))
    throw new WorkspaceError(409, "GITHUB_CHANGED");
  const writable = await appToken(
    app,
    repository.installationId,
    repository.repositoryId,
    "write",
  );
  const result = await request(writable, "/graphql", {
    query:
      "mutation AddVerification($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }",
    variables: {
      input: {
        branch: {
          repositoryNameWithOwner: head.fullName,
          branchName: head.branch,
        },
        expectedHeadOid: head.sha,
        message: { headline: "Add Google Search Console verification file" },
        fileChanges: {
          additions: [
            { path: file, contents: Buffer.from(content).toString("base64") },
          ],
        },
      },
    },
  });
  const response = z
    .object({
      data: z.object({
        createCommitOnBranch: z.object({
          commit: z.object({ oid: setupRepository.shape.sha }),
        }),
      }),
    })
    .safeParse(result);
  if (!response.success) throw new WorkspaceError(409, "GITHUB_CHANGED");
  return response.data.data.createCommitOnBranch.commit.oid;
}

export async function repositoryArchive(app: App, repository: SetupRepository) {
  const { head, token } = await pinnedRepository(app, repository);
  return downloadArchive(token, head.fullName, head.sha);
}

async function deploymentHints(
  app: App,
  repo: SetupRepository,
  permissions: z.infer<typeof installation>["permissions"],
  pages: boolean,
) {
  const path = "/repos/" + repo.fullName;
  const optional = {
    ...(permissions.deployments && { deployments: "read" }),
    ...(pages && permissions.pages && { pages: "read" }),
  };
  if (!Object.keys(optional).length) return { deployments: [], pagesUrl: null };
  const { token } = z
    .object({ token: z.string() })
    .parse(
      await request(
        bearer(app),
        "/app/installations/" + repo.installationId + "/access_tokens",
        { repository_ids: [repo.repositoryId], permissions: optional },
      ),
    );
  const pagesUrl = optional.pages
    ? await request(token, path + "/pages")
        .then((v) => z.object({ html_url: z.string() }).parse(v).html_url)
        .catch(() => null)
    : null;
  const deployments: string[] = [];
  if (optional.deployments) {
    const list = z
      .array(z.object({ id, sha: z.string() }))
      .parse(
        await request(token, path + "/deployments?per_page=5&sha=" + repo.sha),
      );
    const status = z.array(
      z.object({ state: z.string(), environment_url: z.nullish(z.string()) }),
    );
    for (const row of list) {
      if (row.sha !== repo.sha) continue;
      const latest = status.parse(
        await request(
          token,
          path + "/deployments/" + row.id + "/statuses?per_page=1",
        ),
      )[0];
      const url = latest?.environment_url && URL.parse(latest.environment_url);
      if (latest?.state === "success" && url && url.protocol === "https:")
        deployments.push(url.origin + url.pathname);
    }
  }
  return { deployments, pagesUrl };
}

export async function inspectionSource(app: App, repo: SetupRepository) {
  const { head, token, permissions, homepage, pages } = await pinnedRepository(
    app,
    repo,
  );
  const [archive, hints] = await Promise.all([
    downloadArchive(token, head.fullName, head.sha),
    deploymentHints(app, repo, permissions, !!pages).catch(() => ({
      deployments: [],
      pagesUrl: null,
    })),
  ]);
  return { archive, homepage, ...hints };
}
