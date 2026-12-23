import { execFileSync } from "node:child_process";
import { env } from "node:process";
import { URL, URLSearchParams } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { baseURL, startApi, withSession } from "./api.js";

const first = "2026-01-01";
const mixed = "2026-02-01";
const question = "Which accounting tools suit freelancers?";
const missed = "What software can reconcile transactions?";
const variant = "Which accounting tools cost less than $25?";
const viewName = "Freelancer research";
const headers = { Origin: baseURL };
const link = (root: Page | Locator, name: string) =>
  root.getByRole("link", { name, exact: true });
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

function seed(...args: string[]) {
  return execFileSync(
    "bun",
    ["--no-env-file", "tests/report-data.ts", ...args],
    {
      cwd: new URL("../../packages/db/", import.meta.url),
      encoding: "utf8",
      env: {
        PATH: env.PATH,
        DATABASE_URL: env.DATABASE_URL,
        DATABASE_URL_UNPOOLED: env.DATABASE_URL_UNPOOLED,
      },
    },
  );
}

function setup(userId: string) {
  const {
    workspaceId,
    projectId,
    otherId,
    buyerId,
  }: {
    workspaceId: string;
    projectId: string;
    otherId: string;
    buyerId: string;
  } = JSON.parse(seed(userId, "insights"));
  const path = "/api/v1/workspaces/" + workspaceId;
  const api = path + "/projects/" + projectId;
  return {
    path,
    api,
    projectId,
    otherId,
    buyerId,
    late: () => seed(userId, workspaceId, projectId, "late"),
    url: (view: string, date: string) =>
      "/" +
      view +
      "?" +
      new URLSearchParams({
        workspace: workspaceId,
        project: projectId,
        from: date,
        to: date,
        timeZone: "UTC",
      }),
  };
}

async function get(page: Page, path: string) {
  const response = await page.request.get(path);
  await expect(response).toBeOK();
  return response.json();
}

async function post(page: Page, path: string, data: object) {
  const response = await page.request.post(path, { headers, data });
  await expect(response).toBeOK();
  return response.json();
}

async function unavailable(page: Page, url: string) {
  const response = await page.goto(url);
  await expect(
    page.getByRole("heading", { name: "Page unavailable" }),
  ).toBeVisible();
  expect(response?.headers()["cache-control"]).toContain("no-store");
  expect(await response?.text()).not.toMatch(
    /Accounting|Acme|Retained answers|GitHub Pages|Freelancer research|Orbit|mentionRate":\s*\{/,
  );
  await expect(
    page.getByText(/Accounting|Acme|Orbit|GitHub Pages|3 \/ 10/),
  ).toHaveCount(0);
}

let stop: () => Promise<void>;
test.beforeAll(async () => {
  stop = await startApi("e2e-insights");
});
test.afterAll(async () => {
  await stop();
});

