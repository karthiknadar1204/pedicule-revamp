import { execFileSync } from "node:child_process";
import { URL } from "node:url";
import { expect, test, type BrowserContext } from "@playwright/test";
import { apiDirectory, apiEnv, baseURL, startApi, withSession } from "./api.js";
import { fitsPhone, fixture, project } from "./traffic-fixtures.js";

async function pendingSite(
  context: BrowserContext,
  url: string,
  checkedAt: Date,
) {
  const name = "pedicule_setup";
  const value = execFileSync(
    "bun",
    [
      "--no-env-file",
      "-e",
      `
    import {generateSignedCookie} from "hono/cookie";
    import {qualification} from "@repo/contracts";
    const input=qualification.parse(JSON.parse(await Bun.stdin.text()));
    const raw=Buffer.from(JSON.stringify(input)).toString("base64url");
    const signed=await generateSignedCookie("pedicule_setup", raw, "setup:"+process.env.BETTER_AUTH_SECRET);
    process.stdout.write(signed.slice(signed.indexOf("=")+1).split(";")[0]);
  `,
    ],
    {
      cwd: apiDirectory,
      env: apiEnv,
      encoding: "utf8",
      input: JSON.stringify({
        url,
        checkedAt: checkedAt.toISOString(),
        verdict: "ready",
        canContinue: true,
        destination: null,
        confirmed: false,
        company: "Inkstone",
        country: "CA",
        language: "fr",
        platform: "custom",
        framework: null,
        host: null,
        confidence: "high",
        signals: ["Independent site"],
        hasBlog: true,
      }),
    },
  );
  await context.addCookies([
    { url: baseURL, name, value, httpOnly: true, sameSite: "Lax" },
  ]);
}

