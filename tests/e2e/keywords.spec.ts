import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { env } from "node:process";
import { URL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { baseURL, startApi, withSession } from "./api.js";
import { fitsPhone } from "./traffic-fixtures.js";

const headers = { Origin: baseURL };

function completedResearch(
  workspaceId: string,
  projectId: string,
  actorId: string,
) {
  const url = env.DATABASE_URL_UNPOOLED;
  if (!url || !["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Keyword fixtures require local PostgreSQL");
  const domain = "dawn.invalid";
  const seed = "photo editor";
  const rival = "helio alternatives";
  function step(
    operation: string,
    keywords: string[],
    costMicros: number,
    data: object,
  ) {
    return {
      operation,
      keywords,
      estimate: costMicros,
      receipts: [
        {
          id: randomUUID(),
          code: 20000,
          costMicros,
          status: "complete",
          ...data,
        },
      ],
    };
  }
  const ranking = (position: number) =>
    step("rank", [seed], 600, {
      results: [
        {
          domain: "helio.invalid",
          title: "Helio Studio",
          url: "https://helio.invalid/studio",
          position: 2,
        },
        {
          domain,
          title: "Dawn Studio",
          url: "https://dawn.invalid/",
          position,
        },
      ],
    });
  const current = ranking(4);
  const steps = [
    step("overview", [seed, rival], 12240, {
      metrics: [
        {
          keyword: seed,
          volume: 1300,
          difficulty: 42,
          intent: "informational",
        },
        { keyword: rival, volume: 110, difficulty: 27, intent: "commercial" },
      ],
    }),
    step("ideas", [seed], 12120, {
      metrics: [
        {
          keyword: "buy editing software",
          volume: 80,
          difficulty: 15,
          intent: "transactional",
        },
      ],
    }),
    step("related", [seed], 12120, {
      metrics: [
        {
          keyword: "photo editing guide",
          volume: 0,
          difficulty: null,
          intent: null,
        },
      ],
    }),
    step("domain", [domain], 24036, {
      strength: { rating: 28, backlinks: 300, referringDomains: 15 },
    }),
    current,
  ];
  const connectionId = randomUUID();
  function run(createdAt: Date, entries: typeof steps) {
    return {
      id: randomUUID(),
      workspaceId,
      projectId,
      actorId,
      connectionId,
      domain,
      version: 1,
      country: "US",
      status: "complete",
      createdAt,
      settings: "dataforseo:google:en:suggestions20:related10:desktop10:v1",
      period: createdAt.toISOString().slice(0, 7),
      steps: entries,
      reservedMicros: 0,
      reservedUnits: 0,
      spentUnits: entries.length,
      spentMicros: entries.reduce((sum, task) => sum + task.estimate, 0),
    };
  }
  const latest = run(new Date(), steps);
  const previous = run(new Date(Date.now() - 2 * 86_400_000), [ranking(8)]);
  execFileSync(
    "bun",
    [
      "--no-env-file",
      "-e",
      `
    import { openDatabase } from "./src";
    import { keywordRuns } from "./src/keyword-schema";
    const db = openDatabase({ DATABASE_URL:process.env.DATABASE_URL_UNPOOLED, DATABASE_POOL_MAX:1 });
    try {
      const rows = await Bun.stdin.json();
      for (const row of rows) row.createdAt = new Date(row.createdAt);
      await db.db.insert(keywordRuns).values(rows);
    } finally { await db.close(); }
  `,
    ],
    {
      cwd: new URL("../../packages/db/", import.meta.url),
      env: { PATH: env.PATH, DATABASE_URL_UNPOOLED: url },
      input: JSON.stringify([previous, latest]),
    },
  );
  return { id: latest.id, taskId: current.receipts[0]!.id };
}

async function verifyResults(page: Page, taskId: string) {
  const table = page.getByRole("table", { name: "Keywords" });
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await expect(table.getByRole("rowheader")).toHaveCount(4);
  await expect(
    table.getByRole("row").filter({ hasText: "photo editor" }),
  ).toContainText("1,300");
  const unknown = table
    .getByRole("row")
    .filter({ hasText: "photo editing guide" });
  await expect(unknown.getByRole("cell").first()).toHaveText("0");
  await expect(unknown.getByRole("cell").nth(1)).toHaveText("—");
  await click("Use cached results");
  await expect(
    page.getByText(/Reused .*cached results.*\$0\.00/),
  ).toBeVisible();
  await click("Receipts");
  const receipts = page.getByRole("dialog", { name: "DataForSEO receipts" });
  await expect(receipts).toContainText(taskId);
  await expect(receipts).toContainText("$0.0006");
  await page.keyboard.press("Escape");
  await click("Buying intent");
  await expect(table.getByRole("rowheader")).toHaveText([
    /buy editing software/,
    /helio alternatives/,
  ]);
  await click("Rank checks");
  await expect(table.getByRole("rowheader")).toHaveText([/photo editor/]);
  await click("Google results for photo editor");
  const dialog = page.getByRole("dialog", { name: "Google results" });
  await expect(
    dialog.getByRole("heading", { name: /Rank history.*dawn.invalid/ }),
  ).toBeVisible();
  await expect(dialog.locator("ul li")).toHaveText([/#4/, /#8/]);
  await expect(
    dialog.getByRole("heading", { name: "Competitor positions" }),
  ).toBeVisible();
  await expect(dialog.getByRole("term")).toHaveText("helio.invalid");
  await expect(dialog.getByRole("definition")).toHaveText("#2");
  await expect(
    dialog.getByRole("link", { name: "Helio Studio" }),
  ).toHaveAttribute("href", "https://helio.invalid/studio");
  await page.setViewportSize({ width: 390, height: 844 });
  await fitsPhone(page);
  await page.keyboard.press("Escape");
  await click("All keywords");
  await expect(table.getByRole("rowheader")).toHaveCount(4);
  await fitsPhone(page);
}

test("29 · Keyword research isolates projects and countries and requires a verified provider to spend", async ({
  browser,
  context,
  page,
  request,
}) => {
  test.setTimeout(60_000);
  const stop = await startApi("e2e-keywords");
  const outsider = await browser.newContext({ baseURL });
  try {
    await withSession(context, async ({ user }) => {
      async function create(path: string, data: object) {
        const response = await page.request.post(path, { headers, data });
        await expect(response).toBeOK();
        return response.json();
      }
      const spaces = "/api/v1/workspaces";
      const workspace = await create(spaces, { name: "Studio" });
      const projects = spaces + "/" + workspace.id + "/projects";
      const project = await create(projects, { name: "Dawn" });
      const api = projects + "/" + project.id;
      const endpoint = api + "/keywords";
      await create(api + "/domains", { url: "https://dawn.invalid/" });
      await expect(
        await page.request.patch(api + "/site-profile", {
          headers,
          data: {
            company: "Dawn",
            market: "India",
            language: "en",
            timeZone: "Asia/Kolkata",
            description: "Photo editors",
            exclusions: [],
            products: ["Dawn Photo Editor"],
            subdomains: [],
            reviewed: true,
          },
        }),
      ).toBeOK();
      await create(api + "/competitors", {
        name: "Helio",
        domains: ["helio.invalid"],
        aliases: [],
        exclusions: [],
        confirmed: true,
        evidence: "",
      });
      expect((await request.get(endpoint)).status()).toBe(401);
      expect((await page.request.get(endpoint + "?country=USA")).status()).toBe(
        400,
      );
      await withSession(outsider, async () => {
        const denied = await outsider.request.get(endpoint);
        expect(denied.status()).toBe(404);
        expect(await denied.text()).not.toContain("photo editor");
      });

      const report = async (country: string) => {
        const response = await page.request.get(
          endpoint + "?country=" + country,
        );
        await expect(response).toBeOK();
        return response.json();
      };
      const initial = await report("US");
      expect(initial).toMatchObject({
        country: "US",
        domain: "dawn.invalid",
        blocked: "connection",
        run: null,
        seeds: [
          { keyword: "photo editor", source: "Business profile", track: false },
          { keyword: "helio alternatives", source: "Competitor", track: false },
        ],
        keywords: [],
        cached: 0,
      });
      expect(initial.estimateMicros).toBeGreaterThan(0);
      const blocked = await page.request.post(endpoint, {
        headers,
        data: { country: "US", quote: initial.quote },
      });
      expect(blocked.status()).toBe(409);
      expect(await blocked.json()).toEqual({ code: "CONNECTION_UNAVAILABLE" });
      expect((await report("US")).run).toBeNull();

      await page.goto(
        "/content?workspace=" + workspace.id + "&project=" + project.id,
      );
      await page.getByRole("link", { name: "Keywords", exact: true }).click();
      await expect(
        page.getByRole("heading", { name: "Keyword research" }),
      ).toBeVisible();
      await expect(
        page.getByText("photo editor", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText("helio alternatives", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", {
          name: /Review research|Use cached results/,
        }),
      ).toHaveCount(0);
      const country = page.getByRole("combobox", { name: "Country" });
      await expect(country).toContainText("India");
      await country.click();
      await page
        .getByRole("option", { name: "United States", exact: true })
        .click();
      await expect(page).toHaveURL(/country=US/);
      await expect(country).toContainText("United States");
      await country.click();
      await page.getByRole("option", { name: "India", exact: true }).click();
      await expect(page).toHaveURL(/country=IN/);
      await page.reload();
      await expect(country).toContainText("India");
      const india = await report("IN");
      expect(india.country).toBe("IN");
      expect(india.quote).not.toBe(initial.quote);
      const { id, taskId } = completedResearch(
        workspace.id,
        project.id,
        user.id,
      );
      const dashboard = (projectId: string) =>
        "/content?workspace=" +
        workspace.id +
        "&project=" +
        projectId +
        "&view=keywords";
      await page.goto(dashboard(project.id));
      await verifyResults(page, taskId);
      expect(await report("US")).toMatchObject({
        run: { id },
        tasks: 0,
        estimateMicros: 0,
      });
      await country.click();
      await page.getByRole("option", { name: "India", exact: true }).click();
      await expect(country).toContainText("India");
      await expect(page.getByRole("table", { name: "Keywords" })).toHaveCount(
        0,
      );
      await expect(page.getByRole("button", { name: "Receipts" })).toHaveCount(
        0,
      );
      const second = await create(projects, { name: "Evening" });
      await page.goto(dashboard(second.id));
      await expect(country).toContainText("United States");
      await expect(page.getByRole("table", { name: "Keywords" })).toHaveCount(
        0,
      );
      await expect(page.getByText("photo editor", { exact: true })).toHaveCount(
        0,
      );
      await expect(
        page.getByRole("button", { name: "Use cached results" }),
      ).toHaveCount(0);
      await page.goto(dashboard(project.id) + "&country=IN");
      await fitsPhone(page);
      await page.getByRole("link", { name: "Manage connections" }).click();
      await expect(page).toHaveURL(/view=providers&section=connections/);
    });
  } finally {
    await outsider.close();
    await stop();
  }
});
