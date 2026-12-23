import { sign } from "node:crypto";
import { z } from "zod/mini";
import {
  type RepositoryOption,
  type ConnectedRepository,
} from "@repo/contracts";
import { GithubError, readJson } from "./http";
import { downloadArchive } from "./archive";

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
export type App = NonNullable<ReturnType<typeof appCredentials>>;
export type Config = NonNullable<ReturnType<typeof githubConfig>>;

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

export function request(
  endpoint: "installation" | "resource",
  path: string,
  token: string,
  body?: object,
) {
  return readJson(
    endpoint,
    fetch("https://api.github.com" + path, {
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
    }),
  );
}

async function installation(app: App, option: RepositoryOption) {
  const grant = z
    .object({
      id: z.int(),
      suspended_at: z.nullable(z.string()),
      permissions: z.object({
        contents: z.optional(z.string()),
        pull_requests: z.optional(z.string()),
      }),
    })
    .parse(
      await request(
        "installation",
        "/repos/" + option.fullName + "/installation",
        bearer(app),
      ),
    );
  if (grant.id !== option.installationId || grant.suspended_at !== null)
    throw new GithubError("GITHUB_ACCESS");
  return grant.permissions;
}

export async function repositoryAccess(app: App, option: RepositoryOption) {
  try {
    await installation(app, option);
    return "active";
  } catch (error) {
    return error instanceof GithubError && error.code === "GITHUB_ACCESS"
      ? "revoked"
      : "unknown";
  }
}

async function current(
  get: (path: string) => Promise<unknown>,
  option: RepositoryOption,
) {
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
    homepage: repo.homepage,
    branch,
    sha: info.commit.sha,
    protectedBranch: info.protected,
  };
}

export function assertHead(
  head: Awaited<ReturnType<typeof current>>,
  repo: ConnectedRepository,
) {
  if (
    head.branch !== repo.branch ||
    head.sha !== repo.sha ||
    head.protectedBranch !== repo.report.protectedBranch
  )
    throw new GithubError("GITHUB_CHANGED");
}

export async function openRepository(
  app: App,
  option: RepositoryOption,
  purpose: "read" | "inspect" | "publish",
) {
  const rights = await installation(app, option);
  const writable =
    rights.contents === "write" && rights.pull_requests === "write";
  if (purpose === "publish" && !writable)
    throw new GithubError("GITHUB_READ_ONLY");
  const permissions =
    purpose === "publish"
      ? { contents: "write", pull_requests: "write" }
      : purpose === "inspect"
        ? { contents: "read", deployments: "read" }
        : { contents: "read" };
  const { token } = z
    .object({ token: z.string() })
    .parse(
      await request(
        "resource",
        "/app/installations/" + option.installationId + "/access_tokens",
        bearer(app),
        { repository_ids: [option.repositoryId], permissions },
      ),
    );
  const base = "/repos/" + option.fullName;
  const get = (path: string) => request("resource", base + path, token);
  const post = (path: string, data: object) =>
    request("resource", base + path, token, data);
  const latest = () => current(get, option);
  const archive = (sha: string) => downloadArchive(token, option.fullName, sha);
  const revoke = async () => {
    try {
      const response = await fetch(
        "https://api.github.com/installation/token",
        {
          method: "DELETE",
          redirect: "error",
          signal: AbortSignal.timeout(5000),
          headers: {
            Authorization: "Bearer " + token,
            "User-Agent": "Pedicule",
          },
        },
      );
      await response.body?.cancel();
    } catch {
      // Tokens also expire at GitHub. Do not replay a completed publication.
    }
  };
  try {
    return {
      get,
      post,
      latest,
      writable,
      archive,
      revoke,
      ...(await latest()),
    };
  } catch (error) {
    if (purpose === "publish") await revoke();
    throw error;
  }
}

export type Client = Awaited<ReturnType<typeof openRepository>>;
