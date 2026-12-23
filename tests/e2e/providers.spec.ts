import { randomBytes, randomUUID } from "node:crypto";
import { URL } from "node:url";
import {
  expect,
  test as base,
  type Locator,
  type Page,
} from "@playwright/test";
import { baseURL, startApi, withSession } from "./api.js";

const headers = { Origin: baseURL };
const button = (root: Page | Locator, name: string) =>
  root.getByRole("button", { name, exact: true });
const checkbox = (page: Page, name: string) =>
  page.getByRole("checkbox", { name, exact: true });

async function read(page: Page, path: string) {
  const response = await page.request.get(path);
  await expect(response).toBeOK();
  return response.json();
}

async function post(page: Page, path: string, data: object) {
  const response = await page.request.post(path, { headers, data });
  await expect(response).toBeOK();
  return response.json();
}

async function projectFor(page: Page) {
  const space = await post(page, "/api/v1/workspaces", { name: "Studio" });
  const workspace = "/api/v1/workspaces/" + space.id;
  const project = await post(page, workspace + "/projects", { name: "Dawn" });
  const api = workspace + "/projects/" + project.id;
  const dashboard = `/dashboard?workspace=${space.id}&project=${project.id}`;
  return { workspace, api, dashboard, projectId: project.id as string };
}

async function approvedSet(page: Page, api: string) {
  const targetUrl = "https://dawn.invalid/";
  await post(page, api + "/domains", { url: targetUrl });
  await expect(
    await page.request.patch(api + "/site-profile", {
      headers,
      data: {
        company: "Dawn",
        market: "India",
        language: "en",
        timeZone: "Asia/Kolkata",
        description: "",
        exclusions: [],
        products: ["Reports", "Insights"],
        subdomains: [],
        reviewed: true,
      },
    }),
  ).toBeOK();
  const products = await read(page, api + "/products");
  const buyer = await post(page, api + "/buyers", {
    name: "Teams",
    evidence: "",
  });
  const topic = await post(page, api + "/topics", {
    name: "Analytics",
    evidence: "",
  });
  await post(page, api + "/competitors", {
    name: "Helio",
    domains: ["helio.invalid"],
    aliases: [],
    exclusions: [],
    confirmed: true,
    evidence: "",
  });
  const items = [];
  for (const product of products) {
    const { id, revision } = await post(page, api + "/prompts", {
      text: "Does " + product.name + " support daily exports?",
      productId: product.id,
      buyerId: buyer.id,
      topicId: topic.id,
      targetUrl,
      market: "India",
      language: "en",
      journey: "decision",
      intent: "Compare",
      constraints: "",
      source: "manual",
      track: "monitoring",
      evidence: "",
    });
    items.push({ id, revision });
  }
  await post(page, api + "/prompts/review", { items, status: "approved" });
  const set = await post(page, api + "/prompt-sets", {});
  expect(set.count).toBe(2);
  return set.id as string;
}

function plan(setId: string) {
  return {
    setId,
    targetIds: ["nano", "mini"],
    markets: ["India", "Canada"],
    language: "en",
    repeats: 3,
    inputTokens: 2048,
    outputTokens: 512,
    retries: 1,
    judgment: true,
    rendering: true,
    funding: "trial",
  };
}

const test = base.extend<{
  project: Awaited<ReturnType<typeof projectFor>> & { logs: string[] };
}>({
  project: async ({ page }, use) => {
    const logs: string[] = [];
    const stop = await startApi("e2e-providers", (output) => logs.push(output));
    try {
      await withSession(page.context(), async () =>
        use({ ...(await projectFor(page)), logs }),
      );
    } finally {
      await stop();
    }
  },
});