test("14A · A rate opens its matching and eligible answers and a saved view respects project access", async ({
  page,
  browser,
}) => {
  test.setTimeout(60_000);
  const viewer = await browser.newPage({ baseURL });
  try {
    await withSession(viewer.context(), async ({ user: teammate }) => {
      let evidenceUrl = "";
      await withSession(page.context(), async ({ user }) => {
        const { path, api, projectId, otherId, url } = setup(user.id);
        await page.goto(url("visibility", first));
        const rate = link(page, "Brand mention rate");
        await expect(rate).toContainText("3 / 10");
        await rate.click();
        await expect(
          page.getByRole("heading", { name: "Mention evidence" }),
        ).toBeVisible();
        const evidence = page.getByRole("dialog", { name: "Mention evidence" });
        await expect(evidence).toHaveAttribute("data-side", "right");
        await page.mouse.click(14, 140);
        await expect(evidence).toBeVisible();
        evidenceUrl = page.url();
        const snapshotId = new URL(evidenceUrl).searchParams.get("snapshotId");
        expect(snapshotId).toBeTruthy();
        const report = api + "/reports/" + snapshotId;
        const rows = link(page, question);
        await expect(rows).toHaveCount(3);
        const hits = await get(page, report + "/records?result=mentioned");
        expect(hits).toMatchObject({ eligible: 10, mentioned: 3, total: 3 });
        const ids = (data: { rows: { observationId: string }[] }) =>
          data.rows.map((row) => row.observationId);
        expect(
          await rows.evaluateAll((links) =>
            links.map((a) =>
              new window.URL(
                a.getAttribute("href")!,
                location.href,
              ).searchParams.get("observationId"),
            ),
          ),
        ).toEqual(ids(hits));
        await link(page, "Eligible (10)").click();
        await expect(rows).toHaveCount(10);
        const eligible = await get(page, report + "/records?result=eligible");
        expect(eligible.rows).toHaveLength(10);
        expect(ids(eligible)).toEqual(expect.arrayContaining(ids(hits)));
        await link(page, "Missed (7)").click();
        await expect(rows).toHaveCount(7);
        await link(page, "Mentioned (3)").click();
        await expect(rows).toHaveCount(3);
        await link(page, "Back to visibility").click();
        await expect(rate).toContainText("3 / 10");
        expect(
          Object.fromEntries(new URL(page.url()).searchParams),
        ).toMatchObject({
          from: first,
          to: first,
          timeZone: "UTC",
          project: projectId,
        });
        await button(page, "Saved views").click();
        await page.getByLabel("View name").fill(viewName);
        await button(page, "Save").click();
        await expect
          .poll(() => get(page, api + "/reports/views"))
          .toMatchObject([
            {
              name: viewName,
              page: "visibility",
              filters: { from: first, to: first, timeZone: "UTC" },
            },
          ]);

        await unavailable(viewer, evidenceUrl);
        const invite = await post(page, path + "/invitations", {
          email: teammate.email,
          role: "viewer",
          projectIds: [projectId],
        });
        await post(viewer, "/api/v1/invitations/accept", invite);
        await viewer.goto(url("visibility", mixed));
        await button(viewer, "Saved views").click();
        await expect(viewer.getByLabel("View name")).toHaveCount(0);
        await expect(button(viewer, "Save")).toHaveCount(0);
        await link(viewer, viewName).click();
        await expect(viewer).toHaveURL(/from=2026-01-01/);
        await expect(link(viewer, "Brand mention rate")).toContainText(
          "3 / 10",
        );
        await viewer.goto(evidenceUrl);
        await expect(link(viewer, question)).toHaveCount(3);
        await link(viewer, question).first().click();
        await expect(
          viewer.getByRole("heading", { name: "Original answer" }),
        ).toBeVisible();
        const answerUrl = viewer.url();
        await unavailable(viewer, answerUrl.replace(projectId, otherId));
        await expect(
          await page.request.patch(path + "/members/" + teammate.id, {
            headers,
            data: { role: "viewer", projectIds: [otherId] },
          }),
        ).toBeOK();
        for (const deepLink of [evidenceUrl, answerUrl, url("home", first)])
          await unavailable(viewer, deepLink);
        for (const endpoint of [
          api + "/reports/views",
          report + "/records",
          report + "/groups?by=assistant",
          api + "/checks/" + hits.rows[0].checkId,
          api + "/answers/" + hits.rows[0].answerId,
        ]) {
          const denied = await viewer.request.get(endpoint);
          expect(denied.status()).toBe(404);
          expect(await denied.text()).not.toMatch(
            /Acme|Accounting|Orbit|Freelancer research/,
          );
        }
      });
      await unavailable(viewer, evidenceUrl);
    });
  } finally {
    await viewer.close();
  }
});

test("A zero mention rate opens the missed answers and preserves the selected question", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { url } = setup(user.id);
    await page.goto(url("prompts", mixed));
    await link(page, "Consistent misses").click();
    const prompts = link(page, missed);
    await expect(prompts).toHaveCount(2);
    expect(new URL(page.url()).searchParams.has("snapshotId")).toBe(false);

    const promptId = new URL(
      (await prompts.first().getAttribute("href"))!,
      baseURL,
    ).searchParams.get("promptIdDetail");
    expect(promptId).toBeTruthy();
    const home = new URL(url("home", mixed), baseURL);
    home.searchParams.set("promptId", promptId!);
    home.searchParams.set("channel", "api");
    await page.goto(home.href);
    const mentions = link(page, "Brand mention rate");
    await expect(mentions).toContainText("0 / 2");
    await mentions.click();
    await expect(link(page, "Eligible (2)")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(link(page, "Mentioned (0)")).toBeVisible();
    await expect(link(page, "Missed (2)")).toBeVisible();
    await expect(link(page, missed)).toHaveCount(2);
    expect(new URL(page.url()).searchParams.get("snapshotId")).toBeTruthy();
  });
});

