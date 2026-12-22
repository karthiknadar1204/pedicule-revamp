import { expect, type BrowserContext } from "@playwright/test";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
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

export async function startApi(revision: string) {
  const port = 4000;
  const probe = createServer().listen(port, "127.0.0.1");
  await once(probe, "listening");
  await once(probe.close(), "close");

  const api = spawn("bun", ["--no-env-file", "dist/index.js"], {
    cwd: apiDirectory,
    env: { ...apiEnv, API_PORT: String(port), BUILD_REVISION: revision },
    stdio: "inherit",
  });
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

type Cookies = Parameters<BrowserContext["addCookies"]>[0];
export type Sessions = {
  user: { id: string; name: string; email: string };
  cookies: Cookies;
  expired: Cookies;
};

export async function withSession(
  context: BrowserContext,
  use: (session: Sessions) => Promise<void>,
) {
  const child = spawn("bun", ["--no-env-file", "tests/session-fixture.ts"], {
    cwd: apiDirectory,
    env: apiEnv,
    stdio: ["pipe", "pipe", "inherit"],
  });
  const done = once(child, "exit");
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      const sessions: Sessions = JSON.parse(line);
      await context.addCookies(sessions.cookies);
      await use(sessions);
      return;
    }
    throw new Error("Better Auth did not create a session");
  } finally {
    child.stdin.end();
    expect((await done)[0]).toBe(0);
  }
}