base(
  "a manual run requires approval for the exact eligible subset",
  async ({ page }) => {
    base.setTimeout(60_000);
    const stop = await startApi("e2e-partial", undefined, true);
    try {
      await withSession(page.context(), async () => {
        const { api, dashboard } = await projectFor(page);
        await approvedSet(page, api);
        await expect(
          await page.request.patch(api + "/targets/mini", {
            headers,
            data: { market: "Canada", enabled: false },
          }),
        ).toBeOK();
        await page.goto(dashboard + "&view=providers");
        for (const name of ["GPT-5.4 nano", "GPT-5.4 mini", "India", "Canada"])
          await checkbox(page, name).check();
        await page.getByRole("spinbutton", { name: "Repeats" }).fill("3");
        const preview = page.waitForResponse(baseURL + api + "/quotes");
        await button(page, "Preview quote").click();
        const quote = await (await preview).json();
        expect(quote).toMatchObject({ planned: 24, eligible: 18 });
        const dialog = page.getByRole("dialog", { name: "Review quote" });
        await expect(dialog).toContainText("Approve 18 paid requests");
        await expect(dialog).toContainText("for 18 of 24 requests");
        await expect(button(dialog, "Schedule")).toHaveCount(0);
        const run = button(dialog, "Run paid check");
        await expect(run).toBeDisabled();
        const input = {
          quoteId: quote.id,
          setVersion: quote.setVersion,
          requestKey: randomUUID(),
        };
        const checks = api + "/checks";
        for (const data of [input, { ...input, approvedEligible: 24 }]) {
          const denied = await page.request.post(checks, { headers, data });
          expect(denied.status()).toBe(409);
        }
        expect((await read(page, api + "/providers")).holds).toEqual([]);
        await checkbox(page, "Approve paid request").check();
        const sent = page.waitForResponse(
          (r) =>
            r.url() === baseURL + checks && r.request().method() === "POST",
        );
        await run.click();
        const response = await sent;
        expect(response.status()).toBe(202);
        const approved = response.request().postDataJSON();
        expect(approved.approvedEligible).toBe(18);
        const { id } = await response.json();
        await page.waitForURL((url) => url.searchParams.get("check") === id);
        expect((await post(page, checks, approved)).id).toBe(id);
        const denied = await page.request.post(checks, {
          headers,
          data: { ...approved, approvedEligible: 24 },
        });
        expect(denied.status()).toBe(409);
        const check = checks + "/" + id;
        const rows = await read(page, check + "/comparison");
        expect(rows).toHaveLength(18);
        const counts: Record<string, number> = {};
        for (const row of rows) {
          expect(row).toMatchObject({ status: "queued", receiptId: null });
          const pair = row.route.id + "-" + row.market;
          counts[pair] = (counts[pair] ?? 0) + 1;
        }
        expect(counts).toEqual({
          "nano-India": 6,
          "nano-Canada": 6,
          "mini-India": 6,
        });
        expect((await read(page, api + "/providers")).holds).toMatchObject([
          { units: 18, amountMicros: quote.cost.total },
        ]);
        expect((await post(page, check + "/cancel", {})).canceled).toBe(18);
        expect((await read(page, api + "/providers")).holds).toMatchObject([
          { status: "released", quoteId: quote.id },
        ]);
        expect(await read(page, api + "/budgets")).toContainEqual(
          expect.objectContaining({
            funding: "trial",
            heldUnits: 0,
            heldMicros: 0,
            spentUnits: 0,
            spentMicros: 0,
          }),
        );
      });
    } finally {
      await stop();
    }
  },
);