test("Recommendation, citation and sentiment evidence preserve the matching and eligible answers", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { url, api } = setup(user.id);
    await page.goto(url("visibility", first));
    await link(page, "Recommended").click();
    const rows = page.getByRole("article");
    await expect(link(page, "Matching (2)")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(rows).toHaveCount(2);
    await expect(rows.getByText("Recommended", { exact: true })).toHaveCount(2);
    await expect(rows.getByText("Rank 2", { exact: true })).toBeVisible();
    await expect(rows.getByText("Rank 4", { exact: true })).toBeVisible();
    const snapshot = new URL(page.url()).searchParams.get("snapshotId");
    const endpoint =
      api +
      "/reports/" +
      snapshot +
      "/records?metric=recommendationAmongAnswers&channel=app&result=matched&limit=1";
    const one = await get(page, endpoint);
    expect(one).toMatchObject({
      sample: { matched: 2, total: 10 },
      total: 2,
      next: expect.any(String),
    });
    const two = await get(page, endpoint + "&cursor=" + one.next);
    expect(two).toMatchObject({
      sample: { matched: 2, total: 10 },
      total: 2,
      next: null,
    });
    expect(two.rows[0].observationId).not.toBe(one.rows[0].observationId);
    await link(page, "Eligible (10)").click();
    await expect(rows).toHaveCount(10);
    await link(rows.filter({ hasText: "Rank 2" }), question).click();
    await expect(
      page.getByRole("heading", { name: "Original answer" }),
    ).toBeVisible();
    await expect(rows.getByText("Rank 2", { exact: true })).toBeVisible();
    await expect(
      rows.getByText("Tone · positive", { exact: true }),
    ).toBeVisible();
    await expect(rows.getByText("Recommended", { exact: true })).toBeVisible();
    await link(page, "Back to visibility").click();
    await expect(link(page, "Eligible (10)")).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(new URL(page.url()).searchParams.get("snapshotId")).toBe(snapshot);
    await link(page, "Back to visibility").click();
    await page
      .getByRole("combobox", { name: "Group by" })
      .selectOption("specificity");
    const levels = page.getByRole("table", {
      name: "Visibility by Specificity",
    });
    await expect(levels).toContainText("estimated");
    await levels.getByRole("link").first().click();
    await expect(
      page.getByRole("heading", { name: "Mention evidence" }),
    ).toBeVisible();
    await link(page, "Back to visibility").click();
    await page
      .getByRole("combobox", { name: "Group by" })
      .selectOption("targetUrl");
    const targets = page.getByRole("table", {
      name: "Visibility by Target page",
    });
    await expect(targets).toContainText("Exact page citations");
    await targets.locator('a[href*="metric=exactPage"]').first().click();
    await expect(link(page, "Eligible (8)")).toBeVisible();
    await link(page, "Back to visibility").click();
    await page
      .getByRole("combobox", { name: "Group by" })
      .selectOption("assistant");
    const breakdown = page.getByRole("table", {
      name: "Visibility by Assistant",
    });
    await link(breakdown, "25%").click();
    await expect(link(page, "Matching (2)")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(
      rows.getByText("Owned page cited", { exact: true }),
    ).toHaveCount(2);
    await link(page, "Eligible (8)").click();
    await expect(rows).toHaveCount(8);
    await expect(
      rows.getByText("No owned citation", { exact: true }),
    ).toHaveCount(6);
    await link(page, "Back to visibility").click();
    await page.getByRole("link", { name: /^negative · 1$/i }).click();
    await expect(link(page, "Matching (1)")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(rows).toHaveCount(1);
    await expect(
      rows.getByText("Tone · negative", { exact: true }),
    ).toBeVisible();
    await link(page, "Back to visibility").click();
    await page.getByRole("link", { name: /^neutral · 0$/i }).click();
    await expect(link(page, "Matching (0)")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(rows).toHaveCount(0);
    await link(page, "Eligible (3)").click();
    await expect(rows).toHaveCount(3);
    await link(page, "Back to visibility").click();
    await link(page, "Average rank").click();
    await expect(rows).toHaveCount(2);
    await expect(rows.getByText("Rank 4", { exact: true })).toBeVisible();
    await expect(link(page, "Matching (2)")).toHaveCount(0);
  });
});

test("14B · Buyer and country filters preserve channel denominators and a late answer leaves existing snapshots intact", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { url, api, late, buyerId } = setup(user.id);
    await page.goto(url("visibility", mixed));
    const rate = (channel: string) =>
      link(
        page.getByRole("region", { name: channel, exact: true }),
        "Brand mention rate",
      );
    const app = rate("App");
    const direct = rate("Direct API");
    await expect(app).toContainText("2 / 4");
    await expect(direct).toContainText("3 / 5");
    await button(page, "Filters").click();
    await page
      .getByLabel("Country", { exact: true })
      .selectOption({ label: "India" });
    await page
      .getByLabel("Buyer", { exact: true })
      .selectOption({ label: "Founders" });
    await button(page, "Apply filters").click();
    await expect(app).toContainText("1 / 3");
    await expect(direct).toContainText("2 / 4");
    const current = new URL(page.url());
    expect(Object.fromEntries(current.searchParams)).toMatchObject({
      market: "India",
      buyerId,
      from: mixed,
      to: mixed,
    });
    const frozen = new URL(
      (await direct.getAttribute("href"))!,
      baseURL,
    ).searchParams.get("snapshotId");
    expect(frozen).toBeTruthy();
    const report = api + "/reports/" + frozen;
    const groups = await get(page, report + "/groups?by=assistant");
    expect(groups.rows).toHaveLength(2);
    for (const [channel, numerator, denominator] of [
      ["app", 1, 3],
      ["api", 2, 4],
    ] as const) {
      expect(groups.rows).toContainEqual(
        expect.objectContaining({
          channel,
          metrics: expect.objectContaining({
            mentionRate: expect.objectContaining({ numerator, denominator }),
          }),
        }),
      );
    }
    const records = report + "/records?result=eligible&limit=3";
    const before = await get(page, records);
    expect(before).toMatchObject({
      eligible: 7,
      mentioned: 3,
      total: 7,
      next: expect.any(String),
    });
    late();
    await page.reload();
    await expect(app).toContainText("1 / 3");
    await expect(direct).toContainText("3 / 5");
    expect(await get(page, report + "/groups?by=assistant")).toEqual(groups);
    expect(await get(page, records)).toEqual(before);
    const after = await get(page, records + "&cursor=" + before.next);
    const last = await get(page, records + "&cursor=" + after.next);
    expect(last.next).toBeNull();
    const all = [...before.rows, ...after.rows, ...last.rows];
    expect(all).toHaveLength(7);
    expect(new Set(all.map((row) => row.observationId)).size).toBe(7);
    current.searchParams.set("snapshotId", frozen!);
    await page.goto(current.href);
    await expect(app).toContainText("1 / 3");
    await expect(direct).toContainText("2 / 4");
  });
});

