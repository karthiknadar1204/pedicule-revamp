import { URL } from "node:url";
import { expect, test as base } from "@playwright/test";
import { baseURL, startApi, type Sessions, withSession } from "./api.js";

const test = base.extend<{ sessions: Sessions }>({
  sessions: async ({ context }, use) => withSession(context, use),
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
    expect((await request.get("/api/v1/me")).status()).toBe(401);
    const current = await me();
    expect(current.status()).toBe(200);
    expect(current.headers()["cache-control"]).toContain("no-store");
    expect(await current.json()).toEqual(sessions.user);

    const dashboard = await page.goto("/dashboard");
    expect(dashboard?.headers()["cache-control"]).toContain("no-store");
    await expect(page.getByText(sessions.user.email)).toBeVisible();
    await page.reload();
    await expect(page.getByText(sessions.user.name)).toBeVisible();

    const visitor = await browser.newPage({ baseURL });
    await visitor.goto("/dashboard");
    await expect(visitor).toHaveURL("/");
    await expect(visitor.getByText(sessions.user.email)).toHaveCount(0);
    await visitor.close();

    await page.getByRole("button", { name: "Account menu" }).click();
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

test("the public callback handles denied consent and allows retry", async ({
  page,
}) => {
  const stopApi = await startApi("e2e-cancel");
  try {
    const start = await page.request.post("/api/auth/sign-in/social", {
      headers: { Origin: baseURL },
      data: { provider: "google", callbackURL: "/dashboard" },
    });
    expect(start.status()).toBe(200);
    const google = new URL((await start.json()).url);
    expect(google.searchParams.get("redirect_uri")).toBe(
      baseURL + "/api/auth/callback/google",
    );
    const callback = new URL("/api/auth/callback/google", baseURL);
    callback.searchParams.set("state", google.searchParams.get("state")!);
    callback.searchParams.set("error", "access_denied");
    await page.goto(callback.href);
    await expect(page).toHaveURL("/sign-in/error?error=access_denied");
    await expect(
      page.getByRole("heading", { name: "Sign-in cancelled" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Continue with Google" }),
    ).toBeEnabled();
    expect((await page.request.get("/api/v1/me")).status()).toBe(401);
    await page.getByRole("link", { name: "Back to home" }).click();
    await expect(page).toHaveURL("/");
  } finally {
    await stopApi();
  }
});
