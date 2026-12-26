import { expect, test, type Page, type Locator } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { env } from "node:process";
import { createInterface } from "node:readline";
import { apiDirectory, baseURL, startApi, withSession } from "./api.js";
import { fitsPhone, project, fixture } from "./traffic-fixtures.js";

const headers = { Origin: baseURL };
const button = (parent: Page | Locator, name: string) =>
  parent.getByRole("button", { name, exact: true });
const queue = (page: Page) =>
  page.getByRole("list", { name: "Topics", exact: true });
async function filter(page: Page, label: string) {
  await page.getByRole("combobox", { name: "Filter topics" }).click();
  await page
    .getByRole("option", { name: new RegExp("^" + label + " ·") })
    .click();
}
let stop: () => Promise<void>;

test.beforeAll(async () => {
  stop = await startApi("e2e-content");
});
test.afterAll(async () => {
  await stop();
});

test("31 · An empty inventory links to research, rejects invalid settings and persists quiet days without starting a paid job", async ({
  page,
  context,
  request,
}) => {
  await withSession(context, async ({ user }) => {
    const { settings, api, workspaceId, projectId } = project(user.id);
    fixture("content-data", workspaceId, projectId, "empty");
    const path = api + "/content";
    expect((await request.get(path)).status()).toBe(401);
    await page.goto(
      settings.replace("&view=google", "&view=search&section=research"),
    );
    await page
      .getByRole("link", { name: "Content queue", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "No topics waiting" }),
    ).toBeVisible();
    const drawer = page.getByRole("dialog");
    await button(page, "Suggest topic").click();
    await expect(drawer).toHaveAttribute("data-side", "right");
    const topic = drawer.getByRole("textbox", { name: "Topic" });
    await topic.fill("x");
    await expect(button(drawer, "Check topic")).toBeDisabled();
    await topic.fill("Small business bookkeeping");
    await page.mouse.click(14, 90);
    await expect(topic).toHaveValue("Small business bookkeeping");
    await button(drawer, "Check topic").click();
    await expect(drawer.getByRole("alert")).toContainText("worker");
    await button(drawer, "Close").click();
    await button(page, "Automation").click();
    const pace = drawer.getByRole("spinbutton", { name: "Articles per week" });
    const save = button(drawer, "Save automation");
    await pace.fill("8");
    await expect(save).toBeDisabled();
    await pace.fill("3");
    const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    for (const d of days) await button(drawer, d).click();
    await expect(save).toBeDisabled();
    for (const d of days.slice(0, 5)) await button(drawer, d).click();
    await save.click();
    await expect(drawer).toHaveCount(0);
    await page.reload();
    await button(page, "Automation").click();
    await expect(pace).toHaveValue("3");
    await expect(button(drawer, "Sat")).toHaveAttribute("aria-pressed", "true");
    await expect(button(drawer, "Sun")).toHaveAttribute("aria-pressed", "true");
    await button(drawer, "Close").click();
    const response = await page.request.get(path);
    await expect(response).toBeOK();
    expect(await response.json()).toMatchObject({
      counts: { target: 6, backlog: 24, total: 0 },
      schedule: { enabled: false, refill: false, quietDays: [6, 0] },
    });
    expect(
      (
        await page.request.post(path, {
          headers,
          data: {
            action: "settings",
            enabled: false,
            refill: false,
            articlesPerWeek: 3,
            quietDays: [0, 0],
          },
        })
      ).status(),
    ).toBe(400);
    expect(
      (
        await page.request.post(path, {
          headers: { Origin: "https://unrelated.invalid" },
          data: { action: "pause" },
        })
      ).status(),
    ).toBe(403);
    await page.getByRole("link", { name: "Topic research" }).click();
    await expect(page).toHaveURL(/section=research/);
  });
});

