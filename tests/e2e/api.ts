import {
  expect,
  type APIRequestContext,
  type BrowserContext,
} from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { env } from "node:process";
import { URL } from "node:url";
import { createInterface } from "node:readline";

export const baseURL = "http://127.0.0.1:3200";
export const apiDirectory = new URL("../../apps/api/", import.meta.url);
export const apiEnv = {
  PATH: env.PATH,
  DATABASE_URL: env.DATABASE_URL,
  DATABASE_POOL_MAX: env.DATABASE_POOL_MAX,
  BETTER_AUTH_URL: baseURL,
  BETTER_AUTH_SECRET: randomBytes(48).toString("base64url"),
  GOOGLE_CLIENT_ID: "e2e.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "e2e",
};

const vault = randomBytes(32).toString("base64");

export function connectOpenAI(
  client: APIRequestContext,
  path: string,
  live: boolean,
) {
  return connectProvider(client, path, "openai", live);
}
export async function connectProvider(
  client: APIRequestContext,
  path: string,
  provider: "openai" | "anthropic" | "google" | "perplexity" | "dataforseo",
  live: boolean,
) {
  if (live && provider !== "openai")
    throw new Error("Use a local provider fixture");
  const [workspace, project] = path
    .replace("/api/v1/workspaces/", "")
    .split("/projects/");
  const response = await client.get("/api/v1/me");
  await expect(response).toBeOK();
  const user = await response.json();
  if (live && (env.PEDICULE_LIVE_TEST !== "1" || !env.OPENAI_API_KEY))
    throw new Error("Live tests require explicit opt-in and an OpenAI key");
  return execFileSync("bun", ["--no-env-file", "tests/byok-fixture.ts"], {
    cwd: apiDirectory,
    env: {
      ...apiEnv,
      PROVIDER_VAULT_KEY: vault,
    },
    encoding: "utf8",
    input: JSON.stringify({
      user,
      workspace,
      project,
      liveKey: live ? env.OPENAI_API_KEY : undefined,
      provider,
    }),
  }).trim();
}

export async function startApi(
  revision: string,
  capture?: (output: string) => void,
  integration?: "google" | "github" | { inngest: string },
) {
  if (
    integration === "github" &&
    (!env.REDIS_URL ||
      !["localhost", "127.0.0.1"].includes(new URL(env.REDIS_URL).hostname))
  )
    throw new Error("GitHub tests require local Redis");
  if (
    typeof integration === "object" &&
    new URL(integration.inngest).hostname !== "127.0.0.1"
  )
    throw new Error("Content tests require local Inngest");
  const origin = new URL(env.API_ORIGIN ?? "http://127.0.0.1:4000");
  if (origin.hostname !== "127.0.0.1" || !origin.port)
    throw new Error("E2E requires a local API origin with a port");
  const port = Number(origin.port);
  const probe = createServer().listen(port, "127.0.0.1");
  await once(probe, "listening");
  await once(probe.close(), "close");

  const api = spawn("bun", ["--no-env-file", "dist/index.js"], {
    cwd: apiDirectory,
    env: {
      ...apiEnv,
      API_PORT: String(port),
      BUILD_REVISION: revision,
      PROVIDER_VAULT_KEY: vault,
      ...(typeof integration === "object" && {
        INNGEST_DEV: "1",
        INNGEST_BASE_URL: integration.inngest,
      }),
      ...(integration === "github" && {
        REDIS_URL: env.REDIS_URL,
        GITHUB_APP_ID: "123",
        GITHUB_APP_SLUG: "setup-test",
        GITHUB_APP_CLIENT_ID: randomUUID(),
        GITHUB_APP_CLIENT_SECRET: randomUUID(),
        GITHUB_APP_PRIVATE_KEY_BASE64: randomBytes(32).toString("base64"),
      }),
      ...(integration === "google" && {
        GOOGLE_REPORTING_CLIENT_ID:
          "reporting-" + randomUUID() + ".apps.googleusercontent.com",
        GOOGLE_REPORTING_CLIENT_SECRET: randomBytes(48).toString("base64url"),
      }),
    },
    stdio: capture ? "pipe" : "inherit",
  });
  if (capture) {
    api.stdout?.setEncoding("utf8").on("data", capture);
    api.stderr?.setEncoding("utf8").on("data", capture);
  }
  async function stop() {
    if (api.kill("SIGKILL")) await once(api, "exit");
  }
  try {
    await expect
      .poll(async () => {
        const response = await fetch(
          `http://127.0.0.1:${port}/api/health/live`,
        ).catch(() => null);
        return response?.ok;
      })
      .toBe(true);
    return stop;
  } catch (error) {
    await stop();
    throw error;
  }
}

