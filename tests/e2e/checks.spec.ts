import { execFileSync } from "node:child_process";
import { verifyScheduleControls } from "./schedule-controls.js";
import { randomUUID } from "node:crypto";
import { mkdir, readdir, realpath, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { env } from "node:process";
import { fileURLToPath, URL } from "node:url";
import {
  expect,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  baseURL,
  connectOpenAI,
  connectProvider,
  startApi,
  startWorker,
  withSession,
} from "./api.js";

const headers = { Origin: baseURL };
const revision = "e2e-checks";
const question =
  "What is GitHub Pages? Search the web, cite GitHub's official documentation, and answer in two sentences.";
const comparisonQuestion =
  "What is GitHub Pages? Answer in one short sentence.";
const button = (root: Page | Locator, name: string) =>
  root.getByRole("button", { name, exact: true });
const checkBox = (root: Page | Locator, name: string) =>
  root.getByRole("checkbox", { name, exact: true });

async function read(client: APIRequestContext, path: string) {
  const response = await client.get(path);
  await expect(response).toBeOK();
  return response.json();
}

async function post(client: APIRequestContext, path: string, data: object) {
  const response = await client.post(path, { headers, data });
  await expect(response).toBeOK();
  return response.json();
}

async function setup(
  client: APIRequestContext,
  source: "local" | "live-provider" | "live-site",
  questions: string | string[],
  analysis?: boolean,
) {
  const targetUrl =
    source === "live-site"
      ? "https://justanothershittyidea.in/"
      : "https://checks.invalid/";
  const space = await post(client, "/api/v1/workspaces", { name: "Checks" });
  const workspace = "/api/v1/workspaces/" + space.id;
  const project = await post(client, workspace + "/projects", {
    name: "Magnify",
  });
  const api = workspace + "/projects/" + project.id;
  const dashboard = `/dashboard?workspace=${space.id}&project=${project.id}`;
  await post(client, api + "/domains", { url: targetUrl });
  await expect(
    await client.patch(api + "/site-profile", {
      headers,
      data: {
        company: "Magnify",
        market: "India",
        language: "en",
        timeZone: "Asia/Kolkata",
        description: "",
        exclusions: [],
        subdomains: [],
        products: ["Website"],
        reviewed: true,
      },
    }),
  ).toBeOK();
  const [product] = await read(client, api + "/products");
  const buyer = await post(client, api + "/buyers", {
    name: "Developers",
    evidence: "",
  });
  const topic = await post(client, api + "/topics", {
    name: "Website hosting",
    evidence: "",
  });
  await post(client, api + "/competitors", {
    name: "GitHub Pages",
    domains: ["pages.github.com"],
    aliases: analysis ? ["GitHub", "Pages"] : [],
    exclusions: [],
    confirmed: true,
    evidence: "Official documentation",
  });
  if (analysis) {
    for (const [name, domain] of [
      ["Vercel", "vercel.com"],
      ["Cloudflare", "cloudflare.com"],
      ["Netlify Inc", "netlify.com"],
    ]) {
      await post(client, api + "/competitors", {
        name,
        domains: [domain],
        aliases: [],
        exclusions: [],
        confirmed: true,
        evidence: "Product name",
      });
    }
  }
  const texts = typeof questions === "string" ? [questions] : questions;
  for (const text of texts) {
    const prompt = await post(client, api + "/prompts", {
      text,
      productId: product.id,
      buyerId: buyer.id,
      topicId: topic.id,
      targetUrl,
      market: "India",
      language: "en",
      journey: "awareness",
      intent: "Research",
      constraints: "",
      source: "manual",
      track: "monitoring",
      evidence: "",
    });
    await post(client, api + "/prompts/review", {
      items: [{ id: prompt.id, revision: prompt.revision }],
      status: "approved",
    });
  }
  const set = await post(client, api + "/prompt-sets", {});
  expect(set.count).toBe(texts.length);
  const connectionId = await connectOpenAI(client, api, source !== "local");
  return {
    workspace,
    projectId: project.id,
    api,
    dashboard,
    setId: set.id,
    connectionId,
  };
}

async function preview(
  page: Page,
  api: string,
  dashboard: string,
  mode: "onboarding" | "search" | "comparison",
) {
  const onboarding = mode === "onboarding";
  const comparison = mode === "comparison";
  await page.goto(dashboard + "&view=providers");
  if (onboarding) {
    await button(page, "Onboarding suggestions").click();
    await page.getByRole("combobox", { name: "Market", exact: true }).click();
    await page.getByRole("option", { name: "India", exact: true }).click();
  } else {
    if (comparison) {
      await checkBox(page, "GPT-5.4 nano").check();
      await checkBox(page, "GPT-5.4 mini").check();
      await page.getByRole("spinbutton", { name: "Repeats" }).fill("2");
    } else {
      await checkBox(page, "GPT-5.4 nano + web").check();
    }
    await checkBox(page, "India").check();
  }
  const [response] = await Promise.all([
    page.waitForResponse(baseURL + api + "/quotes"),
    button(page, "Preview check").click(),
  ]);
  expect(response.ok()).toBe(true);
  const quote = await response.json();
  expect(quote).toMatchObject({
    planned: comparison ? 4 : 1,
    eligible: comparison ? 4 : 1,
    currency: "USD",
    plan: {
      targetIds: comparison
        ? ["nano", "mini"]
        : [onboarding ? "nano" : "nano-search"],
      markets: ["India"],
      repeats: comparison ? 2 : 1,
      retries: 0,
      funding: "customer",
      judgment: false,
      rendering: false,
    },
  });
  expect(quote.cost.total).toBeGreaterThan(0);
  expect(quote.cost.total).toBeLessThanOrEqual(comparison ? 40_000 : 100_000);
  expect(quote.setVersion).toBe(onboarding ? null : 1);
  const dialog = page.getByRole("dialog", { name: "Review check" });
  await expect(dialog).toBeVisible();
  return {
    quote,
    run: button(dialog, onboarding ? "Generate suggestions" : "Run check"),
  };
}

async function submit(
  page: Page,
  api: string,
  selection: Awaited<ReturnType<typeof preview>>,
) {
  const { quote, run } = selection;
  await expect(run).toBeEnabled();
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url() === baseURL + api + "/checks" &&
        r.request().method() === "POST",
    ),
    run.click(),
  ]);
  expect(response.status()).toBe(202);
  const input = response.request().postDataJSON();
  expect(input).toMatchObject({
    quoteId: quote.id,
    setVersion: quote.setVersion,
    requestKey: expect.any(String),
  });
  const { id } = await response.json();
  await page.waitForURL((url) => url.searchParams.get("check") === id);
  const replay = await page.request.post(api + "/checks", {
    headers,
    data: input,
  });
  expect(replay.status()).toBe(202);
  expect((await replay.json()).id).toBe(id);
  return { id, input, path: api + "/checks/" + id, url: page.url() };
}