test("31 · The queue preserves priority, approvals, parked topics, pauses and activity across desktop and mobile", async ({
  page,
  context,
}) => {
  test.setTimeout(60_000);
  await withSession(context, async ({ user }) => {
    const { settings, workspaceId, projectId, api } = project(user.id);
    const [first, second, agent, parked] = fixture(
      "content-data",
      workspaceId,
      projectId,
    );
    await page.goto(settings.replace("&view=google", "&view=content"));
    const topics = queue(page);
    const rows = topics.getByRole("button");
    const drawer = page.getByRole("dialog");
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toHaveAccessibleName(first.title);
    await expect(rows.first()).toContainText("Difficulty 0");
    await expect(rows.last()).toContainText("Volume unknown");
    await button(topics, second.title).click();
    await expect(drawer).toHaveAttribute("data-side", "right");
    await button(drawer, "Move to front").click();
    await expect(rows.first()).toHaveAccessibleName(second.title);
    await button(topics, second.title).click();
    await button(drawer, "Move down").click();
    await expect(rows.first()).toHaveAccessibleName(first.title);
    await button(topics, second.title).click();
    await button(drawer, "Move up").click();
    await expect(rows.first()).toHaveAccessibleName(second.title);
    await page.reload();
    await expect(rows.first()).toHaveAccessibleName(second.title);
    await button(topics, first.title).click();
    await button(drawer, "Park topic").click();
    await expect(button(topics, parked.title)).toBeVisible();
    await button(topics, first.title).click();
    await button(drawer, "Restore to queue").click();
    await expect(rows.last()).toHaveAccessibleName(first.title);
    await filter(page, "Reserve");
    await button(topics, agent.title).click();
    await button(drawer, "Approve topic").click();
    await expect(rows).toHaveCount(3);
    await button(topics, agent.title).click();
    await button(drawer, "Dismiss").click();
    await button(
      page.getByRole("dialog", { name: "Dismiss topic" }),
      "Dismiss topic",
    ).click();
    await expect(button(topics, agent.title)).toBeVisible();
    await expect(
      page.getByRole("combobox", { name: "Filter topics" }),
    ).toContainText("Rejected");
    await button(page, "Pause").click();
    await expect(button(page, "Resume")).toBeVisible();
    await page.reload();
    await button(page, "Resume").click();
    await button(drawer, "Resume scheduling").click();
    await expect(button(page, "Pause")).toBeVisible();
    const snapshot = await (await page.request.get(api + "/content")).json();
    expect(snapshot.schedule.paused).toBe(false);
    expect(snapshot.counts.approved).toBe(2);
    await page.setViewportSize({ width: 390, height: 844 });
    await fitsPhone(page);
    await page.getByRole("tab", { name: "Calendar" }).click();
    await expect(
      page.getByRole("button", { name: "Today", exact: true }),
    ).toBeVisible();
    await fitsPhone(page);
    await page.getByRole("tab", { name: "Activity" }).click();
    await expect(
      page.getByRole("list", { name: "Content activity" }),
    ).toBeVisible();
    await fitsPhone(page);
    await page.getByRole("tab", { name: "Queue", exact: true }).click();
    await button(topics, first.title).click();
    await expect(drawer).toBeVisible();
    await fitsPhone(page);
  });
});

test("31 · A project viewer can inspect topics but cannot change content automation", async ({
  page,
  context,
  browser,
}) => {
  await withSession(context, async ({ user }) => {
    const { workspace, api, settings, workspaceId, projectId, otherId } =
      project(user.id);
    const [first] = fixture("content-data", workspaceId, projectId);
    const viewer = await browser.newPage({ baseURL });
    try {
      await withSession(viewer.context(), async ({ user: guest }) => {
        const path = api + "/content";
        expect((await viewer.request.get(path)).status()).toBe(404);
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
        expect(
          (await viewer.request.get(path.replace(projectId, otherId))).status(),
        ).toBe(404);
        expect(
          (
            await viewer.request.post(path, {
              headers,
              data: { action: "park", id: first.id },
            })
          ).status(),
        ).toBe(403);
        await viewer.goto(settings.replace("&view=google", "&view=content"));
        await button(queue(viewer), first.title).click();
        await expect(viewer.getByRole("dialog")).toBeVisible();
        await expect(button(viewer, "Park topic")).toHaveCount(0);
        await expect(button(viewer, "Suggest topic")).toHaveCount(0);
      });
    } finally {
      await viewer.close();
    }
  });
});