export async function startWorker(revision: string, liveQueue?: string) {
  if (liveQueue && (env.PEDICULE_LIVE_TEST !== "1" || !env.OPENAI_API_KEY))
    throw new Error("Live checks require explicit opt-in and a provider key");
  for (const url of [env.REDIS_URL, env.WORKER_DATABASE_URL]) {
    if (!url || !["127.0.0.1", "localhost"].includes(new URL(url).hostname))
      throw new Error("Worker tests require local Redis and PostgreSQL");
  }
  const worker = spawn("bun", ["--no-env-file", "dist/index.js"], {
    cwd: new URL("../../apps/worker/", import.meta.url),
    env: {
      PATH: env.PATH,
      WORKER_DATABASE_URL: env.WORKER_DATABASE_URL,
      DATABASE_POOL_MAX: env.DATABASE_POOL_MAX,
      BUILD_REVISION: revision,
      REDIS_URL: env.REDIS_URL,
      QUEUE_PREFIX: liveQueue ?? "e2e-" + randomUUID(),
      ...(liveQueue && { CHECK_VAULT_KEY: vault }),
      DISPATCH_INTERVAL_MS: "150",
    },
    stdio: ["ignore", "pipe", liveQueue ? "ignore" : "inherit"],
  });
  const done = once(worker, "exit");
  async function stop(signal?: "SIGKILL") {
    worker.kill(signal ?? "SIGTERM");
    const [code, killedBy] = await done;
    if (signal) expect(killedBy).toBe(signal);
    else expect(code).toBe(0);
  }
  let observed: string | undefined;
  createInterface({ input: worker.stdout }).on("line", (line) => {
    if (line.includes('"event":"build_observed"')) observed = line;
  });
  try {
    await expect.poll(() => observed).toBeDefined();
    expect(JSON.parse(observed!)).toMatchObject({
      revision,
      registeredAt: expect.any(String),
      observedAt: expect.any(String),
    });
    return stop;
  } catch (error) {
    await stop();
    throw error;
  }
}

type Cookies = Parameters<BrowserContext["addCookies"]>[0];
export type Sessions = {
  user: { id: string; name: string; email: string };
  cookies: Cookies;
  expired: Cookies;
};

export async function withSession(
  context: BrowserContext,
  use: (session: Sessions) => Promise<void>,
  preserveOnFailure?: boolean,
) {
  const child = spawn("bun", ["--no-env-file", "tests/session-fixture.ts"], {
    cwd: apiDirectory,
    env: {
      ...apiEnv,
      ...(preserveOnFailure &&
        env.PEDICULE_LIVE_TEST === "1" && { PEDICULE_LIVE_TEST: "1" }),
    },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const done = once(child, "exit");
  let preserve = false;
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      const sessions: Sessions = JSON.parse(line);
      await context.addCookies(sessions.cookies);
      preserve = !!preserveOnFailure;
      await use(sessions);
      preserve = false;
      return;
    }
    throw new Error("Better Auth did not create a session");
  } finally {
    child.stdin.end(preserve ? "preserve" : "");
    expect((await done)[0]).toBe(0);
  }
}
