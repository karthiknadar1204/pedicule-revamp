import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { expect, test as base, type BrowserContext } from "@playwright/test";
import { apiDirectory, apiEnv, baseURL, startApi } from "./api.js";

type Cookies = Parameters<BrowserContext["addCookies"]>[0];
type Sessions = {
  user: { id: string; name: string; email: string };
  cookies: Cookies;
  expired: Cookies;
};

const test = base.extend<{ sessions: Sessions }>({
  sessions: async ({ context }, use) => {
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
  },
});

test("the dashboard requires a current session and sign-out revokes it", async ({
  browser,
  context,
  page,
  request,
  sessions,
}) => {
  const stopApi = await startApi("e2e-auth");
  const me = () => page.request.get("/api/v1/me");
  try {
    await expect
      .poll(async () => (await request.get("/api/v1/me")).status())
      .toBe(401);
    const current = await me();
    expect(current.status()).toBe(200);
    expect(current.headers()["cache-control"]).toContain("no-store");
    expect(await current.json()).toEqual(sessions.user);

    await page.goto("/dashboard");
    await expect(page.getByText(sessions.user.email)).toBeVisible();
    await page.reload();
    await expect(page.getByText(sessions.user.name)).toBeVisible();

    const visitor = await browser.newPage({ baseURL });
    await visitor.goto("/dashboard");
    await expect(visitor).toHaveURL("/");
    await expect(visitor.getByText(sessions.user.email)).toHaveCount(0);
    await visitor.close();

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL("/");
    await expect(
      page.getByRole("button", { name: "Continue with Google" }),
    ).toBeVisible();
    expect((await me()).status()).toBe(401);

    await context.addCookies(sessions.cookies);
    expect((await me()).status()).toBe(401);
    await page.goto("/dashboard");
    await expect(page).toHaveURL("/");

    await context.addCookies(sessions.expired);
    expect((await me()).status()).toBe(401);
  } finally {
    await stopApi();
  }
});