test("31 · A scheduled topic uses one calendar slot and returns to the paused queue only after confirmation", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { workspaceId, projectId, api, settings } = project(user.id);
    const [first] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "scheduled",
    );
    const path = api + "/content";
    await page.goto(settings.replace("&view=google", "&view=content"));
    await expect(button(queue(page), first.title)).toHaveCount(0);
    await expect(button(page, first.title)).toBeVisible();
    const state = await (await page.request.get(path)).json();
    expect(state.nextId).toBe(first.id);
    expect(state.counts).toMatchObject({
      available: 1,
      approved: 2,
      total: 3,
      measured: 1,
      monthlySearches: 280,
    });
    await expect(
      page.getByText(/280 monthly searches across 1 measured topic/),
    ).toBeVisible();
    expect(state.schedule.usedThisWeek).toBe(1);
    await page.getByRole("tab", { name: "Calendar" }).click();
    const cell = page
      .getByRole("tabpanel", { name: "Calendar" })
      .getByRole("button", { name: new RegExp(first.title) });
    await expect(cell).toHaveCount(1);
    await cell.click();
    const details = page.getByRole("dialog", { name: first.title });
    await button(details, "Return to queue").click();
    const confirm = page.getByRole("dialog", { name: "Return to queue" });
    await button(confirm, "Cancel").click();
    await expect(details).toBeVisible();
    await button(details, "Return to queue").click();
    await button(confirm, "Return to queue").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(button(page, "Resume")).toBeVisible();
    await page.getByRole("tab", { name: "Queue", exact: true }).click();
    await expect(button(queue(page), first.title)).toBeVisible();
    expect(await (await page.request.get(path)).json()).toMatchObject({
      schedule: { paused: true, usedThisWeek: 0 },
    });
  });
});

