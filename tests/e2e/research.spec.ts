import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { baseURL, startApi, withSession } from "./api.js";
import { fitsPhone, project, fixture } from "./traffic-fixtures.js";

const headers = { Origin: baseURL };
let stop: () => Promise<void>;

test.beforeAll(async () => {
  stop = await startApi("e2e-research", undefined, "google");
});
test.afterAll(async () => {
  await stop();
});

test("30A · Research checks readiness and keeps disabled settings without provider purchases", async ({
  page,
  context,
  request,
}) => {
  test.setTimeout(60_000);
  await withSession(context, async ({ user }) => {
    const { settings, api } = project(user.id);
    const path = api + "/research";
    expect((await request.get(path)).status()).toBe(401);
    await page.goto(settings.replace("&view=google", "&view=search"));
    const nav = page.getByRole("navigation", { name: "Search views" });
    const research = nav.getByRole("link", { name: "Research" });
    await research.click();
    await expect(research).toHaveAttribute("aria-current", "page");
    await expect(page).toHaveURL(/section=research/);
    const run = page.getByRole("button", { name: "Run research" });
    await expect(run).toBeDisabled();
    const schedule = page.getByRole("button", { name: "Schedule off" });
    await schedule.click();
    const drawer = page.getByRole("dialog");
    await expect(drawer).toHaveAttribute("data-side", "right");
    const save = drawer.getByRole("button", { name: "Save schedule" });
    const pace = drawer.getByRole("spinbutton", { name: /Articles per week/ });
    const recurring = drawer.getByRole("checkbox", {
      name: "Enable recurring research",
    });
    const v2 = drawer.getByRole("checkbox", { name: "Use V2 research" });
    await pace.fill("0");
    await expect(save).toBeDisabled();
    await pace.fill("3");
    await drawer.getByText("Topic exclusions (optional)").click();
    const topics = drawer.getByRole("textbox", { name: "Topic exclusions" });
    await topics.fill("x".repeat(121));
    await expect(save).toBeDisabled();
    await topics.fill("loan offers\n loan offers ");
    await v2.check();
    await recurring.check();
    await expect(
      drawer.getByRole("button", { name: "Review and confirm" }),
    ).toBeDisabled();
    await recurring.uncheck();
    await page.mouse.click(12, 200);
    await expect(drawer).toBeVisible();
    await save.click();
    await expect(drawer).toBeHidden();
    await expect(
      page.getByText("Settings saved. Scheduled research is off."),
    ).toBeVisible();
    const body = {
      id: randomUUID(),
      policy: "default",
      shadow: false,
      ignoreDead: false,
    };
    expect(
      (
        await page.request.post(path + "/run", {
          headers: { Origin: "https://other.invalid" },
          data: body,
        })
      ).status(),
    ).toBe(403);
    expect(
      (
        await page.request.post(path + "/run", {
          headers,
          data: { ...body, ignoreDead: true },
        })
      ).status(),
    ).toBe(400);
    expect(
      (
        await page.request.post(path + "/run", { headers, data: body })
      ).status(),
    ).toBe(409);
    const response = await page.request.get(path);
    await expect(response).toBeOK();
    expect(await response.json()).toMatchObject({
      schedule: {
        enabled: false,
        articlesPerWeek: 3,
        policy: "v2",
        blockedTopics: ["loan offers"],
      },
      runs: [],
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(run).toBeDisabled();
    await fitsPhone(page);
    await schedule.click();
    await expect(pace).toHaveValue("3");
    await expect(topics).toHaveValue("loan offers");
    await expect(v2).toBeChecked();
    await expect(recurring).not.toBeChecked();
    await drawer.getByRole("button", { name: "Close" }).click();
    await nav.getByRole("link", { name: "Search Console" }).click();
    await expect(research).not.toHaveAttribute("aria-current", "page");
  });
});

test("30B–H · A running comparison resolves into ordered decisions, traceable evidence and provider costs", async ({
  page,
  context,
}) => {
  test.setTimeout(60_000);
  await withSession(context, async ({ user }) => {
    const { settings, workspaceId, projectId, api, workspace, otherId } =
      project(
        user.id,
        new Date(Date.now() - 86400000).toISOString().slice(0, 10),
      );
    const path = api + "/research";
    const { id } = fixture("research-data", user.id, workspaceId, projectId);
    await page.goto(
      settings.replace("&view=google", "&view=search&section=research"),
    );
    await expect(page.getByText(/Reading search results/)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Run research" }),
    ).toBeDisabled();
    const { promoted, keyword, snapshot } = fixture(
      "research-data",
      user.id,
      workspaceId,
      projectId,
      id,
    );
    const decisions = page.getByRole("table", { name: "Research decisions" });
    await expect(decisions).toBeVisible({ timeout: 15_000 });
    await expect(decisions.locator("tbody button")).toHaveCount(3);
    await expect(
      decisions.locator("tbody button").first(),
    ).toHaveAccessibleName(promoted);
    await expect(decisions.locator("td[data-label=Difficulty]")).toHaveText([
      "18",
      "0",
      "0",
    ]);
    await expect(page.getByText(/Comparison only/)).toBeVisible();
    const order = page.getByLabel("Research order", { exact: true });
    await order.click();
    await page.getByRole("option", { name: "Before competition" }).click();
    await expect(
      decisions.locator("tbody button").first(),
    ).toHaveAccessibleName(keyword);
    await order.click();
    await page.getByRole("option", { name: "After competition" }).click();
    await expect(decisions.locator("td[data-label=Order]")).toHaveText([
      "1",
      "2",
      "—",
    ]);
    await order.click();
    await page.getByRole("option", { name: "Pedicule priority" }).click();
    await expect(
      page.getByText("$0.0025 recorded · 1 cached · 1 unknown cost"),
    ).toBeVisible();
    const drawer = page.getByRole("dialog");
    const close = drawer.getByRole("button", { name: "Close" });
    await decisions.getByRole("button", { name: promoted }).click();
    await expect(drawer).toHaveAttribute("data-side", "right");
    await expect(
      drawer.getByText("After competition").locator(".."),
    ).toContainText("2");
    await expect(
      drawer.getByText("Pedicule priority").locator(".."),
    ).toContainText("1");
    await expect(
      drawer.getByText("What software can reconcile transactions?"),
    ).toBeVisible();
    await drawer
      .getByRole("button", { name: "Read saved answer" })
      .first()
      .click();
    await expect(
      drawer.getByText(/Acme and Orbit support bank reconciliation/),
    ).toBeVisible();
    await page.mouse.click(12, 200);
    await expect(drawer).toBeVisible();
    await close.click();
    await decisions.getByRole("button", { name: keyword }).click();
    await expect(drawer.getByText("Audience fit").locator("..")).toContainText(
      "91%",
    );
    await expect(drawer.getByText("AI Overview present")).toBeVisible();
    await expect(
      drawer.getByRole("link", { name: "Invoice guide" }),
    ).toHaveAttribute("href", "https://example.org/invoices");
    await expect(
      drawer.getByRole("link", { name: "Unavailable source" }),
    ).toHaveCount(0);
    await close.click();

    await page.setViewportSize({ width: 390, height: 844 });
    await fitsPhone(page);
    const filter = page.getByRole("textbox", { name: "Filter research" });
    await filter.fill("Invoices");
    await expect(decisions.locator("tbody button")).toHaveCount(1);
    await filter.fill("");
    await page.getByLabel("Decision", { exact: true }).click();
    await page.getByRole("option", { name: /Deferred/ }).click();
    await decisions.getByRole("button", { name: "tax preparation" }).click();
    await expect(
      drawer.getByText("The model deferred this decision."),
    ).toBeVisible();
    await fitsPhone(page);
    await close.click();

    await filter.fill("tax");
    await order.click();
    await page.getByRole("option", { name: "After competition" }).click();
    const details = page.getByRole("link", { name: "Run details" });
    await expect(details).toHaveAttribute("href", /ranking=rank/);
    await details.click();
    const report = page.getByRole("article");
    await expect(
      report.getByRole("heading", { level: 1, name: "Research comparison" }),
    ).toBeVisible();
    await expect(drawer).toHaveCount(0);
    await expect(decisions).toHaveCount(0);
    await expect(page).toHaveURL(/report=details/);
    expect(new URL(page.url()).searchParams.get("run")).toBe(id);
    const reportUrl = page.url();
    await page.reload();
    await expect(report.getByText(keyword, { exact: true })).toBeVisible();
    await expect(report.getByText(/expense ledger/)).toBeVisible();
    const requests = report.getByRole("table", { name: "Provider requests" });
    await expect(
      requests.getByText(/complete · /).filter({ hasText: snapshot }),
    ).toBeVisible();
    await expect(requests.getByText("Cached", { exact: true })).toBeVisible();
    await fitsPhone(page);
    const search = report.getByRole("searchbox", {
      name: "Filter provider activity",
    });
    await search.fill(snapshot);
    await expect(requests.locator("tbody tr")).toHaveCount(1);
    await search.fill("absent request");
    await expect(report.getByText("No matching requests.")).toBeVisible();
    await search.clear();
    await expect(requests.locator("tbody tr")).toHaveCount(3);
    const back = page.getByRole("link", { name: "Back to research" });
    await back.click();
    await expect(filter).toHaveValue("tax");
    await expect(page.getByLabel("Decision", { exact: true })).toContainText(
      "Deferred",
    );
    await expect(order).toContainText("After competition");
    await expect(decisions.locator("tbody button")).toHaveCount(1);
    await expect(page).not.toHaveURL(/report=details/);
    await page.getByLabel("Research run", { exact: true }).click();
    await page.getByRole("option", { name: /Scheduled/ }).click();
    await expect(
      page.getByText("Existing ideas meet the inventory target."),
    ).toBeVisible();
    await expect(decisions).toBeHidden();

    await page.getByLabel("Research run", { exact: true }).click();
    await page.getByRole("option", { name: /One-time/ }).click();
    await expect(decisions.locator("td[data-label=Difficulty]")).toHaveText(
      "—",
    );
    await decisions
      .getByRole("button", { name: "small business payroll" })
      .click();
    await expect(drawer.getByText("Days seen").locator("..")).toContainText(
      "7",
    );
    await expect(drawer.getByText("Impressions").locator("..")).toContainText(
      "117",
    );
    await close.click();
    const saved = await page.request.get(path);
    await expect(saved).toBeOK();
    expect(await saved.json()).toMatchObject({
      readiness: { inventory: 0 },
      runs: [
        { id, shadow: true, status: "completed" },
        { status: "skipped" },
        { status: "completed", shadow: false },
      ],
    });
    const isolated = await page.request.get(
      workspace + "/projects/" + otherId + "/research",
    );
    await expect(isolated).toBeOK();
    expect(await isolated.json()).toMatchObject({ runs: [] });

    await page.goto(reportUrl.replace(id, randomUUID()));
    await expect(
      page.getByText("This research run is unavailable in this project."),
    ).toBeVisible();
    await expect(requests).toHaveCount(0);
    await back.click();
    await expect(decisions.locator("tbody button")).toHaveCount(3);
    await details.click();
    await expect(report).toBeVisible();
    await page.goBack();
    await expect(decisions).toBeVisible();
  });
});

test("30A · A viewer can read assigned research but cannot start or schedule it", async ({
  page,
  context,
  browser,
}) => {
  test.setTimeout(60_000);
  await withSession(context, async ({ user }) => {
    const { workspace, api, settings, workspaceId, projectId, otherId } =
      project(
        user.id,
        new Date(Date.now() - 86400000).toISOString().slice(0, 10),
      );
    const { id } = fixture("research-data", user.id, workspaceId, projectId);
    const { promoted } = fixture(
      "research-data",
      user.id,
      workspaceId,
      projectId,
      id,
    );
    const viewer = await browser.newPage({ baseURL });
    try {
      await withSession(viewer.context(), async ({ user: guest }) => {
        const path = api + "/research";
        expect((await viewer.request.get(path)).status()).toBe(404);
        const invitation = await page.request.post(workspace + "/invitations", {
          headers,
          data: { email: guest.email, role: "viewer", projectIds: [projectId] },
        });
        await expect(invitation).toBeOK();
        await expect(
          await viewer.request.post("/api/v1/invitations/accept", {
            headers,
            data: await invitation.json(),
          }),
        ).toBeOK();
        expect(
          (await viewer.request.get(path.replace(projectId, otherId))).status(),
        ).toBe(404);
        expect(
          (
            await viewer.request.post(path + "/run", {
              headers,
              data: {
                id: randomUUID(),
                policy: "default",
                shadow: true,
                ignoreDead: true,
              },
            })
          ).status(),
        ).toBe(403);
        expect(
          (
            await viewer.request.post(path + "/schedule", {
              headers,
              data: { enabled: false, policy: "default", articlesPerWeek: 2 },
            })
          ).status(),
        ).toBe(403);
        await viewer.goto(
          settings.replace("&view=google", "&view=search&section=research"),
        );
        await expect(
          viewer.getByRole("button", { name: promoted }),
        ).toBeVisible();
        await expect(
          viewer.getByRole("button", { name: "Run research" }),
        ).toHaveCount(0);
        await expect(
          viewer.getByRole("button", { name: "Schedule off" }),
        ).toHaveCount(0);
        await viewer.getByRole("link", { name: "Run details" }).click();
        await expect(
          viewer.getByRole("heading", {
            name: "Research comparison",
            level: 1,
          }),
        ).toBeVisible();
        await expect(
          viewer.getByRole("table", { name: "Provider requests" }),
        ).toBeVisible();
      });
    } finally {
      await viewer.close();
    }
  });
});

test("Older research links resolve within their own project and preserve the search context", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { workspaceId, projectId, otherId, settings, api } = project(user.id);
    const { prior } = fixture(
      "research-data",
      user.id,
      workspaceId,
      projectId,
      "archive",
    );
    const endpoint = api + "/research";
    const recent = await page.request.get(endpoint);
    await expect(recent).toBeOK();
    const { runs } = await recent.json();
    expect(runs).toHaveLength(10);
    expect(runs).not.toContainEqual(expect.objectContaining({ id: prior }));
    expect((await page.request.get(endpoint + "?run=invalid")).status()).toBe(
      404,
    );
    const other = await page.request.get(
      endpoint.replace(projectId, otherId) + "?run=" + prior,
    );
    await expect(other).toBeOK();
    expect(await other.json()).toMatchObject({ runs: [] });

    const list = settings.replace(
      "&view=google",
      "&view=search&section=research&device=MOBILE&run=" + prior,
    );
    await page.goto(list + "&report=details");
    await expect(
      page.getByRole("heading", { level: 1, name: "One-time research" }),
    ).toBeVisible();
    await expect(
      page.getByText("Search Console days").locator(".."),
    ).toContainText("28");
    await page.getByRole("link", { name: "Back to research" }).click();
    await expect(
      page.getByRole("button", { name: "small business payroll" }),
    ).toBeVisible();
    await expect(page).toHaveURL(list);
    await page
      .getByRole("navigation", { name: "Search views" })
      .getByRole("link", { name: "Search Console" })
      .click();
    await expect(page).not.toHaveURL(/run=/);
    await expect(page).toHaveURL(/device=MOBILE/);
  });
});