test("revoking a project key blocks new runs and removes the available models", async ({
  page,
}) => {
  const stop = await startApi(revision);
  try {
    await withSession(page.context(), async () => {
      const { api, dashboard, connectionId } = await setup(
        page.request,
        "local",
        question,
      );
      const { quote } = await preview(page, api, dashboard, "search");
      await post(
        page.request,
        api + "/connections/" + connectionId + "/revoke",
        { version: 1 },
      );
      const response = await page.request.post(api + "/checks", {
        headers,
        data: {
          quoteId: quote.id,
          setVersion: quote.setVersion,
          requestKey: randomUUID(),
        },
      });
      expect(response.status()).toBe(409);
      expect(await response.json()).toMatchObject({
        code: "CONNECTION_UNAVAILABLE",
      });
      await page.reload();
      await expect(
        page.getByRole("heading", { name: "Connect a provider" }),
      ).toBeVisible();
      await expect(button(page, "Run check")).toHaveCount(0);
      expect(await read(page.request, api + "/checks")).toEqual([]);
      expect((await read(page.request, api + "/providers")).holds).toEqual([]);
    });
  } finally {
    await stop();
  }
});

test("a queued check survives a closed tab, is idempotent and enforces project access", async ({
  page,
  context,
  browser,
}) => {
  test.setTimeout(60000);
  const stop = await startApi(revision);
  try {
    await withSession(context, async () => {
      const client = context.request;
      const { api, dashboard, workspace, projectId } = await setup(
        client,
        "local",
        question,
      );
      const selection = await preview(page, api, dashboard, "search");
      const { quote } = selection;
      const checks = api + "/checks";
      const approve = (data: object) => client.post(checks, { headers, data });
      const valid = {
        quoteId: quote.id,
        setVersion: quote.setVersion,
        requestKey: randomUUID(),
      };
      expect(
        (await approve({ ...valid, quoteId: randomUUID() })).status(),
      ).toBe(404);
      expect((await approve({ ...valid, setVersion: 2 })).status()).toBe(409);
      expect(
        (await approve({ ...valid, text: "Different question" })).status(),
      ).toBe(400);
      const repeated = await post(client, api + "/quotes", {
        ...quote.plan,
        retries: 1,
      });
      const unsupported = await approve({ ...valid, quoteId: repeated.id });
      expect(await unsupported.json()).toMatchObject({
        code: "UNSUPPORTED_PLAN",
      });
      expect((await read(client, api + "/providers")).holds).toEqual([]);
      const check = await submit(page, api, selection);
      await page.close();
      const reopened = await context.newPage();
      await reopened.goto(check.url);
      await expect(
        reopened.getByRole("heading", { name: "Check details" }),
      ).toBeVisible();
      const details = reopened.getByRole("dialog", { name: "Check details" });
      await expect(details).toHaveAttribute("data-side", "right");
      await expect(details.getByText(question, { exact: true })).toBeVisible();
      expect(await read(client, check.path)).toMatchObject({
        status: "queued",
        question,
        revision: 1,
        market: "India",
        language: "en",
        search: true,
        answer: null,
        receiptId: null,
      });
      expect(await read(client, checks)).toHaveLength(1);
      expect((await read(client, api + "/providers")).holds).toHaveLength(1);
      expect(
        (await approve({ ...check.input, quoteId: repeated.id })).status(),
      ).toBe(409);
      const viewer = await browser.newPage({ baseURL });
      try {
        await withSession(viewer.context(), async ({ user }) => {
          expect((await viewer.request.get(check.path)).status()).toBe(404);
          const invite = await post(client, workspace + "/invitations", {
            email: user.email,
            role: "viewer",
            projectIds: [projectId],
          });
          await post(viewer.request, "/api/v1/invitations/accept", invite);
          expect((await read(viewer.request, check.path)).id).toBe(check.id);
          expect(
            (await viewer.request.get(api + "/check-settings")).status(),
          ).toBe(403);
          expect(
            (await viewer.request.get(check.path + "/receipt")).status(),
          ).toBe(403);
          expect(
            (
              await viewer.request.post(checks, { headers, data: valid })
            ).status(),
          ).toBe(403);
          expect(
            (
              await viewer.request.post(check.path + "/review", {
                headers,
                data: { company: false, accepted: [] },
              })
            ).status(),
          ).toBe(403);
        });
      } finally {
        await viewer.close();
      }
      const other = await post(client, workspace + "/projects", {
        name: "Other",
      });
      const path = workspace + "/projects/" + other.id + "/checks";
      expect((await client.get(path + "/" + check.id)).status()).toBe(404);
      expect((await client.post(path, { headers, data: valid })).status()).toBe(
        404,
      );
    });
  } finally {
    await stop();
  }
});

async function evidence(directory: string | undefined) {
  if (directory) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const root = await realpath(
      fileURLToPath(new URL("../../", import.meta.url)),
    );
    directory = await realpath(directory);
    if (directory === root || directory.startsWith(root + sep)) {
      throw new Error(
        "Live evidence requires a directory outside the repository",
      );
    }
    if ((await readdir(directory)).includes("account.json"))
      throw new Error("Choose a fresh directory for live evidence");
  }
  return async (name: string, data: unknown) => {
    const body = JSON.stringify(data, null, 2);
    if (env.OPENAI_API_KEY && body.includes(env.OPENAI_API_KEY)) {
      throw new Error("A provider key appeared in the response");
    }
    if (directory) {
      await writeFile(join(directory, name + ".json"), body, {
        mode: 0o600,
        flag: "wx",
      });
    }
  };
}

type Save = Awaited<ReturnType<typeof evidence>>;
type Check = Awaited<ReturnType<typeof submit>>;