test("31 · A duplicate suggestion keeps the drawer editable and the existing queue intact", async ({
  page,
  context,
}) => {
  test.setTimeout(60_000);
  await stop();
  const engine = spawn(
    "bun",
    [
      "--no-env-file",
      "-e",
      `
    import { environment } from "./tests/workflow-recovery/engine.ts";
    const engine = await environment("", "");
    console.log(engine.baseUrl);
    await Bun.stdin.text();
    await engine.close();
  `,
    ],
    {
      cwd: apiDirectory,
      env: { PATH: env.PATH },
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  const done = once(engine, "exit");
  try {
    const lines = createInterface({ input: engine.stdout });
    const { value: inngest } = await lines[Symbol.asyncIterator]().next();
    if (!inngest) throw new Error("Local Inngest failed to start");
    await expect
      .poll(
        async () => (await fetch(inngest + "/health").catch(() => null))?.ok,
      )
      .toBe(true);
    stop = await startApi("e2e-content-duplicate", undefined, { inngest });
    const endpoint = new URL(
      "/api/inngest",
      env.API_ORIGIN ?? "http://127.0.0.1:4000",
    );
    await expect
      .poll(
        async () =>
          (await fetch(endpoint, { method: "PUT" }).catch(() => null))?.ok,
      )
      .toBe(true);
    await withSession(context, async ({ user }) => {
      const { workspaceId, projectId, api, settings } = project(user.id);
      const [first, second] = fixture("content-data", workspaceId, projectId);
      await expect
        .poll(
          async () =>
            (await (await page.request.get(api + "/workflows")).json()).service,
          { timeout: 20_000 },
        )
        .toBe("ready");
      const path = api + "/content";
      const initial = await (await page.request.get(path)).json();
      await page.goto(settings.replace("&view=google", "&view=content"));
      await button(page, "Suggest topic").click();
      const drawer = page.getByRole("dialog");
      const topic = drawer.getByRole("textbox", { name: "Topic" });
      const submit = button(drawer, "Check topic");
      for (const row of [first, second]) {
        const keyword = initial.items.find(
          (i: { id: string }) => i.id === row.id,
        ).keyword;
        await topic.fill(keyword);
        const response = page.waitForResponse(
          (r) => r.url().endsWith(path) && r.request().method() === "POST",
        );
        await submit.click();
        const result = await response;
        expect(result.status()).toBe(409);
        expect(await result.json()).toMatchObject({ code: "TOPIC_DUPLICATE" });
        await expect(drawer.getByRole("alert")).toContainText("similar topic");
        await expect(topic).toBeEditable();
        await expect(submit).toBeEnabled();
      }
      await button(drawer, "Close").click();
      await expect(drawer).toHaveCount(0);
      await expect(button(queue(page), first.title)).toBeVisible();
      const owner = initial.items.find(
        (i: { id: string }) => i.id === second.id,
      );
      const replay = await page.request.post(path, {
        headers,
        data: { action: "suggest", id: owner.id, keyword: owner.keyword },
      });
      await expect(replay).toBeOK();
      expect((await replay.json()).items).toEqual(initial.items);
      const order = (ids: string[]) =>
        page.request.post(path, { headers, data: { action: "order", ids } });
      const partial = await order([second.id]);
      await expect(partial).toBeOK();
      const sorted = await partial.json();
      expect(sorted.nextId).toBe(second.id);
      expect(sorted.items.slice(0, 2)).toMatchObject([
        { id: second.id, position: 1 },
        { id: first.id, position: 2 },
      ]);
      expect((await order([first.id, first.id])).status()).toBe(400);
      const parked = initial.items.find(
        (i: { status: string }) => i.status === "parked",
      );
      expect((await order([parked.id])).status()).toBe(409);
      expect((await (await page.request.get(path)).json()).items).toEqual(
        sorted.items,
      );
    });
  } finally {
    engine.stdin.end();
    expect((await done)[0]).toBe(0);
  }
});

test("32–33 · Writing settings apply to future work, survive a reload and leave automatic scheduling off", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { settings, workspaceId, projectId, api } = project(user.id);
    fixture("content-data", workspaceId, projectId, "empty");
    await page.goto(settings.replace("&view=google", "&view=content"));
    const articles = page.getByRole("tab", { name: "Articles" });
    await articles.click();
    const drawer = page.getByRole("dialog");
    await button(page, "Writing settings").click();
    await expect(drawer).toHaveAttribute("data-side", "right");
    const mode = drawer.getByRole("combobox", { name: "Generation mode" });
    await mode.click();
    await page.getByRole("option", { name: "CLI or MCP" }).click();
    await drawer.getByRole("checkbox", { name: /illustrator/i }).click();
    await page.mouse.click(12, 96);
    await expect(drawer).toBeVisible();
    await button(drawer, "Save writing settings").click();
    await expect(drawer).toBeHidden();
    const response = await page.request.get(api + "/content/articles");
    expect(await response.json()).toMatchObject({
      settings: {
        mode: "agent",
        delegate: ["writer", "illustrator"],
        requireSources: true,
      },
      articles: [],
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await articles.click();
    await button(page, "Writing settings").click();
    await expect(mode).toContainText("CLI or MCP");
    await fitsPhone(page);
    await expect(
      drawer.getByRole("checkbox", { name: /illustrator/i }),
    ).toBeChecked();
    await button(drawer, "Close").click();
    await expect(
      page.getByText("Scheduling off", { exact: true }),
    ).toBeVisible();
    await fitsPhone(page);
  });
});

test("32–33 · Article review supports deep links, history and incomplete runs on desktop and mobile", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { settings, workspaceId, projectId } = project(user.id);
    const [ready, parked] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "articles",
      user.id,
    );
    const list = settings.replace(
      "&view=google",
      "&view=content&section=articles",
    );
    await page.goto(list);
    const article = page.getByRole("link", {
      name: new RegExp(ready.title, "i"),
    });
    const review = page.getByRole("tablist", { name: "Article details" });
    const tab = (name: string) => review.getByRole("tab", { name });
    await article.click();
    await expect(page).toHaveURL(
      (url) => url.searchParams.get("article") === ready.id,
    );
    await expect(
      page.getByRole("heading", { level: 1, name: ready.title }),
    ).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(tab("Draft")).toHaveAttribute("aria-selected", "true");
    await expect(
      page.getByRole("link", { name: /payment reference/i }),
    ).toHaveAttribute("href", "https://accounts.example.org/guide");
    const outline = page.getByRole("navigation", { name: "On this page" });
    await expect(outline.getByText("Links and citations")).toBeVisible();
    await page.goBack();
    await expect(article).toBeVisible();
    await page.goForward();
    await tab("Plan").click();
    await expect(outline.getByText("Page details")).toBeVisible();
    await expect(outline.getByText("Links and citations")).toHaveCount(0);
    await expect(page).toHaveURL(
      (url) => url.searchParams.get("tab") === "plan",
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(tab("Plan")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByText("Accounts payable teams")).toBeVisible();
    await fitsPhone(page);
    await tab("Evidence").click();
    await expect(
      page
        .getByRole("tabpanel", { name: "Evidence" })
        .getByText("Use the payment reference to find the invoice."),
    ).toBeVisible();
    await fitsPhone(page);
    await tab("Activity").click();
    await expect(tab("Activity")).toHaveAttribute("aria-selected", "true");
    await fitsPhone(page);
    await page.getByRole("link", { name: "Back to articles" }).click();
    await expect(article).toBeVisible();
    await page
      .getByRole("link", { name: new RegExp(parked.title, "i") })
      .click();
    await expect(page).toHaveURL(
      (url) => url.searchParams.get("article") === parked.id,
    );
    await expect(tab("Activity")).toHaveAttribute("aria-selected", "true");
    await expect(tab("Draft")).toBeDisabled();
    await expect(page.getByText(parked.reason)).toBeVisible();
    await fitsPhone(page);
  });
});