async function activate(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  for (let i = 0; i < 45; i++) {
    if (await target.evaluate((node) => node === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
  await page.keyboard.press("Enter");
}

async function fitsPhone(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
}

test("14C · Keyboard navigation reaches the exact missed answer, search and citations on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await withSession(page.context(), async ({ user }) => {
    const { url } = setup(user.id);
    await page.goto(url("home", mixed));
    await expect(page.getByText(missed, { exact: true })).toBeVisible();
    await fitsPhone(page);
    await activate(page, link(page, "Open missed answer"));
    await expect(
      page.getByRole("heading", { name: "Original answer" }),
    ).toBeVisible();
    const answer = page.getByRole("dialog", { name: missed });
    await expect(answer).toHaveAttribute("data-side", "right");
    await expect(answer).toHaveCSS("width", "390px");
    await expect(answer.locator('mark[data-name="Orbit"]')).toHaveText("Orbit");
    await expect(
      answer.getByText(/automatically reconciles monthly transactions/),
    ).toBeVisible();
    await expect(
      answer.getByText("Search queries", { exact: true }),
    ).toBeVisible();
    await expect(
      answer.getByRole("listitem").filter({ hasText: missed }),
    ).toBeVisible();
    await expect(
      answer.locator('strong > a[href="https://orbit.invalid/reconcile"]'),
    ).toBeVisible();
    await activate(
      page,
      answer.locator("summary").filter({ hasText: "Other sources" }),
    );
    await expect(
      answer.locator('strong > a[href="https://orbit.invalid/guide"]'),
    ).toBeVisible();
    await fitsPhone(page);
    await activate(page, link(page, "Back to question"));
    await expect(
      answer.getByRole("list", { name: "All repeats" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: missed, exact: true }),
    ).toBeVisible();
    await fitsPhone(page);
    await activate(page, link(page, "Back to home"));
    await expect(link(page, "Open missed answer")).toBeVisible();

    await page.goto(url("prompts", mixed));
    await fitsPhone(page);
    await activate(page, link(page, "Consistent misses"));
    await expect(link(page, question)).toHaveCount(0);
    await expect(link(page, missed)).toHaveCount(2);
    await activate(page, link(page, missed).first());
    await expect(link(page, "Open answer")).toHaveCount(2);
    await activate(page, link(page, "Open answer").first());
    await expect(
      answer.getByText(/automatically reconciles monthly transactions/),
    ).toBeVisible();
  });
});