async function queueComparison(page: Page, api: string, dashboard: string) {
  const client = page.request;
  const selection = await preview(page, api, dashboard, "comparison");
  const dialog = page.getByRole("dialog", { name: "Review check" });
  await expect(dialog).toContainText(comparisonQuestion);
  expect(selection.quote.cost.total).toBe(19_560);
  await expect(dialog).toContainText("$0.01956");
  const check = await submit(page, api, selection);
  const rows = await read(client, check.path + "/comparison");
  expect(rows).toHaveLength(4);
  expect(await read(client, api + "/checks")).toHaveLength(4);
  expect((await read(client, api + "/providers")).holds).toMatchObject([
    { units: 4, amountMicros: selection.quote.cost.total },
  ]);
  const ids = new Set<string>();
  const positions = new Set<string>();
  for (const row of rows) {
    expect(row).toMatchObject({
      question: comparisonQuestion,
      status: "queued",
      outcome: "pending",
      quoteId: check.input.quoteId,
      comparisonId: rows[0].comparisonId,
      promptId: rows[0].promptId,
      setVersion: 1,
      revision: 1,
      route: { supplier: "openai", channel: "api", login: "api-key" },
      market: "India",
      language: "en",
      search: false,
      receiptId: null,
      answer: null,
    });
    ids.add(row.id);
    positions.add(row.route.id + "-" + row.repeat);
  }
  expect(rows[0].promptId).toBeTruthy();
  expect(ids.size).toBe(4);
  expect(ids.has(check.id)).toBe(true);
  expect(ids.has(rows[0].comparisonId)).toBe(false);
  expect(positions).toEqual(new Set(["nano-1", "nano-2", "mini-1", "mini-2"]));
  await expect(
    page.getByRole("heading", { name: "Compare answers" }),
  ).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(4);
  return check;
}

test("grouped monitoring compares five providers under one approval and preserves independent slots", async ({
  page,
}) => {
  test.setTimeout(60000);
  const stop = await startApi(revision);
  try {
    await withSession(page.context(), async () => {
      const { api, dashboard, connectionId } = await setup(
        page.request,
        "local",
        comparisonQuestion,
      );
      const ids = [connectionId];
      for (const supplier of [
        "anthropic",
        "google",
        "perplexity",
        "dataforseo",
      ] as const)
        ids.push(await connectProvider(page.request, api, supplier, false));
      await page.goto(dashboard + "&view=providers");
      for (const name of [
        "GPT-5.4 nano",
        "Claude Haiku 4.5",
        "Gemini 3.1 Flash-Lite",
        "Perplexity Sonar",
        "Google AI Overviews",
        "United States",
      ])
        await checkBox(page, name).check();
      const [response] = await Promise.all([
        page.waitForResponse(baseURL + api + "/quotes"),
        button(page, "Preview check").click(),
      ]);
      expect(response.ok()).toBe(true);
      const quote = await response.json();
      expect(quote).toMatchObject({ planned: 5, eligible: 5 });
      expect(
        new Set(
          Object.values<{ id: string }>(quote.targetConnections).map(
            (k) => k.id,
          ),
        ),
      ).toEqual(new Set(ids));
      const dialog = page.getByRole("dialog", { name: "Review check" });
      await expect(dialog).toContainText("5 project keys");
      const check = await submit(page, api, {
        quote,
        run: button(dialog, "Run check"),
      });
      await expect(page.getByRole("article")).toHaveCount(5);
      const rows = await read(page.request, check.path + "/comparison");
      expect(rows).toHaveLength(5);
      expect(
        new Set(rows.map((r: { comparisonId: string }) => r.comparisonId)).size,
      ).toBe(1);
      const stopped = await post(
        page.request,
        api + "/checks/" + rows[1].id + "/cancel?scope=slot",
        {},
      );
      expect(stopped).toMatchObject({
        planned: 5,
        partial: true,
        canceled: 1,
        pending: 4,
      });
      await page.reload();
      await expect(page.getByRole("article")).toHaveCount(5);
      await expect(
        page.getByRole("article").filter({ hasText: "Canceled" }),
      ).toHaveCount(1);
      expect((await read(page.request, api + "/providers")).holds).toHaveLength(
        1,
      );
      await post(page.request, check.path + "/cancel", {});
    });
  } finally {
    await stop();
  }
});

test("a queued comparison keeps four independent checks and one project usage record", async ({
  page,
  browser,
}) => {
  test.setTimeout(60_000);
  const stop = await startApi(revision);
  try {
    await withSession(page.context(), async () => {
      const { api, dashboard } = await setup(
        page.request,
        "local",
        comparisonQuestion,
      );
      const check = await queueComparison(page, api, dashboard);
      expect((await read(page.request, api + "/providers")).holds).toHaveLength(
        1,
      );
      const path = check.path + "/comparison";
      const other = await browser.newPage({ baseURL });
      try {
        await withSession(other.context(), async () => {
          expect((await other.request.get(path)).status()).toBe(404);
        });
      } finally {
        await other.close();
      }
      const rows = await read(page.request, path);
      const sibling = rows.find((item: { id: string }) => item.id !== check.id);
      await page
        .getByRole("link", {
          name:
            "Open " + sibling.route.assistant + " · Repeat " + sibling.repeat,
        })
        .click();
      await page.waitForURL(
        (url) => url.searchParams.get("check") === sibling.id,
      );
      expect(
        await read(page.request, api + "/checks/" + sibling.id + "/comparison"),
      ).toEqual(rows);
      await verifyScheduleControls(page, api, dashboard, check.path);
    });
  } finally {
    await stop();
  }
});

async function waitForCheck(
  client: APIRequestContext,
  check: Check,
  status: "waiting" | "analyzing" | "completed",
  save: Save,
) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const detail = await read(client, check.path);
    if (detail.status === status) return detail;
    if (["failed", "unresolved", "completed"].includes(detail.status)) {
      await save(detail.purpose + "-detail", detail);
      if (detail.error === "OPENAI_QUOTA_EXHAUSTED") {
        expect(detail).toMatchObject({
          status: "failed",
          costMicros: 0,
          answer: null,
        });
        const state = await read(
          client,
          check.path.split("/checks/")[0] + "/providers",
        );
        expect(state.holds).toContainEqual(
          expect.objectContaining({
            quoteId: check.input.quoteId,
            status: "released",
          }),
        );
        throw new Error(
          "OpenAI API credits exhausted. The check was rejected and the hold was released.",
        );
      }
      throw new Error(
        `Expected ${status}, received ${detail.status} for ${check.id}`,
      );
    }
    await new Promise((done) => setTimeout(done, 150));
  }
  throw new Error(`Timed out waiting for ${status} for ${check.id}`);
}

type ReceiptPart = {
  type: string;
  text: string;
  annotations: { type: string; url: string }[];
};
type Output = {
  type: string;
  content: ReceiptPart[];
  action: {
    type: string;
    queries?: string[];
    query?: string;
    sources?: { url?: string }[];
  };
};