test("34 · Approvals are revision-specific, stale edits are refused and restoring a previous draft requires verification", async ({
  page,
  context,
}) => {
  test.setTimeout(60_000);
  await withSession(context, async ({ user }) => {
    const { settings, workspaceId, projectId, api } = project(user.id);
    const [ready] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "editorial",
      user.id,
    );
    const list = settings.replace(
      "&view=google",
      "&view=content&section=articles",
    );
    const path = api + "/content/articles/" + ready.id;
    const detail = async () => (await page.request.get(path)).json();
    await page.goto(list);
    await page.getByRole("link", { name: "Review draft", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Editorial score" }),
    ).toBeVisible();
    await expect(button(page, "Score 100/100")).toBeVisible();
    const preview = page.getByRole("region", { name: "Search preview" });
    await preview.getByText("Structured data", { exact: true }).click();
    const schema = JSON.parse(await preview.locator("pre").innerText());
    const article = schema["@graph"]?.[0] ?? schema;
    expect(article.author["@type"]).toBe("Organization");
    expect(article.headline).toBe(ready.title);
    expect(article.description.length).toBeLessThanOrEqual(155);
    expect(article.dateModified).toBe(article.datePublished);
    await preview.getByText("Structured data", { exact: true }).click();
    await expect(page.getByRole("list", { name: "Claims" })).toContainText(
      "Supported",
    );
    const older = await context.newPage();
    try {
      await older.goto(page.url());
      await button(older, "Edit draft").click();
      await older.getByLabel("Article title").fill("Earlier title");
      await button(page, "Approve draft").click();
      await button(page.getByRole("dialog"), "Approve draft").click();
      await expect(page.getByText("Approved", { exact: true })).toBeVisible();
      await button(older, "Save revision").click();
      await expect(
        older.getByRole("alert").filter({ hasText: "This draft changed" }),
      ).toContainText("This draft changed");
      await expect(older.getByLabel("Article title")).toHaveValue(
        "Earlier title",
      );
      expect((await detail()).review).toBe("approved");
      await button(older, "Cancel").click();
      await button(older, "Discard changes").click();
    } finally {
      await older.close();
    }
    await button(page, "Edit draft").click();
    await page
      .getByLabel("Article title")
      .fill("Invoice reconciliation for suppliers");
    await page
      .getByLabel("Search description")
      .fill("Find the matching payment before you approve an invoice.");
    await page.getByLabel("Table row 2, column 2").fill("Confirmed");
    await page
      .getByLabel("Article block 2")
      .fill(
        "Review the [payment reference](https://accounts.example.org/guide) before recording each invoice.",
      );
    await page.getByRole("tab", { name: "Preview" }).click();
    await expect(
      page
        .getByRole("tabpanel", { name: "Preview" })
        .getByRole("cell", { name: "Confirmed" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /payment reference/i }),
    ).toHaveAttribute("href", "https://accounts.example.org/guide");
    await button(page, "Save revision").click();
    await expect(
      page.getByRole("heading", {
        name: "Invoice reconciliation for suppliers",
        level: 1,
      }),
    ).toBeVisible();
    await expect(
      page.getByText("Needs verification", { exact: true }),
    ).toBeVisible();
    await expect(button(page, "Approve draft")).toHaveCount(0);
    const changed = await detail();
    expect(changed.revision).toBe(3);
    expect(changed.draft.markdown).toContain("Confirmed");
    expect(changed.draft.citations[0].factIds).toEqual(["f1"]);
    expect(changed.editorial.decisions).toMatchObject([
      { revision: 2, action: "approve" },
    ]);
    await page.getByRole("tab", { name: "Activity" }).click();
    await page.getByText("Revision 2 · Edited", { exact: true }).click();
    await expect(page.getByText("Changes from revision 2 to 3")).toBeVisible();
    await button(page, "Restore revision 2").click();
    await button(page.getByRole("dialog"), "Restore revision").click();
    await expect(
      page.getByRole("heading", { level: 1, name: ready.title }),
    ).toBeVisible();
    await expect(button(page, "Verify draft")).toBeVisible();
    const restored = await detail();
    expect(restored.revision).toBe(4);
    expect(restored.draft.markdown).toBe(
      changed.editorial.revisions[1].markdown,
    );
    expect(restored.review).toBe("blocked");
    await page.reload();
    await expect(page.getByText("Revision 4 · Restored")).toBeVisible();
  });
});