test("Prompts separates generated variants and manages repeated questions once per selection", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { url } = setup(user.id);
    await page.goto(url("prompts", mixed));
    await expect(page.getByText(variant)).toHaveCount(0);
    const prompts = page.getByRole("list", { name: "Prompts" });
    await expect(prompts.getByRole("listitem")).toHaveCount(6);
    await page.getByRole("checkbox", { name: "Select this page" }).check();
    await button(page, "Pause").click();
    await expect(prompts.getByText(/· paused ·/)).toHaveCount(6);
    await page.getByRole("checkbox", { name: "Select this page" }).check();
    await button(page, "Approve").click();
    await expect(prompts.getByText(/· approved ·/)).toHaveCount(6);
    await link(page, "Generated variants").click();
    await expect(link(page, "Generated variants")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await link(page, "Unchecked prompts").click();
    await expect(prompts.getByText(variant, { exact: true })).toBeVisible();
    await expect(link(page, question)).toHaveCount(0);
  });
});

test("Home distinguishes setup from partial data, and excluded checks explain missing answers", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { path, url } = setup(user.id);
    const empty = await post(page, path + "/projects", { name: "New project" });
    const setupUrl = new URL(url("home", first), baseURL);
    setupUrl.searchParams.set("project", empty.id);
    await page.goto(setupUrl.href);
    await expect(
      page.getByRole("heading", { name: "Start tracking visibility" }),
    ).toBeVisible();
    await expect(link(page, "Set up website")).toBeVisible();
    await expect(button(page, "Saved views")).toHaveCount(0);
    await page.goto(url("home", first));
    await expect(
      page.getByText("Partial coverage", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(/Stale · Over 7 days/)).toBeVisible();
    await expect(page.getByText("No upcoming checks.")).toBeVisible();
    for (const [tab, name] of [
      ["Schedules", "Manage schedules"],
      ["Connections", "Manage keys"],
    ] as const) {
      await link(page, name).click();
      await expect(button(page, tab)).toHaveAttribute("aria-pressed", "true");
      await page.goto(url("home", first));
    }
    await link(page, "10 eligible · 13 checks").click();
    await expect(link(page, question)).toHaveCount(13);
    await page
      .getByRole("article")
      .filter({ has: page.getByText("failed", { exact: true }) })
      .getByRole("link", { name: question, exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "No answer recorded" }),
    ).toBeVisible();
    await link(page, "Back to home").click();
    await expect(link(page, question)).toHaveCount(13);
  });
});