test("a signed website check survives login, a new tab, repeated callbacks and folder-specific setup", async ({
  page,
  context,
}) => {
  test.setTimeout(60000);
  const stop = await startApi("e2e-setup-address");
  try {
    const url = "https://inkstone.example/store/";
    await pendingSite(context, url, new Date(Date.now() - 25 * 3600000));
    await page.goto("/start");
    await expect(page.getByLabel("Website address")).toHaveValue("");
    await page.getByLabel("Website address").fill("file:///private");
    await page.getByRole("button", { name: "Check website" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      "public website",
    );
    await pendingSite(context, url, new Date());
    const tab = await context.newPage();
    await tab.goto("/start");
    await expect(tab.getByLabel("Website address")).toHaveValue(url);
    await expect(
      tab.getByRole("button", { name: "Continue with Google" }),
    ).toBeVisible();
    await tab.goto("/sign-in/error?error=access_denied");
    await tab.getByRole("link", { name: "Resume website setup" }).click();
    await expect(tab.getByLabel("Website address")).toHaveValue(url);
    const auth = await tab.request.post("/api/auth/sign-in/social", {
      headers: { Origin: baseURL },
      data: { provider: "google", callbackURL: "/start?resume=1" },
    });
    await expect(auth).toBeOK();
    await tab.close();
    await withSession(context, async () => {
      await page.goto("/start?resume=1");
      await expect(
        page.getByRole("heading", { name: "Connect GitHub" }),
      ).toBeVisible();
      const first = page.url();
      expect(
        (await (await page.request.get("/api/v1/qualification")).json())
          .qualification,
      ).toBeNull();
      const directory = async () =>
        (await (await page.request.get("/api/v1/setup")).json()).projects;
      expect(await directory()).toHaveLength(1);
      await page.goto("/start?resume=1");
      await expect(page).toHaveURL(first);
      expect(await directory()).toHaveLength(1);
      const second = "https://inkstone.example/academy/";
      const work = await page.request.post("/api/v1/workspaces", {
        headers: { Origin: baseURL },
        data: { name: "Inkstone group" },
      });
      await expect(work).toBeOK();
      const team = (await work.json()).id;
      await pendingSite(context, second, new Date());
      await page.goto("/start?new=1&workspace=" + team);
      await page.getByRole("button", { name: "Continue setup" }).click();
      await expect(
        page.getByRole("heading", { name: "Connect GitHub" }),
      ).toBeVisible();
      const another = page.url();
      expect(another).not.toBe(first);
      expect(new URL(another).searchParams.get("workspace")).toBe(team);
      await pendingSite(context, second, new Date());
      await page.goto("/start?resume=1");
      await expect(page).toHaveURL(another);
      expect(await directory()).toHaveLength(2);
      await pendingSite(
        context,
        "https://www.inkstone.example/store",
        new Date(),
      );
      await page.goto("/start?new=1");
      await page.getByRole("button", { name: "Resume setup" }).click();
      await expect(page).toHaveURL(first);
      await page.getByRole("link", { name: "Website", exact: true }).click();
      await expect(page.getByText("Canada · French")).toBeVisible();
      await expect(
        page.getByText("Blog detected", { exact: false }),
      ).toBeVisible();
      expect(await directory()).toHaveLength(2);
    });
  } finally {
    await stop();
  }
});

test("owner preferences survive a restart at every step and incomplete setup preserves monitoring", async ({
  browser,
  context,
  page,
}) => {
  test.setTimeout(60000);
  const stop = await startApi("e2e-setup-restart");
  try {
    await withSession(context, async ({ user }) => {
      const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      const { workspaceId, projectId, api } = project(user.id, day);
      fixture("google-data", user.id, workspaceId, projectId, day);
      const route = "/start?workspace=" + workspaceId + "&project=" + projectId;
      await page.goto(
        "/dashboard?workspace=" + workspaceId + "&project=" + projectId,
      );
      await page.getByRole("link", { name: "Website setup" }).click();
      await expect(page).toHaveURL(route);
      const preferences = page.getByRole("dialog", {
        name: "Website preferences",
      });
      await page.getByRole("button", { name: "Edit preferences" }).click();
      await preferences.getByLabel("Company name").fill("North Workshop");
      await preferences.getByLabel("Business facts").fill("Short");
      await preferences
        .getByRole("button", { name: "Save preferences" })
        .click();
      await expect(preferences.getByRole("alert")).toContainText("8–240");
      await preferences
        .getByLabel("Business facts")
        .fill("Free installation for local orders.");
      await preferences.getByRole("combobox", { name: "Country" }).click();
      await page.getByRole("option", { name: "Canada", exact: true }).click();
      await preferences.getByRole("combobox", { name: "Language" }).click();
      await page.getByRole("option", { name: "French", exact: true }).click();
      await preferences.getByLabel("Website launch date").fill("2021-04-27");
      await preferences
        .getByRole("checkbox", { name: "Review articles before publication" })
        .check();
      await preferences
        .getByRole("checkbox", { name: /^tutorial$/i })
        .uncheck();
      await preferences
        .getByRole("button", { name: "Save preferences" })
        .click();
      await expect(preferences).toBeHidden();
      const read = async () => (await page.request.get(api + "/setup")).json();
      expect((await read()).preferences).toMatchObject({
        company: "North Workshop",
        country: "CA",
        language: "fr",
        ownerFacts: ["Free installation for local orders."],
        review: true,
        disabledTypes: ["tutorial"],
        launchDate: "2021-04-27",
      });
      expect((await read()).age.source).toBe("owner");
      const nav = page.getByRole("navigation", { name: "Setup steps" });
      for (const step of [
        "Website",
        "GitHub",
        "Google",
        "Providers",
        "Activate",
      ]) {
        const link = nav.getByRole("link", { name: step, exact: true });
        const href = await link.getAttribute("href");
        await link.click();
        await expect(page).toHaveURL(href!);
        const tab = await context.newPage();
        await tab.setViewportSize({ width: 390, height: 844 });
        await tab.goto(href!);
        await expect(
          tab.getByRole("link", { name: step, exact: true }),
        ).toHaveAttribute("aria-current", "step");
        await expect(
          tab.getByText("North Workshop", { exact: true }).first(),
        ).toBeVisible();
        await fitsPhone(tab);
        await tab.close();
      }
      const activate = page.getByRole("button", { name: "Enable automation" });
      await expect(activate).toBeDisabled();
      await expect(page.getByText(/starts one research run/)).toContainText(
        "This does not enable recurring research.",
      );
      await expect(page.getByText(/Saved for future publishing/)).toBeVisible();
      const state = await read();
      expect(state.canActivate).toBe(false);
      expect(state.launch).toBeNull();
      const missingConsent = await page.request.post(api + "/setup/activate", {
        headers: { Origin: baseURL },
        data: { revision: state.revision },
      });
      expect(missingConsent.status()).toBe(400);
      const response = await page.request.post(api + "/setup/activate", {
        headers: { Origin: baseURL },
        data: { revision: state.revision, firstResearch: true },
      });
      expect([409, 503]).toContain(response.status());
      expect((await read()).launch).toBeNull();
      const other = await browser.newContext({ baseURL });
      try {
        await withSession(other, async () => {
          expect((await other.request.get(api + "/setup")).status()).toBe(404);
          const away = await other.newPage();
          await away.goto(route);
          await expect(away.getByText("North Workshop")).toHaveCount(0);
        });
      } finally {
        await other.close();
      }
      await page.getByRole("link", { name: "Open dashboard" }).click();
      await expect.poll(() => new URL(page.url()).pathname).toBe("/home");
      await expect(
        page.getByRole("heading", { level: 1 }).first(),
      ).toBeVisible();
    });
  } finally {
    await stop();
  }
});

test("GitHub approval and installation returns keep the owner in control of the destination", async ({
  page,
  context,
}) => {
  const stop = await startApi("e2e-setup-github", undefined, "github");
  try {
    const callback = "/api/v1/github/installed";
    await page.goto(callback + "?setup_action=install&installation_id=1");
    await expect(page.getByText(/GitHub link expired/)).toBeVisible();
    await withSession(context, async ({ user }) => {
      const { api, projectId } = project(user.id);
      const path = api + "/setup/github";
      const begin = await page.request.post(path + "/begin", {
        data: { install: true },
        headers: { origin: baseURL },
      });
      expect(begin.status()).toBe(200);
      const install = new URL((await begin.json()).url);
      expect(install.origin).toBe("https://github.com");
      const approval =
        callback +
        "?setup_action=request&state=" +
        install.searchParams.get("state");
      await page.goto(approval);
      await expect(
        page.getByText("Your organization needs to approve access first."),
      ).toBeVisible();
      expect(new URL(page.url()).searchParams.get("project")).toBe(projectId);
      await page.goto(approval);
      await expect(page.getByText(/GitHub link expired/)).toBeVisible();
      await page.setViewportSize({ width: 390, height: 844 });
      for (const action of ["install", "update"]) {
        await page.goto(
          callback + "?setup_action=" + action + "&installation_id=1",
        );
        await expect(
          page.getByRole("heading", { name: "Connect GitHub to a website" }),
        ).toBeVisible();
        const choices = page.getByRole("region", {
          name: "Connect an existing website",
        });
        await expect(choices.getByRole("button").first()).toBeVisible();
        expect(new URL(page.url()).searchParams.has("installation_id")).toBe(
          false,
        );
        await fitsPhone(page);
        const status = await page.request.get(api + "/setup");
        expect(await status.json()).toMatchObject({
          repository: null,
          github: "missing",
          canActivate: false,
        });
      }
    });
  } finally {
    await stop();
  }
});