test("34 · Phone review shows the blocking passage, matching evidence, filtered claims and discard confirmation", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { settings, workspaceId, projectId } = project(user.id);
    const [, blocked] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "editorial",
      user.id,
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(
      settings.replace(
        "&view=google",
        "&view=content&section=articles&article=" + blocked.id + "&tab=review",
      ),
    );
    const findings = page.getByRole("list", { name: "Editorial findings" });
    await expect(findings).toContainText("Blocking");
    await expect(findings).toContainText(
      "The source does not support this claim.",
    );
    await expect(button(page, "Approve draft")).toHaveCount(0);
    await findings.getByText(/Supporting facts/).click();
    await expect(findings).toContainText(
      "Use the payment reference to find the invoice.",
    );
    await expect(findings.getByRole("link")).toHaveAttribute(
      "href",
      "https://accounts.example.org/guide",
    );
    await page
      .getByRole("searchbox", { name: "Search claims" })
      .fill("not in this draft");
    await expect(page.getByText("No matching claims.")).toBeVisible();
    await page.getByRole("searchbox", { name: "Search claims" }).clear();
    await page.getByRole("combobox", { name: "Filter verdicts" }).click();
    await page.getByRole("option", { name: /Contradicted/ }).click();
    await expect(page.getByRole("list", { name: "Claims" })).toContainText(
      "The reference is unrelated.",
    );
    await fitsPhone(page);
    await button(page, "Edit draft").click();
    await fitsPhone(page);
    await page.getByRole("tab", { name: "Markdown" }).click();
    await fitsPhone(page);
    await button(page, "Cancel").click();
    await button(page, "Discard draft").click();
    await button(page.getByRole("dialog"), "Cancel").click();
    await button(page, "Discard draft").click();
    await button(page.getByRole("dialog"), "Discard draft").click();
    await expect(page.getByText("Discarded", { exact: true })).toBeVisible();
    await expect(button(page, "Edit draft")).toHaveCount(0);
    await fitsPhone(page);
  });
});