test("Visibility compares periods and keeps the selected breakdown when returning from an answer", async ({
  page,
}) => {
  await withSession(page.context(), async ({ user }) => {
    const { url } = setup(user.id);
    await page.goto(
      url("visibility", "2026-01-02") +
        "&previousFrom=" +
        first +
        "&previousTo=" +
        first,
    );
    await expect(page.getByText("Too few matches").first()).toBeVisible();
    await page
      .getByRole("combobox", { name: "Group by" })
      .selectOption("market");
    const table = page.getByRole("table", { name: "Visibility by Country" });
    await expect(table).toContainText("10 / 12");
    await link(table, "India").click();
    await expect(link(page, "Mentioned (10)")).toBeVisible();
    await expect(link(page, "Eligible (12)")).toBeVisible();
    await link(page, question).first().click();
    await expect(
      page.getByRole("heading", { name: "Original answer" }),
    ).toBeVisible();
    await link(page, "Back to visibility").click();
    await expect(link(page, "Eligible (12)")).toBeVisible();
    await link(page, "Back to visibility").click();
    await expect(page.getByRole("combobox", { name: "Group by" })).toHaveValue(
      "market",
    );
    await expect(table).toContainText("10 / 12");
  });
});

test("16.5 · Project navigation keeps report dates and opens workspace tools and mobile project search", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await withSession(page.context(), async ({ user }) => {
    const { url, projectId, otherId } = setup(user.id);
    await page.goto(url("home", first));
    const primary = page.getByRole("navigation", { name: "Primary" });
    await expect(primary.getByRole("link")).toHaveText([
      "Home",
      "Insights",
      "Content",
      "Visibility",
      "Prompts",
      "Competitors",
      "Sources",
    ]);
    await page
      .locator("summary")
      .filter({ hasText: /coverage/ })
      .click();
    await expect(
      page.getByRole("heading", { name: "Sample coverage" }),
    ).toBeVisible();
    await link(page, "All activity").click();
    await expect(
      page.getByRole("combobox", { name: "Project", exact: true }),
    ).toHaveValue(projectId);
    await expect(link(page, "Team")).toBeVisible();
    await link(page, "Brand").click();
    await expect(page).toHaveURL(new RegExp("project=" + projectId));
    await page.goto(url("visibility", first));
    await link(page, "Checks").click();
    await expect(page).toHaveURL(/view=checks/);
    await link(page, "Reports").click();
    await expect(page).toHaveURL(/view=reports/);
    await link(primary, "Prompts").click();
    await link(page, "Question library").click();
    await expect(
      page.getByRole("heading", { name: "Buyer questions" }),
    ).toBeVisible();
    expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject({
      project: projectId,
      from: first,
      to: first,
      view: "library",
    });
    await page.keyboard.press("Control+k");
    const dialog = page.getByRole("dialog");
    await expect(link(dialog, "Operations")).toHaveCount(0);
    const search = dialog.getByRole("textbox", { name: "Search pages" });
    await search.fill("providers keys");
    await search.press("Enter");
    await expect(
      page.getByRole("heading", { name: "AI providers" }),
    ).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await button(page, "Toggle navigation").click();
    await button(page, "Switch project, Accounting").click();
    const projects = dialog.getByRole("textbox", { name: "Search projects" });
    await projects.fill("Retained answers");
    await projects.press("Enter");
    await expect(page).toHaveURL(new RegExp("project=" + otherId));
    await expect(dialog).toHaveCount(0);
    await expect(primary).toBeHidden();
    await fitsPhone(page);
  });
});

