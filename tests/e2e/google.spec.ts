import { fixture, project, fitsPhone } from "./traffic-fixtures.js";
import { URL, URLSearchParams } from "node:url";
import { expect, test } from "@playwright/test";
import { baseURL, startApi, withSession } from "./api.js";

const headers = { Origin: baseURL };
const authorize = "/api/integrations/google/authorize";
const callback = "/api/integrations/google/callback";
const scopes = {
  search: "https://www.googleapis.com/auth/webmasters.readonly",
  analytics: "https://www.googleapis.com/auth/analytics.readonly",
};

let stop: () => Promise<void>;
test.beforeAll(async () => {
  stop = await startApi("e2e-google", undefined, false, true);
});
test.afterAll(async () => {
  await stop();
});

test("17A · Reporting consent requests only selected scopes and rejects invalid origins, state and replay without affecting sign-in", async ({
  page,
  context,
  request,
}) => {
  test.setTimeout(60_000);
  await withSession(context, async ({ user }) => {
    const { workspaceId, projectId, settings, sources, api } = project(user.id);
    await page.goto(sources);
    await page
      .getByRole("navigation", { name: "Source views" })
      .getByRole("link", { name: "Traffic" })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Compare AI citations with website traffic",
      }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Connect Google" }).click();
    await expect(page).toHaveURL(settings);
    await expect(
      page.getByRole("link", { name: "Google", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    const connect = page.getByRole("button", {
      name: "Connect Google",
      exact: true,
    });
    await connect.click();
    const dialog = page.getByRole("dialog");
    const submit = dialog.getByRole("button", { name: "Continue to Google" });
    await expect(submit).toBeDisabled();
    const search = dialog.getByRole("checkbox", { name: "Search Console" });
    const analytics = dialog.getByRole("checkbox", {
      name: "Google Analytics 4",
    });
    await search.check();
    await expect(analytics).not.toBeChecked();
    await expect(submit).toBeEnabled();
    await search.uncheck();
    await expect(submit).toBeDisabled();
    await analytics.check();
    await expect(submit).toBeEnabled();
    await dialog.getByRole("button", { name: "Close" }).click();

    const data = { workspaceId, projectId, services: ["search"] };
    expect((await request.post(authorize, { headers, data })).status()).toBe(
      401,
    );
    const rejected = await page.request.post(authorize, {
      headers: { Origin: "https://other.invalid" },
      data,
    });
    expect(rejected.status()).toBe(403);
    expect(await rejected.json()).toEqual({ code: "INVALID_ORIGIN" });
    for (const services of [
      ["search"],
      ["analytics"],
      ["search", "analytics"],
    ] as const) {
      const response = await page.request.post(authorize, {
        headers,
        data: { workspaceId, projectId, services },
      });
      await expect(response).toBeOK();
      expect(response.headers()["cache-control"]).toContain("no-store");
      const url = new URL((await response.json()).url);
      expect(url.origin).toBe("https://accounts.google.com");
      const params = url.searchParams;
      expect(params.get("client_id")).toMatch(/^reporting-/);
      expect(params.get("redirect_uri")).toBe(baseURL + callback);
      expect(params.get("access_type")).toBe("offline");
      expect(params.get("code_challenge_method")).toBe("S256");
      expect(params.get("code_challenge")).toBeTruthy();
      expect(params.get("scope")?.split(" ").sort()).toEqual(
        ["openid", "email", ...services.map((s) => scopes[s])].sort(),
      );
      const state = params.get("state");
      expect(state).toBeTruthy();
      const denial = new URL(callback, baseURL);
      denial.searchParams.set("error", "access_denied");
      denial.searchParams.set("state", "invalid");
      const invalid = await page.request.get(denial.href, { maxRedirects: 0 });
      expect(invalid.status()).toBe(400);
      expect(await invalid.json()).toEqual({ code: "GOOGLE_INVALID" });
      denial.searchParams.set("state", state!);
      await page.goto(denial.href);
      await expect(page).toHaveURL(settings + "&google=denied");
      await expect(page.getByText(/Google access was declined/)).toBeVisible();
      await expect(connect).toBeEnabled();
      const replay = await page.request.get(denial.href, { maxRedirects: 0 });
      expect(replay.status()).toBe(400);
      expect(await replay.json()).toEqual({ code: "GOOGLE_EXPIRED" });
    }
    expect(
      await (await page.request.get(api + "/google")).json(),
    ).toMatchObject({ configured: true, grants: [], links: [] });
    expect(await (await page.request.get("/api/v1/me")).json()).toMatchObject(
      user,
    );
  });
});

test("17B–C · A resumed import keeps page, search and session totals separate and GA4 can be unlinked independently", async ({
  page,
  context,
  browser,
}) => {
  test.setTimeout(90_000);
  await withSession(context, async ({ user }) => {
    const { workspaceId, projectId, otherId, workspace, api, sources } =
      project(user.id);
    const {
      snapshotId,
      from,
      to,
      searchId,
      analyticsId,
    }: {
      snapshotId: string;
      from: string;
      to: string;
      searchId: string;
      analyticsId: string;
    } = fixture("google-data", user.id, workspaceId, projectId);
    const endpoint =
      api + "/traffic?" + new URLSearchParams({ snapshotId, from, to });
    const url = sources + "&view=traffic&snapshotId=" + snapshotId;
    const table = (name: string) =>
      page.getByRole("table", { name, exact: true });
    const accounting = table("Page performance")
      .getByRole("row")
      .filter({ hasText: "reports.invalid/accounting" })
      .getByRole("cell");
    const expected = ["5", "12", "120", "10%", "4.5", "8", "3", "1", "1"];
    await page.goto(url);
    await expect(accounting).toHaveText(expected);
    await expect(
      page.getByText(/same calendar dates can cover different hours/i),
    ).toBeVisible();
    await expect(
      table("Session sources")
        .getByRole("row")
        .filter({ hasText: "chatgpt.com" })
        .getByRole("cell"),
    ).toHaveText(["5", "2", "1", "0"]);
    await expect(
      table("Search queries")
        .getByRole("row")
        .filter({ hasText: "accounting software" })
        .getByRole("cell"),
    ).toHaveText(["6", "60", "10%", "4"]);
    await expect(page.getByText(/omits anonymized queries/)).toBeVisible();
    await expect(page.getByText("15", { exact: true })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(accounting).toHaveText(expected);
    await fitsPhone(page);
    const wrongDates = new URL(endpoint, baseURL);
    wrongDates.searchParams.set("from", "2026-01-01");
    expect((await page.request.get(wrongDates.href)).status()).toBe(400);
    expect(
      (await page.request.get(endpoint.replace(projectId, otherId))).status(),
    ).toBe(404);

    const viewer = await browser.newPage({ baseURL });
    try {
      await withSession(viewer.context(), async ({ user: guest }) => {
        expect((await viewer.request.get(endpoint)).status()).toBe(404);
        const invite = await page.request.post(workspace + "/invitations", {
          headers,
          data: { email: guest.email, role: "viewer", projectIds: [projectId] },
        });
        await expect(invite).toBeOK();
        await expect(
          await viewer.request.post("/api/v1/invitations/accept", {
            headers,
            data: await invite.json(),
          }),
        ).toBeOK();
        await viewer.goto(url);
        await expect(
          viewer.getByRole("table", { name: "Page performance" }),
        ).toBeVisible();
        await expect(
          viewer.getByRole("link", { name: "Manage connections" }),
        ).toHaveCount(0);
        expect(
          (
            await viewer.request.post(authorize, {
              headers,
              data: { workspaceId, projectId, services: ["search"] },
            })
          ).status(),
        ).toBe(403);
        expect(
          (
            await viewer.request.post(api + "/google/unlink", {
              headers,
              data: { linkId: analyticsId },
            })
          ).status(),
        ).toBe(403);
      });
    } finally {
      await viewer.close();
    }

    await page.getByRole("link", { name: "Manage connections" }).click();
    await expect(
      page.getByRole("heading", { name: "Google connections" }),
    ).toBeVisible();
    await fitsPhone(page);
    const dialog = page.getByRole("dialog");
    await page.getByRole("button", { name: "Revoke access" }).click();
    await expect(dialog.getByRole("listitem")).toHaveCount(2);
    await expect(dialog).toContainText("Search Console");
    await expect(dialog).toContainText("Google Analytics 4");
    await dialog.getByRole("button", { name: "Close" }).click();
    const ga = page.getByRole("region", { name: "Google Analytics 4" });
    await ga.getByRole("button", { name: "Unlink" }).click();
    await dialog.getByRole("button", { name: "Unlink property" }).click();
    await expect(
      ga.getByRole("button", { name: "Choose property" }),
    ).toBeVisible();
    const current = await page.request.get(endpoint);
    await expect(current).toBeOK();
    expect(await current.json()).toMatchObject({
      links: [{ id: searchId }],
      search: { clicks: 15, impressions: 150 },
      analytics: null,
      sources: [],
    });
    await page.getByRole("link", { name: "View traffic" }).click();
    await expect(accounting).toHaveText(expected.slice(0, 5));
    expect(new URL(page.url()).searchParams.get("from")).toBe(from);
    expect(new URL(page.url()).searchParams.get("to")).toBe(to);
    expect(new URL(page.url()).searchParams.get("timeZone")).toBe(
      "America/Los_Angeles",
    );
    await expect(table("Session sources")).toHaveCount(0);
    await expect(table("Search queries")).toBeVisible();
    expect(await (await page.request.get("/api/v1/me")).json()).toMatchObject(
      user,
    );
  });
});

test("28 · Search intelligence uses linked query and page results without GA4 and preserves device and country filters", async ({
  page,
  context,
}) => {
  test.setTimeout(75_000);
  await withSession(context, async ({ user }) => {
    const { workspaceId, projectId, api, otherId } = project(user.id);
    const content =
      "/content?" +
      new URLSearchParams({ workspace: workspaceId, project: projectId });
    const endpoint = api + "/google/search";
    await page.goto(content);
    await page
      .getByRole("link", { name: "Search intelligence", exact: true })
      .click();
    await expect(
      page.getByRole("link", { name: "Connect Search Console" }),
    ).toBeVisible();
    const { analyticsId, searchId } = fixture(
      "google-data",
      user.id,
      workspaceId,
      projectId,
    );
    const unlink = async (linkId: string) =>
      expect(
        await page.request.post(api + "/google/unlink", {
          headers,
          data: { linkId },
        }),
      ).toBeOK();
    await unlink(analyticsId);
    expect((await page.request.get(endpoint + "?device=phone")).status()).toBe(
      400,
    );
    expect((await page.request.get(endpoint + "?country=IN")).status()).toBe(
      400,
    );
    const other = await page.request.get(endpoint.replace(projectId, otherId));
    await expect(other).toBeOK();
    expect(await other.json()).toMatchObject({
      link: null,
      pairs: [],
      pages: [],
      queries: [],
      inspections: [],
    });
    const report = await (await page.request.get(endpoint)).json();
    expect(JSON.stringify(report)).not.toContain("private=omit");
    expect(report).toMatchObject({
      historyDays: 1,
      partial: true,
      comparable: false,
      previous: null,
      metrics: { impressions: 150, clicks: 15 },
      opportunities: [],
      pairs: [
        {
          query: "accounting software",
          page: "https://reports.invalid/accounting",
          current: { impressions: 60, clicks: 6, position: 4, days: 1 },
        },
        { query: "budget tools", page: "https://reports.invalid/" },
      ],
    });
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Search intelligence" }),
    ).toBeVisible();
    await expect(
      page.getByText(/Some search data is incomplete/),
    ).toBeVisible();
    const pair = page
      .getByRole("row")
      .filter({ hasText: "accounting software" });
    await expect(pair).toContainText("reports.invalid/accounting");
    await pair.getByRole("button", { name: /History/ }).click();
    await expect(
      page.getByRole("table", { name: "Daily rankings" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("combobox", { name: "Country" }).click();
    await page.getByRole("option", { name: "IND", exact: true }).click();
    await expect(page).toHaveURL(/country=ind/);
    await page.getByRole("combobox", { name: "Device" }).click();
    await page.getByRole("option", { name: "Mobile", exact: true }).click();
    await expect(page).toHaveURL(/device=MOBILE/);
    await page.reload();
    await expect(pair).toContainText("20");
    await expect(page.getByText("budget tools")).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await fitsPhone(page);
    for (const name of ["Queries", "Pages", "Indexing"]) {
      await page.getByRole("button", { name, exact: true }).click();
      await expect(
        page.getByRole("button", { name, exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await fitsPhone(page);
    }
    await expect(
      page.getByText("No pages have been inspected yet."),
    ).toBeVisible();
    await unlink(searchId);
    await page.reload();
    await expect(
      page.getByRole("link", { name: "Connect Search Console" }),
    ).toBeVisible();
    await expect(page.getByText("accounting software")).toHaveCount(0);
  });
});