test("a disabled target-market pair removes six observations without substituting another route", async ({
  page,
  project: { api, dashboard },
}) => {
  test.setTimeout(60_000);
  await approvedSet(page, api);
  const suppliers: string[] = [];
  page.on("request", (request) => {
    const { hostname } = new URL(request.url());
    if (
      [
        "api.openai.com",
        "api.anthropic.com",
        "api.perplexity.ai",
        "generativelanguage.googleapis.com",
        "openrouter.ai",
        "api.dataforseo.com",
      ].includes(hostname)
    )
      suppliers.push(hostname);
  });
  await page.goto(dashboard);
  await page.getByRole("link", { name: "AI providers" }).click();
  await expect(
    page.getByRole("heading", { name: "AI providers" }),
  ).toBeVisible();
  await page.getByText(/^Unavailable assistants \(/).click();
  for (const name of [
    "OpenRouter",
    "ChatGPT",
    "Claude Haiku 4.5",
    "Gemini 3.1 Flash-Lite",
    "Perplexity Sonar",
  ])
    await expect(checkbox(page, name)).toBeDisabled();
  for (const name of ["GPT-5.4 nano", "GPT-5.4 mini", "India", "Canada"])
    await checkbox(page, name).check();
  await page.getByRole("spinbutton", { name: "Repeats" }).fill("3");
  const dialog = page.getByRole("dialog", { name: "Review quote" });
  async function preview() {
    const result = page.waitForResponse(baseURL + api + "/quotes");
    await button(page, "Preview quote").click();
    const response = await result;
    expect(response.ok()).toBe(true);
    await expect(dialog).toContainText("24 planned");
    return response.json();
  }
  const full = await preview();
  expect(full).toMatchObject({
    planned: 24,
    eligible: 24,
    currency: "USD",
    plan: { funding: "trial", repeats: 3 },
    products: expect.arrayContaining(["Reports", "Insights"]),
  });
  for (const label of [
    "24 eligible",
    "Trial credits",
    "Reports",
    "Insights",
    "Maximum spend",
    "USD",
  ])
    await expect(dialog).toContainText(label);
  await button(dialog, "Close").click();
  await button(page, "Targets").click();
  const canada = checkbox(page, "GPT-5.4 mini in Canada");
  await expect(canada).toBeChecked();
  const saved = page.waitForResponse(baseURL + api + "/targets/mini");
  await canada.click();
  expect((await saved).ok()).toBe(true);
  await expect(canada).not.toBeChecked();
  const stale = await page.request.post(
    api + "/quotes/" + full.id + "/reserve",
    {
      headers,
      data: { requestKey: randomUUID(), eligible: 24 },
    },
  );
  expect(stale.status()).toBe(409);
  expect(await stale.json()).toMatchObject({ code: "QUOTE_CHANGED" });
  await button(page, "Plan").click();
  const reduced = await preview();
  expect(reduced.plan).toEqual(full.plan);
  expect(reduced.eligible).toBe(18);
  expect(reduced.coverage).toHaveLength(4);
  for (const targetId of ["nano", "mini"]) {
    for (const market of ["India", "Canada"]) {
      const excluded = targetId === "mini" && market === "Canada";
      expect(reduced.coverage).toContainEqual(
        expect.objectContaining({
          targetId,
          market,
          count: 6,
          reason: excluded ? expect.any(String) : null,
          ...(excluded && { cost: expect.objectContaining({ total: 0 }) }),
        }),
      );
    }
  }
  expect(reduced.cost.total).toBeLessThan(full.cost.total);
  expect(reduced.cost.total).toBeGreaterThan(0);
  expect((await read(page, api + "/providers")).holds).toEqual([]);
  expect(suppliers).toEqual([]);
  await expect(dialog).toContainText("18 eligible");
  await expect(dialog).toContainText("6 excluded");
  const wrong = await page.request.post(
    api + "/quotes/" + reduced.id + "/reserve",
    {
      headers,
      data: { requestKey: randomUUID(), eligible: 24 },
    },
  );
  expect(wrong.status()).toBe(409);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390);
  await expect
    .poll(() =>
      dialog.evaluate((element) => element.scrollWidth - element.clientWidth),
    )
    .toBeLessThanOrEqual(1);
  await button(dialog, "Reserve 18 observations").click();
  await expect(dialog).toBeHidden();
  const state = await read(page, api + "/providers");
  expect(state.holds).toMatchObject([
    {
      status: "reserved",
      quoteId: reduced.id,
      funding: "trial",
      units: 18,
      amountMicros: reduced.cost.total,
    },
  ]);
  await page.reload();
  await button(page, "Budgets").click();
  await button(page, "View quote").click();
  const previous = page.getByRole("dialog", { name: "Reserved quote" });
  await expect(previous).toContainText("18 eligible");
  await expect(previous).toContainText("6 excluded");
  await expect(button(previous, "Reserve 18 observations")).toHaveCount(0);
  await button(previous, "Close").click();
  const released = page.waitForResponse(
    baseURL + api + "/holds/" + state.holds[0].id + "/release",
  );
  await button(page, "Release").click();
  expect((await released).ok()).toBe(true);
  await expect(button(page, "Release")).toHaveCount(0);
  await button(page, "Edit trial budget").click();
  const limits = page.getByRole("dialog");
  await limits.getByLabel("Monthly amount (USD)").fill("0.25");
  await limits.getByLabel("Monthly observations").fill("40");
  await button(limits, "Save limits").click();
  await expect(limits).toBeHidden();
  expect(await read(page, api + "/budgets")).toContainEqual(
    expect.objectContaining({
      funding: "trial",
      limitMicros: 250000,
      limitUnits: 40,
      heldMicros: 0,
      heldUnits: 0,
    }),
  );
  await button(page, "Plan").click();
  for (const name of ["GPT-5.4 nano", "GPT-5.4 mini", "India", "Canada"])
    await checkbox(page, name).check();
  await page.getByRole("spinbutton", { name: "Repeats" }).fill("8");
  await button(page, "Preview quote").click();
  await expect(dialog).toContainText("48 eligible");
  await expect(dialog.getByRole("alert")).toContainText("40 observations");
  await expect(button(dialog, "Reserve 48 observations")).toBeDisabled();
});