test("20 · A single miss stays on watch, links to the original answer and keeps its review across refreshes", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await withSession(page.context(), async ({ user }) => {
    const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const { workspaceId, projectId, otherId } = JSON.parse(
      seed(user.id, "single-miss", day),
    );
    const params = new URLSearchParams({
      workspace: workspaceId,
      project: projectId,
    });
    const endpoint =
      "/api/v1/workspaces/" +
      workspaceId +
      "/projects/" +
      projectId +
      "/reports/insights";
    await page.goto(
      "/home?" + params + "&from=" + day + "&to=" + day + "&timeZone=UTC",
    );
    await page.getByRole("link", { name: /^Insights ·/ }).click();
    await expect(
      page.getByRole("heading", { name: "Insights", exact: true }),
    ).toBeVisible();
    expect(new URL(page.url()).searchParams.has("from")).toBe(false);
    async function refresh() {
      const refreshed = page.waitForResponse(
        (response) =>
          response.url().endsWith(endpoint + "/refresh") &&
          response.request().method() === "POST",
      );
      await button(page, "Refresh insights").click();
      expect((await refreshed).ok()).toBe(true);
      await expect(button(page, "Refresh insights")).toBeEnabled();
    }
    await refresh();
    const row = page.getByRole("article").filter({ hasText: "Watchlist" });
    await expect(row).toHaveCount(1);
    await expect(
      page.getByText("Recommended action", { exact: true }),
    ).toHaveCount(0);
    const id = await row.getAttribute("aria-labelledby");
    await refresh();
    await expect(row).toHaveAttribute("aria-labelledby", id!);
    await page.setViewportSize({ width: 390, height: 844 });
    await fitsPhone(page);
    await row.getByRole("button", { name: "View evidence" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toHaveAttribute("data-side", "right");
    await expect(dialog.getByText(/Still needed/)).toBeVisible();
    await fitsPhone(page);
    await dialog.locator('a[href^="/prompts?"]').first().click();
    await expect(
      page.getByRole("heading", { name: "Original answer" }),
    ).toBeVisible();
    await expect(
      page.getByText(/offers bookkeeping for freelancers/),
    ).toBeVisible();
    await link(page, "Back to insights").click();
    await expect(page).toHaveURL(/\/insights\?.*proposal=/);
    await expect(
      dialog.getByRole("heading", { name: /^Evidence \(/ }),
    ).toBeVisible();
    await button(page, "Dismiss").click();
    await expect(dialog).toHaveCount(0);
    await expect(row).toHaveCount(0);
    await refresh();
    const tabs = page.getByRole("navigation", { name: "Insights" });
    await tabs.getByRole("link", { name: /History/ }).click();
    await expect(row).toHaveAttribute("aria-labelledby", id!);
    await row.getByRole("button", { name: "View evidence" }).click();
    await button(page, "Reopen").click();
    await expect(row).toHaveCount(0);
    await tabs.getByRole("link", { name: /For review/ }).click();
    await expect(row).toHaveAttribute("aria-labelledby", id!);
    await expect(row).toContainText("reopened");
    params.set("project", otherId);
    await page.goto("/insights?" + params + "&proposal=" + id);
    await expect(
      page.getByRole("heading", { name: "Insights", exact: true }),
    ).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText(/Orbit|Acme|freelancers/)).toHaveCount(0);
  });
});

test("21 · An assignment survives review, publication starts a separate comparison and reopening retains the result", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await withSession(page.context(), async ({ user }) => {
    const yesterday = new Date(Date.now() - 86_400_000)
      .toISOString()
      .slice(0, 10);
    const { workspaceId, projectId, otherId } = JSON.parse(
      seed(user.id, "single-miss", yesterday),
    );
    const params = new URLSearchParams({
      workspace: workspaceId,
      project: projectId,
    });
    const reports =
      "/api/v1/workspaces/" +
      workspaceId +
      "/projects/" +
      projectId +
      "/reports";
    const path = reports + "/actions";
    const scope = "Explain automatic reconciliation on the accounting page.";
    const criteria = "Measure changes in mentions for freelancer questions.";
    const dialog = page.getByRole("dialog");
    const tabs = page.getByRole("navigation", { name: "Insights" });
    const article = page.getByRole("article").filter({ hasText: scope });
    await post(page, reports + "/insights/refresh", {});
    await page.goto("/insights?" + params);

    async function accept() {
      await button(page, "Accept").click();
      await expect(dialog).toContainText("Evidence is limited");
      await dialog.getByLabel("Scope").fill(scope);
      await dialog.getByLabel("Success criteria").fill(criteria);
      await button(page, "Accept action").click();
      await expect(article).toContainText(criteria);
      await expect(tabs.getByRole("link", { name: /Actions/ })).toHaveAttribute(
        "aria-current",
        "page",
      );
      const report = await get(page, path);
      expect(report.actions).toHaveLength(1);
      const action = report.actions[0];
      expect(action).toMatchObject({
        status: "accepted",
        ownerId: user.id,
        scope,
        criteria,
      });
      return action;
    }
    const decision = await accept();
    await button(page, "Return to review").click();
    await expect(
      page.getByRole("heading", { name: "No actions yet" }),
    ).toBeVisible();
    await tabs.getByRole("link", { name: /For review/ }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    const action = await accept();
    expect(action.id).not.toBe(decision.id);
    const update = path + "/" + action.id;
    await fitsPhone(page);
    await button(page, "Edit action").click();
    await dialog.getByLabel("Due date").fill("2031-05-14");
    await button(page, "Save changes").click();
    await expect(article).toContainText("Due May 14, 2031");
    const conflict = await page.request.post(update, {
      headers,
      data: { op: "close", revision: action.revision },
    });
    expect(conflict.status()).toBe(409);
    expect(await conflict.json()).toMatchObject({ code: "ACTION_CHANGED" });
    await button(page, "View evidence").click();
    await dialog.locator('a[href^="/prompts?"]').first().click();
    await expect(
      page.getByText(/offers bookkeeping for freelancers/),
    ).toBeVisible();
    await link(page, "Back to insights").click();
    await expect(page).toHaveURL(/\/insights\?.*proposal=/);
    await expect(
      dialog.getByRole("heading", { name: /^Evidence \(/ }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page).not.toHaveURL(/proposal=/);
    await expect(article).toBeVisible();

    async function inspect(example: string) {
      await button(page, "Inspect page").click();
      await expect(dialog.getByLabel("Page URL")).toHaveValue(
        "https://reports.invalid/accounting",
      );
      const sent = page.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().endsWith(update),
      );
      await button(page, "Run inspection").click();
      const result = await sent;
      expect(result.ok()).toBe(true);
      await expect(article).toContainText("Inspecting page");
      const { inspection } = (await get(page, path)).actions[0];
      seed(user.id, "sources", inspection.taskId, example);
      await expect(article).toContainText("Page inspected", {
        timeout: 20_000,
      });
      return inspection.taskId;
    }
    const beforeId = await inspect("omission");
    const published = await page.evaluate(() => {
      const now = new Date();
      return new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
        .toISOString()
        .slice(0, 19);
    });
    const afterId = await inspect("owned");
    await button(page, "Verify deployment").click();
    await dialog.getByLabel("Published at").fill(published);
    await button(page, "Confirm deployment").click();
    await expect(article).toContainText("Deployment verified");
    const verified = (await get(page, path)).actions[0];
    expect(verified.deployments).toMatchObject([
      { beforeId, afterId, startedAt: null, readings: [] },
    ]);
    await button(page, "Start tracking").click();
    await expect(article).toContainText("Insufficient observations");
    await button(page, "View outcome").click();
    await expect(dialog).toContainText("Insufficient observations");
    await expect(
      dialog.getByRole("row", { name: /Brand mentions/ }),
    ).toContainText("0/1");
    await fitsPhone(page);
    await page.keyboard.press("Escape");
    await button(page, "Pause tracking").click();
    await button(page, "Resume tracking").click();
    await expect(button(page, "Pause tracking")).toBeVisible();
    await button(page, "Close action").click();
    await button(page, "Reopen action").click();
    await expect(article.getByText("Accepted", { exact: true })).toBeVisible();
    await expect(button(page, "Start tracking")).toHaveCount(0);
    await button(page, "View outcome").click();
    await expect(dialog).toContainText("Insufficient observations");
    await page.keyboard.press("Escape");
    params.set("project", otherId);
    await page.goto("/insights?" + params + "&actions=1");
    await expect(
      page.getByRole("heading", { name: "No actions yet" }),
    ).toBeVisible();
    await expect(article).toHaveCount(0);
    expect((await get(page, path.replace(projectId, otherId))).actions).toEqual(
      [],
    );
  });
});
