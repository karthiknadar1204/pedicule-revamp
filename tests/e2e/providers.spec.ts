import { randomBytes, randomUUID } from "node:crypto";
import { URL } from "node:url";
import {
  expect,
  test as base,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  baseURL,
  connectOpenAI,
  connectProvider,
  startApi,
  withSession,
} from "./api.js";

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
    funding: "customer",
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
  "a manual run uses only the eligible subset on a verified project key",
  async ({ page }) => {
    base.setTimeout(60_000);
    const stop = await startApi("e2e-partial");
    try {
      await withSession(page.context(), async () => {
        const { api, dashboard } = await projectFor(page);
        await approvedSet(page, api);
        await connectOpenAI(page.request, api, false);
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
        await button(page, "Preview check").click();
        const quote = await (await preview).json();
        expect(quote).toMatchObject({ planned: 24, eligible: 18 });
        const dialog = page.getByRole("dialog", { name: "Review check" });
        await expect(dialog).toContainText("Run 18 requests");
        await expect(dialog).toContainText(
          "6 excluded requests will be skipped",
        );
        await expect(button(dialog, "Schedule")).toHaveCount(0);
        const run = button(dialog, "Run check");
        await expect(run).toBeEnabled();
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
        await expect(checkbox(page, "Approve paid request")).toHaveCount(0);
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
        expect((await read(page, api + "/providers")).usage).toMatchObject({
          spentMicros: 0,
          spentUnits: 0,
        });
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
  await connectOpenAI(page.request, api, false);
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
        "api.concentrate.ai",
        "api-gateway.merge.dev",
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
  const dialog = page.getByRole("dialog", { name: "Review check" });
  async function preview() {
    const result = page.waitForResponse(baseURL + api + "/quotes");
    await button(page, "Preview check").click();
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
    plan: { funding: "customer", repeats: 3 },
    products: expect.arrayContaining(["Reports", "Insights"]),
  });
  for (const label of [
    "24 eligible",
    "Project key",
    "Reports",
    "Insights",
    "Estimated provider cost",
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
  const stale = await page.request.post(api + "/checks", {
    headers,
    data: {
      requestKey: randomUUID(),
      quoteId: full.id,
      setVersion: full.setVersion,
    },
  });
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
  const wrong = await page.request.post(api + "/checks", {
    headers,
    data: {
      requestKey: randomUUID(),
      quoteId: reduced.id,
      setVersion: reduced.setVersion,
      approvedEligible: 24,
    },
  });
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
  await button(dialog, "Close").click();
  await expect(button(page, "Budgets")).toHaveCount(0);
  expect((await page.request.get(api + "/budgets")).status()).toBe(404);
  expect(
    (
      await page.request.post(api + "/quotes/" + reduced.id + "/reserve", {
        headers,
        data: {},
      })
    ).status(),
  ).toBe(404);
  await page.getByRole("spinbutton", { name: "Repeats" }).fill("8");
  await button(page, "Preview check").click();
  await expect(dialog).toContainText("48 eligible");
  await expect(button(dialog, "Run check")).toBeEnabled();
});

test("cost estimates are informational and concurrent checks use project keys without trial limits", async ({
  page,
  project: { api },
}) => {
  const input = {
    ...plan(await approvedSet(page, api)),
    connectionId: await connectOpenAI(page.request, api, false),
  };
  for (const invalid of [
    { funding: "trial" },
    { funding: "managed" },
    { connectionId: undefined },
  ]) {
    const denied = await page.request.post(api + "/quotes", {
      headers,
      data: { ...input, ...invalid },
    });
    expect(denied.status()).toBe(400);
  }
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
  const largePlan = {
    ...input,
    targetIds: ["nano", "mini", "nano-search"],
    repeats: 13,
    retries: 0,
    judgment: false,
    rendering: false,
  };
  const quote = await post(page, api + "/quotes", largePlan);
  expect(quote.eligible).toBeGreaterThan(100);
  const request = {
    requestKey: randomUUID(),
    quoteId: quote.id,
    setVersion: quote.setVersion,
  };
  const [first, second] = await Promise.all([
    post(page, api + "/checks", request),
    post(page, api + "/checks", request),
  ]);
  expect(first.id).toBe(second.id);
  const state = await read(page, api + "/providers");
  expect(state).not.toHaveProperty("budgets");
  expect(state.holds).toMatchObject([
    {
      units: quote.eligible,
      requestKey: request.requestKey,
      funding: "customer",
    },
  ]);
  expect(
    (await post(page, api + "/checks/" + first.id + "/cancel", {})).canceled,
  ).toBe(quote.eligible);
});

test("rotation and revocation hide credentials and cannot silently change the payer", async ({
  page,
  project: { api, dashboard, logs },
}) => {
  const setId = await approvedSet(page, api);
  const firstKey = randomBytes(32).toString("base64url");
  const nextKey = "invalid-" + randomUUID();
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
    "Concentrate",
    "Merge Gateway",
    "DataForSEO",
    "TypeSafe Jev",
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
  const rotating = page.waitForResponse(baseURL + endpoint);
  await button(dialog, "Rotate key").click();
  const rejected = await rotating;
  expect(rejected.status()).toBe(409);
  expect(await rejected.json()).toMatchObject({ code: "VALIDATION_FAILED" });
  checkRedaction(await rejected.text());
  await expect(dialog.getByRole("alert")).toContainText(
    "Your saved key is unchanged",
  );
  await expect(secret).toHaveValue("");
  await button(dialog, "Close").click();
  const updated = (await read(page, path)).find(
    (key: { id: string }) => key.id === first.id,
  );
  expect(updated).toEqual(first);
  const stale = await page.request.post(endpoint + "/revoke", {
    headers,
    data: { version: first.version + 1 },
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
  await button(page, "Add connection").click();
  await supplier.click();
  await page.getByRole("option", { name: "Merge Gateway" }).click();
  await secret.fill(firstKey);
  const router = await submit("Save key", path);
  await button(page, "Verify").click();
  const picker = dialog.getByRole("combobox", { name: "Model to verify" });
  await expect(picker).toContainText("GPT-5.4 mini via Merge");
  await picker.click();
  await page
    .getByRole("option", { name: "Claude Haiku 4.5 via Merge + web" })
    .click();
  await expect(dialog).toContainText("The response must include a source.");
  await button(dialog, "Close").click();
  await button(page, "Rotate").click();
  await expect(dialog).toContainText(
    "Rotating clears previous model permissions",
  );
  await button(dialog, "Close").click();
  await button(page, "Revoke").click();
  await submit("Revoke key", path + "/" + router.id + "/revoke");
  const summary = await read(page, api + "/providers");
  expect(summary.holds).toEqual([]);
  expect(summary.usage).toMatchObject({ spentMicros: 0, spentUnits: 0 });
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
  project: { api, workspace, projectId, dashboard },
}) => {
  const input = {
    ...plan(await approvedSet(page, api)),
    connectionId: await connectOpenAI(page.request, api, false),
  };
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
      expect((await admin.request.get(api + "/workflows")).status()).toBe(403);
      await admin.goto(dashboard + "&view=providers&section=connections");
      await expect(button(admin, "Add connection")).toBeVisible();
      await expect(
        admin.getByRole("region", { name: "Workflow activity" }),
      ).toHaveCount(0);
      const state = await read(admin, api + "/providers");
      expect(state.connections).toContainEqual(
        expect.objectContaining({ id: connection.id }),
      );
      expect(state.holds).toEqual([]);
      expect(state).not.toHaveProperty("budgets");
      const attempts = [
        await admin.request.patch(api + "/targets/mini", {
          headers,
          data: { market: "India", enabled: false },
        }),
        await admin.request.post(api + "/quotes", { headers, data: input }),
        await admin.request.post(api + "/checks", {
          headers,
          data: {
            requestKey: randomUUID(),
            quoteId: quote.id,
            setVersion: quote.setVersion,
          },
        }),
      ];
      for (const response of attempts) expect(response.status()).toBe(403);
      expect((await read(page, api + "/providers")).holds).toEqual([]);
    });
  } finally {
    await admin.close();
  }
});

test("the model settings drawer saves distinct suggestion and analysis keys without running a model", async ({
  page,
  project: { api, dashboard },
}) => {
  const openai = await connectOpenAI(page.request, api, false);
  const google = await connectProvider(page.request, api, "google", false);
  const path = api + "/models";
  expect(await read(page, path)).toEqual({ version: 0, roles: {} });
  const drawer = page.getByRole("dialog", { name: "Automation models" });
  const field = (name: string) =>
    drawer.getByRole("combobox", { name, exact: true });
  const option = (name: RegExp) => page.getByRole("option", { name });
  const calls: string[] = [];
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (
      url.origin !== baseURL ||
      (url.pathname.startsWith(api + "/") && r.method() !== "GET")
    )
      calls.push(r.method() + " " + url.origin + url.pathname);
  });
  async function openSettings() {
    await button(page, "Connections").click();
    await button(page, "Model settings").click();
    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveAttribute("data-side", "right");
    await expect(
      field("Website profile and question suggestions"),
    ).toBeEnabled();
  }
  await page.goto(dashboard + "&view=providers");
  await openSettings();
  await expect(drawer.getByRole("combobox")).toHaveCount(2);
  await field("Website profile and question suggestions").click();
  await option(/^GPT-5\.4 mini · OpenAI/).click();
  await field("Sentiment and recommendations").click();
  await option(/^Gemini 3\.1 Flash-Lite · Google/).click();
  await expect(field("Sentiment and recommendations backup")).toHaveCount(0);
  await drawer.getByRole("tab", { name: "Research & writing" }).click();
  await expect(drawer.getByRole("combobox")).toHaveCount(7);
  await field("Question judgments").click();
  await option(/^GPT-5\.4 mini · OpenAI/).click();
  await field("Question judgments backup").click();
  await option(/^Gemini 3\.1 Flash-Lite · Google/).click();
  const roles = {
    judge: {
      primary: { connectionId: openai, model: "gpt-5.4-mini-2026-03-17" },
      fallback: { connectionId: google, model: "gemini-3.1-flash-lite" },
    },
    onboarding: {
      primary: { connectionId: openai, model: "gpt-5.4-mini-2026-03-17" },
    },
    assessment: {
      primary: { connectionId: google, model: "gemini-3.1-flash-lite" },
    },
  };
  const submitted = page.waitForResponse(
    (r) => r.url() === baseURL + path && r.request().method() === "PATCH",
  );
  await button(drawer, "Save models").click();
  const saved = await submitted;
  expect(saved.request().postDataJSON()).toEqual({ version: 0, roles });
  expect(await saved.json()).toEqual({ version: 1, roles });
  await expect(drawer).toBeHidden();
  await page.reload();
  await openSettings();
  await expect(field("Website profile and question suggestions")).toContainText(
    "GPT-5.4 mini",
  );
  await expect(field("Sentiment and recommendations")).toContainText(
    "Gemini 3.1 Flash-Lite",
  );
  await field("Website profile and question suggestions").click();
  await option(/^Default · /).click();
  await button(drawer, "Cancel").click();
  await expect(drawer).toBeHidden();
  expect(await read(page, path)).toEqual({ version: 1, roles });
  expect(calls).toEqual(["PATCH " + baseURL + path]);
  expect((await read(page, api + "/providers")).usage).toMatchObject({
    spentMicros: 0,
    spentUnits: 0,
  });
});