test("two concurrent approvals consume the last budget once and replay without charging again", async ({
  page,
  project: { api },
}) => {
  const input = plan(await approvedSet(page, api));
  const price = await post(page, api + "/quotes", input);
  const cost = price.cost;
  expect(cost.search).toBe(0);
  expect(cost.judgment).toBeGreaterThan(0);
  expect(cost.rendering).toBeGreaterThan(0);
  expect(cost.total).toBe(2 * cost.retries);
  expect(cost.total).toBe(
    cost.input +
      cost.output +
      cost.search +
      cost.observation +
      cost.judgment +
      cost.rendering +
      cost.retries,
  );
  const budget = { funding: "trial", limitMicros: cost.total, limitUnits: 100 };
  await expect(
    await page.request.patch(api + "/budgets", { headers, data: budget }),
  ).toBeOK();
  const quotes = await Promise.all([
    post(page, api + "/quotes", input),
    post(page, api + "/quotes", input),
  ]);
  const keys = [randomUUID(), randomUUID()];
  function reserve(index: number, requestKey: string) {
    return page.request.post(api + "/quotes/" + quotes[index].id + "/reserve", {
      headers,
      data: { requestKey, eligible: 24 },
    });
  }
  const results = await Promise.all(keys.map((key, i) => reserve(i, key)));
  expect(results.filter((r) => r.ok())).toHaveLength(1);
  const i = results.findIndex((r) => r.ok());
  const winner = await results[i]!.json();
  expect(winner).toMatchObject({
    requestKey: keys[i],
    status: "reserved",
    amountMicros: cost.total,
    units: 24,
  });
  const loss = results[1 - i]!;
  expect(loss.status()).toBe(409);
  expect(await loss.json()).toMatchObject({ code: "BUDGET_EXCEEDED" });
  const replay = await reserve(i, keys[i]!);
  await expect(replay).toBeOK();
  expect(await replay.json()).toEqual(winner);
  const conflict = await reserve(1 - i, keys[i]!);
  expect(conflict.status()).toBe(409);
  expect(await conflict.json()).toMatchObject({ code: "REQUEST_CONFLICT" });
  const remaining = await read(page, api + "/providers");
  expect(remaining.holds).toHaveLength(1);
  expect(remaining.budgets).toContainEqual(
    expect.objectContaining({
      ...budget,
      availableMicros: 0,
      heldMicros: cost.total,
      spentMicros: 0,
      heldUnits: 24,
    }),
  );
  await post(page, api + "/holds/" + winner.id + "/release", {});
  expect(await read(page, api + "/budgets")).toContainEqual(
    expect.objectContaining({
      ...budget,
      availableMicros: cost.total,
      heldMicros: 0,
      spentMicros: 0,
      heldUnits: 0,
    }),
  );
});