test("34 · Review preferences preserve waiting articles and require two enabled formats", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { settings, workspaceId, projectId, api } = project(user.id);
    fixture("content-data", workspaceId, projectId, "editorial", user.id);
    await page.goto(
      settings.replace("&view=google", "&view=content&section=articles"),
    );
    await button(page, "Editorial preferences").click();
    const drawer = page.getByRole("dialog");
    const types = drawer
      .getByRole("group", { name: /Article types/i })
      .getByRole("checkbox");
    await expect(types).toHaveCount(5);
    for (const item of (await types.all()).slice(1)) await item.uncheck();
    const save = button(drawer, "Save editorial preferences");
    await save.click();
    await expect(drawer.getByRole("alert")).toContainText("at least two");
    await types.nth(1).check();
    await drawer.getByRole("checkbox", { name: "Comparison table" }).uncheck();
    await drawer
      .getByRole("checkbox", { name: "Review articles before publication" })
      .uncheck();
    await drawer
      .getByLabel("Editorial guidelines")
      .fill("Write in short paragraphs.");
    const name = drawer.getByLabel("Author name");
    const url = drawer.getByLabel("Author page (optional)");
    await url.fill("https://example.org/about");
    await save.click();
    await expect(drawer.getByRole("alert")).toContainText("author name");
    await name.fill("  Jordan Lee  ");
    await save.click();
    await expect(drawer).toHaveCount(0);
    await page.reload();
    await expect(
      page.getByRole("link", { name: "Review draft", exact: true }),
    ).toBeVisible();
    const snapshot = await (await page.request.get(api + "/setup")).json();
    expect(snapshot.preferences).toMatchObject({
      review: false,
      author: { name: "Jordan Lee", url: "https://example.org/about" },
      houseRules: "Write in short paragraphs.",
    });
    expect(snapshot.preferences.disabledBlocks).toContain("comparison_table");
    expect(snapshot.preferences.disabledTypes).toHaveLength(3);
    await button(page, "Editorial preferences").click();
    await expect(name).toHaveValue("Jordan Lee");
    await name.clear();
    await url.clear();
    await save.click();
    await expect(drawer).toHaveCount(0);
    const updated = await (await page.request.get(api + "/setup")).json();
    expect(updated.preferences.author ?? null).toBeNull();
    expect(updated.preferences.houseRules).toBe("Write in short paragraphs.");
  });
});

test("35 · Only an approved article can request a website preview and a missing connection preserves the approval", async ({
  page,
  context,
}) => {
  await withSession(context, async ({ user }) => {
    const { settings, workspaceId, projectId, api } = project(user.id);
    const [draft] = fixture(
      "content-data",
      workspaceId,
      projectId,
      "editorial",
      user.id,
    );
    const path = settings.replace(
      "&view=google",
      "&view=content&section=articles&article=" + draft.id + "&tab=preview",
    );
    await page.goto(path);
    const preview = page.getByRole("tab", { name: "Preview", exact: true });
    await expect(
      page.getByRole("heading", { name: draft.title, level: 1 }),
    ).toBeVisible();
    await expect(preview).toHaveCount(0);
    await expect(button(page, "Build preview")).toHaveCount(0);
    const dialog = page.getByRole("dialog");
    await button(page, "Approve draft").click();
    await button(dialog, "Approve draft").click();
    await expect(preview).toHaveAttribute("aria-selected", "true");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(preview).toHaveAttribute("aria-selected", "true");
    await expect(
      page.getByRole("heading", {
        name: "Preview this article on your website",
      }),
    ).toBeVisible();
    await fitsPhone(page);
    await button(page, "Build preview").click();
    await expect(dialog).toContainText("provider credits");
    await button(dialog, "Build preview").click();
    await expect(dialog.getByRole("alert")).toContainText(/repository|worker/i);
    await button(dialog, "Cancel").click();
    const after = await (
      await page.request.get(api + "/content/articles/" + draft.id)
    ).json();
    expect(after.review).toBe("approved");
    expect(after.implementation ?? null).toBeNull();
    await page.getByRole("tab", { name: "Review", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Editorial score" }),
    ).toBeVisible();
    await fitsPhone(page);
  });
});
