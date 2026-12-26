import { sign } from "node:crypto";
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
const githubUser = z.object({ id, login: setupRepository.shape.login });
const repository = z.object({
  id,
  full_name: setupRepositoryOption.shape.fullName,
  disabled: z.boolean(),
  archived: z.boolean(),
});
const installation = z.object({
  id,
  app_id: id,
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

async function request(token: string, path: string, body?: object) {
  const response = await fetch("https://api.github.com" + path, {
    method: body ? "POST" : "GET",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: "Bearer " + token,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "User-Agent": "Pedicule",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 301 || response.status === 307)
    throw new WorkspaceError(409, "GITHUB_CHANGED");
  if (response.status === 409) throw new WorkspaceError(409, "GITHUB_EMPTY");
  if (
    response.status === 404 ||
    response.status === 422 ||
    (response.status === 403 &&
      !response.headers.has("retry-after") &&
      response.headers.get("x-ratelimit-remaining") !== "0")
  )
    throw new WorkspaceError(409, "GITHUB_ACCESS");
  if (!response.ok) throw new WorkspaceError(409, "GITHUB_UNAVAILABLE");
  return response.json();
}

async function appToken(
  app: App,
  installationId: number,
  repositoryId: number | null,
) {
  const { token } = z
    .object({ token: z.string() })
    .parse(
      await request(
        bearer(app),
        "/app/installations/" + installationId + "/access_tokens",
        repositoryId
          ? {
              repository_ids: [repositoryId],
              permissions: { contents: "read" },
            }
          : { permissions: { metadata: "read" } },
      ),
    );
  return token;
}

async function canPush(token: string, repo: string, who: Installer) {
  const path = "/repos/" + repo + "/collaborators/" + who.login + "/permission";
  const data = z
    .object({ permission: z.string(), user: githubUser })
    .parse(await request(token, path));
  return (
    data.user.id === who.githubUserId &&
    ["admin", "write", "maintain"].includes(data.permission)
  );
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
  for (let page = 1; ; page++) {
    const batch = z
      .object({
        repositories: z.array(
          z.object({
            ...repository.shape,
            permissions: z.optional(z.object({ push: z.boolean() })),
          }),
        ),
      })
      .parse(await request(token, path + "?per_page=100&page=" + page));
    const active = batch.repositories.filter((r) => !r.disabled && !r.archived);
    for (let at = 0; at < active.length; at += 8) {
      const allowed = await Promise.all(
        active.slice(at, at + 8).map(async (r) => {
          if (!inherited && r.permissions) return r.permissions.push;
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
      allowed.forEach((ok, index) => {
        const r = active[at + index]!;
        if (ok)
          options.push({
            installationId,
            repositoryId: r.id,
            fullName: r.full_name,
          });
      });
    }
    if (batch.repositories.length < 100) return options;
  }
}

export async function reuseInstallation(app: App, previous: SetupRepository) {
  const token = await appToken(app, previous.installationId, null);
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
  for (let page = 1; ; page++) {
    const { installations } = z
      .object({ installations: z.array(installation) })
      .parse(
        await request(token, "/user/installations?per_page=100&page=" + page),
      );
    for (const grant of installations) {
      if (
        String(grant.app_id) !== app.id ||
        grant.suspended_at ||
        (selected && grant.id !== selected)
      )
        continue;
      options.push(...(await repositories(token, grant.id, installer, false)));
    }
    if (installations.length < 100) return { ...installer, options };
  }
}

export async function repositoryHead(
  app: App,
  option: SetupRepositoryOption,
  installer: Installer,
) {
  const base = "/repos/" + option.fullName;
  const grant = z
    .object({
      ...installation.shape,
      permissions: z.object({
        contents: z.optional(z.string()),
        pull_requests: z.optional(z.string()),
      }),
    })
    .parse(await request(bearer(app), base + "/installation"));
  if (
    grant.id !== option.installationId ||
    String(grant.app_id) !== app.id ||
    grant.suspended_at ||
    !["read", "write"].includes(grant.permissions.contents ?? "")
  )
    throw new WorkspaceError(409, "GITHUB_ACCESS");
  const token = await appToken(app, grant.id, option.repositoryId);
  const data = z
    .object({
      ...repository.shape,
      default_branch: setupRepository.shape.branch,
      size: z.int(),
    })
    .parse(await request(token, base));
  if (data.id !== option.repositoryId || data.full_name !== option.fullName)
    throw new WorkspaceError(409, "GITHUB_CHANGED");
  if (
    data.archived ||
    data.disabled ||
    !(await canPush(token, data.full_name, installer))
  )
    throw new WorkspaceError(409, "GITHUB_ACCESS");
  try {
    const head = z
      .object({ commit: z.object({ sha: setupRepository.shape.sha }) })
      .parse(
        await request(
          token,
          base + "/branches/" + encodeURIComponent(data.default_branch),
        ),
      );
    return {
      branch: data.default_branch,
      sha: head.commit.sha,
      canPublish:
        grant.permissions.contents === "write" &&
        grant.permissions.pull_requests === "write",
    };
  } catch (error) {
    if (
      !data.size &&
      error instanceof WorkspaceError &&
      error.code === "GITHUB_ACCESS"
    )
      throw new WorkspaceError(409, "GITHUB_EMPTY");
    throw error;
  }
}