async function verifyResult(
  client: APIRequestContext,
  check: Check,
  mode: "measurement" | "onboarding" | "comparison",
  save: Save,
) {
  const receipt = await read(client, check.path + "/receipt");
  const comparison = mode === "comparison";
  if (!comparison) await save(mode, receipt);
  const detail = await waitForCheck(client, check, "completed", save);
  if (!comparison) await save(mode + "-detail", detail);
  expect(receipt.status).toBe("completed");
  expect(detail).toMatchObject({
    purpose: comparison ? "measurement" : mode,
    receiptId: receipt.id,
    quoteId: check.input.quoteId,
    error: null,
  });
  const output: Output[] = receipt.output;
  const text = output
    .filter((item) => item.type === "message")
    .flatMap((item) => item.content)
    .filter((part) => part.type === "output_text");
  const original = text.map((part) => part.text).join("");
  expect(original.trim().length).toBeGreaterThan(0);
  const searches = output
    .filter((item) => item.type === "web_search_call")
    .map((item) => item.action);
  const calls = searches.filter((action) => action.type === "search").length;
  expect(calls).toBe(mode === "measurement" ? 1 : 0);
  const {
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    input_tokens_details: { cached_tokens: cachedTokens },
  } = receipt.usage;
  const mini = detail.route.id === "mini";
  const inputRate = mini ? 750_000 : 200_000;
  const outputRate = mini ? 4_500_000 : 1_250_000;
  const cost =
    Math.ceil(
      ((inputTokens - cachedTokens) * inputRate +
        cachedTokens * (inputRate / 10) +
        outputTokens * outputRate) /
        1_000_000,
    ) +
    10_000 * calls;
  expect(detail.costMicros).toBe(cost);
  expect(cost).toBeLessThanOrEqual(detail.maximumMicros);
  if (mode === "onboarding") {
    expect(detail.observationId).toBeNull();
    expect(detail.proposals).toEqual(JSON.parse(original));
  } else {
    expect(detail.question).toBe(comparison ? comparisonQuestion : question);
    expect(
      detail.answer.searches.map((action: { urls: string[] }) => action.urls),
    ).toEqual(
      searches.map((action) => [
        ...new Set(
          (action.sources ?? []).flatMap((s) => (s.url ? [s.url] : [])),
        ),
      ]),
    );

    expect(detail.observationId).toBeTruthy();
  }
  expect(detail.answer).toMatchObject({
    text: original,
    observedModel: receipt.model,
    inputTokens,
    cachedTokens,
    outputTokens,
    searchCalls: calls,
    searches: searches.map((action) => ({
      type: action.type,
      queries: action.queries?.length
        ? action.queries
        : action.query
          ? [action.query]
          : null,
    })),
  });
  const citations = text
    .flatMap((part) => part.annotations)
    .filter((a) => a.type === "url_citation");
  expect(
    detail.answer.citations.map((citation: { url: string }) => citation.url),
  ).toEqual(citations.map((a) => a.url));
  return { detail, receipt };
}