test("rotation and revocation hide credentials and cannot silently change the payer", async ({
  page,
  project: { api, dashboard, logs },
}) => {
  const setId = await approvedSet(page, api);
  const firstKey = randomBytes(32).toString("base64url");
  const nextKey = randomBytes(32).toString("base64url");
  const collectorPassword = randomBytes(20).toString("base64url");
  const collectorLogin = randomUUID() + "@example.org";
  function checkRedaction(value: string) {
    for (const secret of [firstKey, nextKey, collectorLogin, collectorPassword])
      expect(value.includes(secret)).toBe(false);
  }
  const path = api + "/connections";
  const dialog = page.getByRole("dialog");
  async function submit(label: string, url: string) {
    const response = page.waitForResponse(baseURL + url);
    await button(dialog, label).click();
    const saved = await response;
    expect(saved.ok()).toBe(true);
    expect(saved.headers()["cache-control"]).toContain("no-store");
    checkRedaction(await saved.text());
    await expect(dialog).toBeHidden();
    return saved.json();
  }
  await page.goto(dashboard + "&view=providers");
  await button(page, "Connections").click();
  await button(page, "Add connection").click();
  const supplier = dialog.getByRole("combobox", { name: "Supplier" });
  await supplier.click();
  await expect(page.getByRole("option")).toHaveText([
    "OpenAI",
    "Anthropic",
    "Google",
    "Perplexity",
    "OpenRouter",
    "DataForSEO",
  ]);
  await page.getByRole("option", { name: "DataForSEO" }).click();
  await expect(dialog.getByLabel("API login")).toBeVisible();
  await expect(dialog.getByLabel("API password")).toHaveAttribute(
    "type",
    "password",
  );
  await dialog.getByLabel("API login").fill(collectorLogin);
  await dialog.getByLabel("API password").fill(collectorPassword);
  const account = await submit("Save key", path);
  expect(account).toMatchObject({
    supplier: "dataforseo",
    status: "unverified",
    verifiedModels: [],
  });
  await button(page, "Verify").click();
  await expect(dialog).toContainText("free account lookup");
  await button(dialog, "Close").click();
  await button(page, "Revoke").click();
  await submit("Revoke key", path + "/" + account.id + "/revoke");
  await button(page, "Add connection").click();
  const secret = dialog.getByLabel("API key", { exact: true });
  await expect(secret).toHaveAttribute("type", "password");
  await secret.fill(firstKey);
  const first = await submit("Save key", path);
  expect(first).toMatchObject({
    supplier: "openai",
    status: "unverified",
    version: 1,
  });
  expect(first.masked.endsWith(firstKey.slice(-4))).toBe(true);
  await expect(page.getByText(first.masked, { exact: false })).toBeVisible();
  await button(page, "Verify").click();
  await expect(dialog).toContainText("may charge");
  await button(dialog, "Close").click();
  const endpoint = path + "/" + first.id;
  await button(page, "Rotate").click();
  await expect(secret).toHaveValue("");
  await secret.fill(nextKey);
  const updated = await submit("Rotate key", endpoint);
  expect(updated).toMatchObject({
    id: first.id,
    status: "unverified",
    version: 2,
  });
  expect(updated.masked.endsWith(nextKey.slice(-4))).toBe(true);
  const stale = await page.request.post(endpoint + "/revoke", {
    headers,
    data: { version: first.version },
  });
  expect(stale.status()).toBe(409);
  expect(await stale.json()).toMatchObject({ code: "STALE_CONNECTION" });
  const customer = {
    ...plan(setId),
    funding: "customer",
    connectionId: first.id,
  };
  const blocked = async () => {
    const result = await page.request.post(api + "/quotes", {
      headers,
      data: customer,
    });
    expect(result.status()).toBe(409);
    expect(await result.json()).toMatchObject({
      code: "CONNECTION_UNAVAILABLE",
    });
  };
  await blocked();
  const reload = await page.reload();
  checkRedaction(await reload!.text());
  await button(page, "Connections").click();
  await expect(page.getByText(updated.masked, { exact: false })).toBeVisible();
  await button(page, "Revoke").click();
  const revoked = await submit("Revoke key", endpoint + "/revoke");
  expect(revoked).toMatchObject({ id: first.id, status: "revoked" });
  await blocked();
  const summary = await read(page, api + "/providers");
  expect(summary.holds).toEqual([]);
  expect(summary.budgets).toContainEqual(
    expect.objectContaining({
      funding: "trial",
      heldMicros: 0,
      spentMicros: 0,
      heldUnits: 0,
      spentUnits: 0,
    }),
  );
  checkRedaction(JSON.stringify(summary));
  checkRedaction(JSON.stringify(await read(page, path)));
  checkRedaction(await page.content());
  checkRedaction(
    await page.evaluate(() => JSON.stringify([localStorage, sessionStorage])),
  );
  const log = logs.join("");
  expect(log).toContain("e2e-providers");
  checkRedaction(log);
});

test("provider settings respect project grants and separate administrator access from spending", async ({
  page,
  browser,
  project: { api, workspace, projectId },
}) => {
  const input = plan(await approvedSet(page, api));
  const quote = await post(page, api + "/quotes", input);
  const other = await post(page, workspace + "/projects", { name: "Private" });
  const admin = await browser.newPage({ baseURL });
  try {
    await withSession(admin.context(), async ({ user }) => {
      expect((await admin.request.get(api + "/providers")).status()).toBe(404);
      const invite = await post(page, workspace + "/invitations", {
        email: user.email,
        role: "admin",
        projectIds: [projectId],
      });
      await post(admin, "/api/v1/invitations/accept", invite);
      expect(
        (
          await admin.request.get(
            workspace + "/projects/" + other.id + "/providers",
          )
        ).status(),
      ).toBe(404);
      const connection = await post(admin, api + "/connections", {
        supplier: "openrouter",
        key: randomBytes(32).toString("base64url"),
      });
      const state = await read(admin, api + "/providers");
      expect(state.connections).toContainEqual(
        expect.objectContaining({ id: connection.id }),
      );
      expect(state.holds).toEqual([]);
      expect(state.budgets).toEqual([]);
      const attempts = [
        await admin.request.patch(api + "/budgets", {
          headers,
          data: { funding: "trial", limitUnits: 10, limitMicros: 10000 },
        }),
        await admin.request.patch(api + "/targets/mini", {
          headers,
          data: { market: "India", enabled: false },
        }),
        await admin.request.post(api + "/quotes", { headers, data: input }),
        await admin.request.post(api + "/quotes/" + quote.id + "/reserve", {
          headers,
          data: { requestKey: randomUUID(), eligible: 24 },
        }),
      ];
      for (const response of attempts) expect(response.status()).toBe(403);
      expect((await read(page, api + "/providers")).holds).toEqual([]);
    });
  } finally {
    await admin.close();
  }
});