test("workflow activity stays project-scoped on mobile and does not start work without Inngest", async ({
  page,
  project: { api, dashboard, projectId },
}) => {
  await connectOpenAI(page.request, api, false);
  const history = api + "/workflows";
  const queue = {
    pending: 0,
    inFlight: 0,
    failed: 0,
    failedKinds: [],
    wedged: 0,
    oldestPendingMinutes: null,
  };
  expect(await read(page, history)).toEqual({
    service: "disabled",
    queue,
    operations: [],
  });
  const writes: string[] = [];
  page.on("request", (request) => {
    if (
      request.url().startsWith(baseURL + history) &&
      request.method() !== "GET"
    ) {
      writes.push(request.method());
    }
  });
  await page.setViewportSize({ width: 390, height: 844 });
  const activity = new URL(dashboard, baseURL);
  activity.searchParams.delete("project");
  activity.searchParams.set("view", "activity");
  activity.searchParams.set("context", projectId);
  await page.goto(activity.href);
  await page.getByRole("link", { name: "Workflow activity" }).click();
  await expect(page).toHaveURL(
    baseURL +
      dashboard +
      "&view=providers&section=connections#workflow-activity",
  );
  const panel = page.getByRole("region", { name: "Workflow activity" });
  await expect(panel).toContainText("Workflow execution is off");
  await expect(button(panel, "Check access")).toBeDisabled();
  await expect(button(panel, "Test model")).toBeDisabled();
  await panel.getByRole("combobox", { name: "Saved model role" }).click();
  await page
    .getByRole("option", { name: "Sentiment and recommendations" })
    .click();
  await expect(panel.getByRole("combobox")).toContainText(
    "Sentiment and recommendations",
  );
  await button(panel, "Refresh workflow activity").click();
  await expect(button(panel, "Refresh workflow activity")).toBeEnabled();
  expect(
    await panel.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  expect(writes).toEqual([]);
  expect(await read(page, history)).toEqual({
    service: "disabled",
    queue,
    operations: [],
  });
});