async function reviewSuggestions(
  page: Page,
  api: string,
  setId: string,
  check: Check,
  items: { question: string }[],
) {
  expect(items.length).toBeGreaterThanOrEqual(2);
  await expect(
    page.getByRole("heading", { name: "Onboarding suggestions" }),
  ).toBeVisible();
  await checkBox(page, "Apply company details").check();
  await checkBox(page, "Accept suggestion 1").check();
  for (let i = 1; i < items.length; i++) {
    await checkBox(page, "Accept suggestion " + (i + 1)).uncheck();
  }
  const [response] = await Promise.all([
    page.waitForResponse(baseURL + check.path + "/review"),
    button(page, "Save decisions").click(),
  ]);
  expect(response.ok()).toBe(true);

  await expect(
    page.getByText("Accepted", { exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText("Rejected", { exact: true })).toHaveCount(
    items.length - 1,
  );
  expect((await read(page.request, check.path)).decision).toEqual({
    company: true,
    accepted: [0],
  });
  const { prompts } = await read(page.request, api + "/library");
  expect(prompts).toHaveLength(2);
  const draft = prompts.find(
    (item: { text: string }) => item.text === items[0]!.question,
  );
  expect(draft).toMatchObject({ status: "draft", source: "onboarding" });
  const duplicate = await page.request.post(check.path + "/review", {
    headers,
    data: { company: false, accepted: [1] },
  });
  expect(duplicate.status()).toBe(409);
  expect(await duplicate.json()).toMatchObject({ code: "ALREADY_REVIEWED" });
  await page
    .getByRole("link", { name: "Buyer questions", exact: true })
    .click();
  await checkBox(page, "Select " + draft.text).check();
  const [approved] = await Promise.all([
    page.waitForResponse(baseURL + api + "/prompts/review"),
    button(page, "Approve").click(),
  ]);
  expect(approved.ok()).toBe(true);
  const revised = await post(page.request, api + "/prompt-sets", {});
  expect(revised.count).toBe(2);
  expect(await read(page.request, api + "/prompt-sets/" + setId)).toMatchObject(
    { count: 1, questions: [{ text: question }] },
  );
}

async function verifyComparison(
  page: Page,
  api: string,
  check: Check,
  save: Save,
) {
  const client = page.request;
  const path = check.path + "/comparison";
  await expect
    .poll(
      async () =>
        (await read(client, path)).some(
          (row: { outcome: string }) => row.outcome === "pending",
        ),
      { timeout: 120_000 },
    )
    .toBe(false);
  const rows = await read(client, path);
  await save("comparison", rows);
  expect(rows).toHaveLength(4);
  const receipts = [];
  const observations = new Set<string>();
  const answers = new Set<string>();
  let spentMicros = 0;
  for (const row of rows) {
    const sibling = { ...check, id: row.id, path: api + "/checks/" + row.id };
    const { detail, receipt } = await verifyResult(
      client,
      sibling,
      "comparison",
      save,
    );
    expect(detail).toEqual(row);
    receipts.push(receipt);
    expect(receipt.model).toBe(row.route.model);
    expect(row).toMatchObject({
      outcome: "answered",
      capture: {
        searchRan: false,
        queriesCaptured: null,
        citationsComplete: null,
        observedMarket: null,
        observedLogin: "api-key",
        domains: [],
      },
      answer: { searches: [], citations: [] },
    });
    spentMicros += row.costMicros;
    observations.add(row.observationId);
    answers.add(row.answer.id);
    expect(await read(client, api + "/answers/" + row.answer.id)).toEqual(
      row.answer,
    );
  }
  await save("receipts", receipts);
  expect(new Set(receipts.map((receipt) => receipt.id)).size).toBe(4);
  expect(observations.size).toBe(4);
  expect(answers.size).toBe(4);
  expect(await post(client, api + "/checks", check.input)).toEqual({
    id: check.id,
  });
  expect(await read(client, api + "/checks")).toHaveLength(4);
  expect((await read(client, api + "/providers")).usage).toMatchObject({
    spentMicros,
    spentUnits: 4,
  });
  await page.reload();
  for (const row of rows) {
    const link = page.getByRole("link", {
      name: "Open " + row.route.assistant + " · Repeat " + row.repeat,
    });
    const card = page.getByRole("article").filter({ has: link });
    await expect(card).toContainText("Completed · Answered");
    await expect(card).toContainText(row.answer.text);
    await expect(link).toHaveAttribute(
      "href",
      new RegExp(row.id + "#observation$"),
    );
  }
  await expect(
    page.getByRole("link", { name: "Open provider receipt" }),
  ).toBeVisible();
}

if (env.PEDICULE_LIVE_TEST === "1") {
  test.use({ trace: "off" });
  test.describe("paid provider", () => {
    test.describe.configure({ retries: 0 });
    if (env.PEDICULE_ANALYSIS_TEST === "1") {
      test("live analysis preserves original versions and records customer usage", async ({
        page,
        context,
      }, info) => {
        test.setTimeout(300_000);
        const directory = env.PEDICULE_EVIDENCE_DIR;
        if (
          !directory ||
          !env.OPENAI_API_KEY ||
          info.retry ||
          info.repeatEachIndex
        )
          throw new Error(
            "Run once with a provider key and fresh evidence directory",
          );
        const save = await evidence(directory);
        const stop = await startApi(revision);
        const client = context.request;
        try {
          await read(client, "/api/health/ready");
          await withSession(
            context,
            async ({ user }) => {
              await save("account", user);
              const rank =
                "Rank GitHub Pages first, Vercel second and Netlify third for a portfolio website. Begin with 'Top 3:' then number 1. to 3. with the exact product names and one short reason each. After the list add only this reference link https://www.cloudflare.com/ . Never spell out the domain name elsewhere.";
              const prose =
                "What is GitHub Pages? Explain in one short unranked sentence using the word website.";
              const project = await setup(
                client,
                "live-provider",
                [rank, prose],
                true,
              );
              await save("project", project);
              const { api, dashboard } = project;
              const web = await setup(
                client,
                "live-provider",
                "Search the web for GitHub Pages vs Netlify hosting. Tell me two facts about GitHub Pages using https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages only. Include an inline citation to this same article after EACH sentence. Link that article twice.",
                true,
              );
              await save("web", web);
              async function collect(target: typeof project, search: boolean) {
                const path = target.api;
                const quote = await post(client, path + "/quotes", {
                  setId: target.setId,
                  connectionId: target.connectionId,
                  targetIds: [search ? "nano-search" : "nano"],
                  markets: ["India"],
                  language: "en",
                  repeats: 1,
                  inputTokens: 4096,
                  outputTokens: 512,
                  retries: 0,
                  judgment: false,
                  rendering: false,
                  funding: "customer",
                });
                expect(quote.planned).toBe(search ? 1 : 2);
                expect(quote.cost.total).toBeLessThanOrEqual(
                  search ? 93000 : 3000,
                );
                const id = (
                  await post(client, path + "/checks", {
                    quoteId: quote.id,
                    requestKey: randomUUID(),
                    setVersion: quote.setVersion,
                  })
                ).id;
                await save(search ? "web-check" : "check", { id, quote });
                return path + "/checks/" + id;
              }
              const path = await collect(project, false);
              const remote = await collect(web, true);
              const worker = await startWorker(revision, "e2e-" + randomUUID());
              try {
                async function answers(url: string, name: string) {
                  await expect
                    .poll(
                      async () =>
                        (await read(client, url + "/progress")).pending,
                      { timeout: 100_000 },
                    )
                    .toBe(0);
                  const rows = await read(client, url + "/comparison");
                  await save(name, rows);
                  for (const item of rows)
                    expect(item.status).toBe("completed");
                  return rows;
                }
                const rows = await answers(path, "answers");
                const [searched] = await answers(remote, "web-answers");
                const ranked = rows.find(
                  (r: { question: string }) => r.question === rank,
                );
                const unranked = rows.find(
                  (r: { question: string }) => r.question === prose,
                );
                const answerPath = api + "/answers/" + ranked.answer.id;
                const otherPath = api + "/answers/" + unranked.answer.id;
                async function version(
                  url: string,
                  name: string,
                  revision: number,
                ) {
                  const history = () => read(client, url + "/analysis");
                  await expect
                    .poll(async () => (await history()).versions[0]?.revision, {
                      timeout: 40000,
                    })
                    .toBe(revision);
                  const data = await history();
                  await save(name, data);
                  return data.versions[0];
                }
                const original = await version(answerPath, "original", 1);
                const proseOriginal = await version(otherPath, "prose", 1);
                const linked = await version(
                  web.api + "/answers/" + searched.answer.id,
                  "linked",
                  1,
                );
                expect(original.queryState).toBe("no_search");
                expect(proseOriginal.mentions).toEqual(
                  expect.arrayContaining([
                    expect.objectContaining({
                      name: "GitHub Pages",
                      rank: null,
                    }),
                    expect.objectContaining({
                      name: "Website",
                      review: "common_word",
                      rank: null,
                    }),
                  ]),
                );
                expect(
                  original.mentions.filter(
                    (m: { name: string; start: number }) =>
                      m.name === "GitHub Pages" &&
                      m.start === ranked.answer.text.indexOf("GitHub Pages"),
                  ),
                ).toHaveLength(1);
                expect(original.mentions).toContainEqual(
                  expect.objectContaining({ name: "GitHub Pages", rank: 1 }),
                );
                expect(original.mentions).toContainEqual(
                  expect.objectContaining({ name: "Vercel", rank: 2 }),
                );
                expect(original.mentions).not.toContainEqual(
                  expect.objectContaining({ name: "Netlify Inc" }),
                );
                const before = (await read(client, api + "/providers")).holds;
                await page.goto(dashboard + "&view=checks&check=" + ranked.id);
                await expect(
                  page.locator(
                    'mark[data-name="GitHub Pages"][data-kind="name"]',
                  ),
                ).toHaveCount(1);
                const rivals = await read(client, api + "/competitors");
                const pages = rivals.find(
                  (item: { name: string }) => item.name === "GitHub Pages",
                );
                await expect(
                  await client.patch(api + "/competitors/" + pages.id, {
                    headers,
                    data: {
                      name: pages.name,
                      domains: ["pages.github.com"],
                      aliases: ["Pages"],
                      exclusions: [],
                      confirmed: true,
                      evidence: "GitHub alone refers to the company",
                    },
                  }),
                ).toBeOK();
                const rival = rivals.find(
                  (item: { name: string }) => item.name === "Netlify Inc",
                );
                await expect(
                  await client.patch(api + "/competitors/" + rival.id, {
                    headers,
                    data: {
                      name: rival.name,
                      domains: ["netlify.com"],
                      aliases: ["Netlify"],
                      exclusions: [],
                      confirmed: true,
                      evidence: "Product name",
                    },
                  }),
                ).toBeOK();
                const select = page.getByLabel("Analysis version");
                await button(page, "Reanalyze comparison").click();
                const revised = await version(answerPath, "revised", 2);
                const corrected = await version(otherPath, "prose-revised", 2);
                expect(corrected.mentions).not.toContainEqual(
                  expect.objectContaining({ quote: "GitHub" }),
                );
                expect(revised.mentions).toContainEqual(
                  expect.objectContaining({
                    name: "Netlify Inc",
                    kind: "alias",
                    rank: 3,
                    topThree: true,
                  }),
                );
                await expect(select).toHaveValue("2", { timeout: 20000 });
                const mark = page.locator('mark[data-name="Netlify Inc"]');
                await expect(mark).toHaveText("Netlify");
                await select.selectOption("1");
                await expect(mark).toHaveCount(0);
                await select.selectOption("2");
                await expect(mark).toHaveCount(1);
                expect((await read(client, api + "/providers")).holds).toEqual(
                  before,
                );
                const submit = page.getByRole("button", {
                  name: /^Assess mentions/,
                });
                await expect(submit).toBeEnabled();
                const [response] = await Promise.all([
                  page.waitForResponse(baseURL + answerPath + "/assess"),
                  submit.click(),
                ]);
                await expect(response.ok()).toBe(true);
                await post(
                  client,
                  answerPath + "/assess",
                  response.request().postDataJSON(),
                );
                await expect
                  .poll(
                    async () =>
                      (await read(client, answerPath + "/analysis")).versions[0]
                        .assessment,
                    { timeout: 60000 },
                  )
                  .not.toBe("pending");
                const final = await version(answerPath, "assessed", 2);
                expect(final.assessment).toBe("completed");
                expect(final.judgments).toHaveLength(3);
                for (const item of final.judgments)
                  if (item.excerpt)
                    expect(ranked.answer.text).toContain(item.excerpt);
                expect(final.costMicros).toBeGreaterThan(0);
                expect(final.costMicros).toBeLessThanOrEqual(2919);
                expect(
                  (await read(client, api + "/providers")).holds,
                ).toHaveLength(before.length + 1);
                expect(
                  (await read(client, answerPath + "/analysis")).versions[1],
                ).toEqual(original);
                expect(await read(client, path + "/comparison")).toEqual(rows);
                await page.goto(
                  dashboard + "&view=checks&check=" + unranked.id,
                );
                await button(page, "Dismiss Website").first().click();
                const reviewed = await version(otherPath, "reviewed", 3);
                expect(reviewed.mentions.length).toBe(
                  corrected.mentions.length - 1,
                );
                await page.goto(
                  web.dashboard + "&view=checks&check=" + searched.id,
                );
                await expect(
                  page.getByRole("heading", { name: "Sources and evidence" }),
                ).toBeVisible();
                const cited = linked.sources.filter(
                  (s: { firstCitation: boolean }) => s.firstCitation,
                );
                expect(cited).toHaveLength(1);
                expect(cited[0].host).toBe("docs.github.com");
                expect(
                  linked.sources.filter(
                    (s: { page: string }) => s.page === cited[0].page,
                  ).length,
                ).toBeGreaterThan(1);
                expect(linked.sources).toContainEqual(
                  expect.objectContaining({
                    role: "returned",
                    firstCitation: false,
                  }),
                );
                await expect(page.getByText(/1 cited page/)).toBeVisible();
              } finally {
                await worker();
              }
            },
            true,
          );
        } finally {
          await stop();
        }
      });
      return;
    }

    if (env.PEDICULE_SCHEDULE_TEST === "1") {
      test("live schedule delivers eight receipts with the browser closed and settles a canceled batch", async ({
        page,
        context,
      }, info) => {
        test.setTimeout(360_000);
        if (
          !env.PEDICULE_EVIDENCE_DIR ||
          !env.OPENAI_API_KEY ||
          !env.DATABASE_URL_UNPOOLED ||
          info.retry ||
          info.repeatEachIndex
        )
          throw new Error(
            "Run once with an isolated database, provider key and fresh evidence directory",
          );
        const directory = env.PEDICULE_EVIDENCE_DIR;
        const save = await evidence(directory);
        const stop = await startApi(revision);
        const client = context.request;
        try {
          await read(client, "/api/health/ready");
          await withSession(
            context,
            async ({ user }) => {
              await save("account", user);
              const question2 =
                "What is a static website? Answer in one short sentence.";
              const project = await setup(client, "live-provider", [
                comparisonQuestion,
                question2,
              ]);
              const { api, dashboard, projectId } = project;
              await save("project", project);
              execFileSync(
                "bun",
                ["--no-env-file", "tests/schedule-site.ts", projectId],
                {
                  cwd: new URL("../../packages/db/", import.meta.url),
                  env: {
                    PATH: env.PATH,
                    DATABASE_URL_UNPOOLED: env.DATABASE_URL_UNPOOLED,
                  },
                  stdio: "ignore",
                },
              );
              await expect(
                await client.patch(api, { headers, data: { scheduled: true } }),
              ).toBeOK();
              await page.goto(dashboard + "&view=providers");
              for (const label of ["GPT-5.4 nano", "GPT-5.4 mini", "India"])
                await checkBox(page, label).check();
              await page.getByText("Request settings", { exact: true }).click();
              for (const [name, value] of [
                ["Repeats", "2"],
                ["Input tokens", "2048"],
                ["Output tokens", "128"],
              ] as const)
                await page
                  .getByRole("spinbutton", { name, exact: true })
                  .fill(value);
              const [previewed] = await Promise.all([
                page.waitForResponse(baseURL + api + "/quotes"),
                button(page, "Preview check").click(),
              ]);
              const quote = await previewed.json();
              expect(quote).toMatchObject({
                eligible: 8,
                planned: 8,
                plan: {
                  repeats: 2,
                  funding: "customer",
                  targetIds: ["nano", "mini"],
                },
              });
              expect(quote.cost.total).toBe(10728);
              const dialog = page.getByRole("dialog", { name: "Review check" });
              await button(dialog, "Schedule").click();
              const due = new Date(Date.now() + 85000);
              due.setUTCSeconds(0, 0);
              await dialog.getByLabel("Time zone").fill("UTC");
              await dialog
                .getByLabel("Local time")
                .fill(due.toISOString().slice(11, 16));
              await expect(button(dialog, "Create schedule")).toBeEnabled();
              const [created] = await Promise.all([
                page.waitForResponse(
                  (r) =>
                    r.url() === baseURL + api + "/schedules" &&
                    r.request().method() === "POST",
                ),
                button(dialog, "Create schedule").click(),
              ]);
              expect(created.ok()).toBe(true);
              const schedule = await created.json();
              await save("schedule", schedule);
              expect(schedule.nextDueAt).toBe(due.toISOString());
              const patch = async (label: string) => {
                const [result] = await Promise.all([
                  page.waitForResponse(
                    (r) =>
                      r.url() === baseURL + api + "/schedules/" + schedule.id &&
                      r.request().method() === "PATCH",
                  ),
                  button(page, label).click(),
                ]);
                expect(result.ok()).toBe(true);
                return result.json();
              };
              expect((await patch("Pause")).status).toBe("paused");
              expect((await patch("Resume")).nextDueAt).toBe(due.toISOString());
              expect((await read(client, api + "/providers")).holds).toEqual(
                [],
              );
              await page.close();
              await new Promise((resolve) =>
                setTimeout(resolve, due.getTime() - Date.now() + 1500),
              );
              expect(await read(client, api + "/checks")).toHaveLength(0);
              const worker = await startWorker(revision, "e2e-" + randomUUID());
              try {
                await expect
                  .poll(
                    async () =>
                      (await read(client, api + "/schedules"))[0].occurrences
                        .length,
                    { timeout: 35000 },
                  )
                  .toBe(1);
                const occurrence = (await read(client, api + "/schedules"))[0]
                  .occurrences[0];
                expect(occurrence.status).toBe("started");
                expect(new Date(occurrence.dueAt).getTime()).toBe(
                  due.getTime(),
                );
                const path = api + "/checks/" + occurrence.checkId;
                const finish = async (url: string) => {
                  await expect
                    .poll(
                      async () =>
                        (await read(client, url + "/progress")).pending,
                      { timeout: 150000 },
                    )
                    .toBe(0);
                  return read(client, url + "/progress");
                };
                const progress = await finish(path);
                await save("progress", progress);
                expect(progress).toMatchObject({
                  planned: 8,
                  answered: 8,
                  failed: 0,
                  unknown: 0,
                  partial: false,
                  canceled: 0,
                });
                const rows = await read(client, path + "/comparison");
                await save("answers", rows);
                const receipts = [];
                const slots = new Set<string>();
                let cost = 0;
                for (const row of rows) {
                  expect([comparisonQuestion, question2]).toContain(
                    row.question,
                  );
                  slots.add(
                    row.question + "/" + row.route.id + "/" + row.repeat,
                  );
                  const receipt = await read(
                    client,
                    api + "/checks/" + row.id + "/receipt",
                  );
                  expect(receipt).toMatchObject({
                    id: row.receiptId,
                    status: "completed",
                    model: row.route.model,
                  });
                  expect(
                    receipt.output
                      .flatMap((part: Output) => part.content ?? [])
                      .map((part: ReceiptPart) => part.text)
                      .join(""),
                  ).toBe(row.answer.text);
                  cost += row.costMicros;
                  receipts.push(receipt);
                }
                await save("receipts", receipts);
                expect(new Set(receipts.map((r) => r.id)).size).toBe(8);
                expect(slots.size).toBe(8);
                expect(progress.spentMicros).toBe(cost);
                expect(cost).toBeLessThanOrEqual(quote.cost.total);
                const reopened = await context.newPage();
                await reopened.goto(
                  dashboard + "&view=checks&check=" + occurrence.checkId,
                );
                await expect(reopened.getByRole("article")).toHaveCount(8);
                await expect(
                  reopened.getByRole("region", { name: "Run progress" }),
                ).toContainText("8 answered");
                for (const width of [1360, 390]) {
                  await reopened.setViewportSize({ width, height: 900 });
                  expect(
                    await reopened.evaluate(
                      () => document.documentElement.scrollWidth,
                    ),
                  ).toBeLessThanOrEqual(width);
                  await writeFile(
                    join(directory, "schedule-" + width + ".png"),
                    await reopened.screenshot({ fullPage: true }),
                    { mode: 0o600, flag: "wx" },
                  );
                }
                await reopened.goto(dashboard + "&view=providers");
                await button(reopened, "Schedules").click();
                await button(reopened, "Cancel schedule").click();
                await button(reopened, "Confirm cancellation").click();
                await expect
                  .poll(
                    async () =>
                      (await read(client, api + "/schedules"))[0].status,
                  )
                  .toBe("canceled");
                const extra = await post(client, api + "/quotes", {
                  ...quote.plan,
                  targetIds: ["nano"],
                  repeats: 3,
                });
                expect(extra.cost.total).toBe(3420);
                const check = await post(client, api + "/checks", {
                  quoteId: extra.id,
                  setVersion: extra.setVersion,
                  requestKey: randomUUID(),
                });
                const second = api + "/checks/" + check.id;
                await expect
                  .poll(
                    async () =>
                      (await read(client, second + "/comparison")).some(
                        (r: { status: string }) => r.status === "waiting",
                      ),
                    { timeout: 25000, intervals: [100, 150] },
                  )
                  .toBe(true);
                const canceled = await post(client, second + "/cancel", {});
                expect(canceled.canceled).toBeGreaterThan(0);
                const partial = await finish(second);
                await save("partial", partial);
                expect(partial.answered).toBeGreaterThan(0);
                expect(partial.answered + partial.canceled).toBe(6);
                expect(partial.partial).toBe(true);
                const remaining = await read(client, second + "/comparison");
                await save("cancellation", remaining);
                for (const r of remaining.filter(
                  (r: { outcome: string }) => r.outcome === "canceled",
                ))
                  expect(r.receiptId).toBeNull();
                expect(await read(client, path + "/progress")).toEqual(
                  progress,
                );
                const [history] = await read(client, api + "/schedules");
                expect(history.occurrences).toHaveLength(1);
                expect(history.occurrences[0].progress).toEqual(progress);
                expect(
                  (await read(client, api + "/providers")).usage,
                ).toMatchObject({
                  spentMicros: cost + partial.spentMicros,
                  spentUnits: 8 + partial.answered,
                });
              } finally {
                await worker();
              }
            },
            true,
          );
        } finally {
          await stop();
        }
      });
      return;
    }
    if (env.PEDICULE_COMPARE_TEST === "1") {
      test("live comparison", async ({ context, page }, info) => {
        test.setTimeout(240_000);
        const directory = env.PEDICULE_EVIDENCE_DIR;
        if (
          !directory ||
          !env.OPENAI_API_KEY ||
          info.retry ||
          info.repeatEachIndex
        )
          throw new Error(
            "Run the comparison once with a provider key and a fresh evidence directory",
          );
        const save = await evidence(directory);
        const stop = await startApi(revision);
        try {
          await read(context.request, "/api/health/ready");
          await withSession(
            context,
            async ({ user }) => {
              await save("account", user);
              const project = await setup(
                context.request,
                "live-site",
                comparisonQuestion,
              );
              await save("project", project);
              const { api, dashboard } = project;
              const check = await queueComparison(page, api, dashboard);
              await save("comparison-request", check);
              const worker = await startWorker(revision, "e2e-" + randomUUID());
              try {
                await verifyComparison(page, api, check, save);
                for (const [name, width] of [
                  ["desktop", 1360],
                  ["mobile", 390],
                ] as const) {
                  await page.setViewportSize({ width, height: 900 });
                  await expect(page.getByRole("article")).toHaveCount(4);
                  expect(
                    await page.evaluate(
                      () => document.documentElement.scrollWidth,
                    ),
                  ).toBeLessThanOrEqual(width);
                  await writeFile(
                    join(directory, name + ".png"),
                    await page.screenshot({ fullPage: true }),
                    { mode: 0o600, flag: "wx" },
                  );
                }
              } finally {
                await worker();
              }
            },
            true,
          );
        } finally {
          await stop();
        }
      });
      return;
    }
    test("live measurement recovers after two worker stops and keeps onboarding separate", async ({
      context,
      page,
    }, info) => {
      test.setTimeout(300_000);
      if (!env.OPENAI_API_KEY || info.retry || info.repeatEachIndex) {
        throw new Error("Run the paid test once with a provider key");
      }
      const save = await evidence(env.PEDICULE_EVIDENCE_DIR);
      const stopApi = await startApi(revision);
      const queue = "e2e-" + randomUUID();
      let worker: Awaited<ReturnType<typeof startWorker>> | undefined;
      async function interrupt() {
        const stop = worker!;
        worker = undefined;
        await stop("SIGKILL");
      }
      try {
        const client = context.request;
        await read(client, "/api/health/ready");
        worker = await startWorker(revision, queue);
        await withSession(
          context,
          async ({ user }) => {
            await save("account", user);
            const project = await setup(client, "live-site", question);
            await save("project", project);
            const { api, dashboard, setId } = project;
            await expect
              .poll(
                async () =>
                  (await read(client, api + "/check-settings")).onboardingReady,
                { timeout: 45_000 },
              )
              .toBe(true);

            const measurement = await submit(
              page,
              api,
              await preview(page, api, dashboard, "search"),
            );
            await save("measurement-request", measurement);
            await page.close();
            const waiting = await waitForCheck(
              client,
              measurement,
              "waiting",
              save,
            );
            await interrupt();
            expect(waiting.receiptId).toBeTruthy();
            worker = await startWorker(revision, queue);
            const analyzing = await waitForCheck(
              client,
              measurement,
              "analyzing",
              save,
            );
            await interrupt();
            expect(analyzing.receiptId).toBe(waiting.receiptId);
            worker = await startWorker(revision, queue);
            const { detail: result } = await verifyResult(
              client,
              measurement,
              "measurement",
              save,
            );
            expect(result.receiptId).toBe(waiting.receiptId);
            expect(
              await read(client, api + "/answers/" + result.answer.id),
            ).toEqual(result.answer);
            const reopened = await context.newPage();
            await reopened.goto(measurement.url);
            await expect(
              reopened.getByRole("heading", { name: "Answer", exact: true }),
            ).toBeVisible();
            await reopened.reload();
            await expect(
              reopened.getByRole("status").filter({ hasText: "Completed" }),
            ).toBeVisible();
            const heading = reopened.getByRole("heading", {
              name: "Answer",
              exact: true,
            });
            expect(
              await heading.locator("..").locator("div").first().textContent(),
            ).toBe(result.answer.text);
            await expect(
              reopened.getByRole("link", { name: "Open provider receipt" }),
            ).toBeVisible();
            expect(
              await post(client, api + "/checks", measurement.input),
            ).toEqual({ id: measurement.id });
            expect(await read(client, api + "/checks")).toHaveLength(1);

            const onboarding = await submit(
              reopened,
              api,
              await preview(reopened, api, dashboard, "onboarding"),
            );
            await save("onboarding-request", onboarding);
            await waitForCheck(client, onboarding, "analyzing", save);
            const { detail: suggestions } = await verifyResult(
              client,
              onboarding,
              "onboarding",
              save,
            );
            await reviewSuggestions(
              reopened,
              api,
              setId,
              onboarding,
              suggestions.proposals.items,
            );
            expect(await read(client, api + "/checks")).toHaveLength(2);
            expect(
              (await read(client, api + "/providers")).usage,
            ).toMatchObject({
              spentMicros: result.costMicros + suggestions.costMicros,
              spentUnits: 2,
            });
            await reopened.goto(dashboard + "&view=checks");
            for (const name of ["Measurements (1)", "Onboarding (1)"]) {
              await expect(
                reopened.getByRole("heading", { name, exact: true }),
              ).toBeVisible();
            }
          },
          !!env.PEDICULE_EVIDENCE_DIR,
        );
      } finally {
        try {
          await worker?.();
        } finally {
          await stopApi();
        }
      }
    });
  });
}
