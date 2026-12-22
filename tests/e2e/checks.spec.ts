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
import { baseURL, startApi, startWorker, withSession } from "./api.js";

const headers = { Origin: baseURL };
const revision = "e2e-checks";
const question =
  "What is GitHub Pages? Search the web, cite GitHub's official documentation, and answer in two sentences.";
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

async function setup(client: APIRequestContext, live: boolean) {
  const targetUrl = live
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
    aliases: [],
    exclusions: [],
    confirmed: true,
    evidence: "Official documentation",
  });
  const prompt = await post(client, api + "/prompts", {
    text: question,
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
  const set = await post(client, api + "/prompt-sets", {});
  expect(set.count).toBe(1);
  return { workspace, projectId: project.id, api, dashboard, setId: set.id };
}

async function preview(
  page: Page,
  api: string,
  dashboard: string,
  onboarding: boolean,
) {
  await page.goto(dashboard + "&view=providers");
  if (onboarding) {
    await button(page, "Onboarding suggestions").click();
    await page
      .getByRole("combobox", { name: "Market", exact: true })
      .selectOption({ label: "India" });
  } else {
    await page.locator('input[name="target"][value="nano-search"]').check();
    await checkBox(page, "India").check();
  }
  const [response] = await Promise.all([
    page.waitForResponse(baseURL + api + "/quotes"),
    button(page, "Preview quote").click(),
  ]);
  expect(response.ok()).toBe(true);
  const quote = await response.json();
  expect(quote).toMatchObject({
    planned: 1,
    eligible: 1,
    currency: "USD",
    plan: {
      targetIds: [onboarding ? "nano" : "nano-search"],
      markets: ["India"],
      repeats: 1,
      retries: 0,
      funding: "trial",
      judgment: false,
      rendering: false,
    },
  });
  expect(quote.cost.total).toBeGreaterThan(0);
  expect(quote.cost.total).toBeLessThanOrEqual(100_000);
  expect(quote.setVersion).toBe(onboarding ? null : 1);
  const dialog = page.getByRole("dialog", { name: "Review quote" });
  await expect(dialog).toBeVisible();
  return {
    quote,
    approval: checkBox(dialog, "Approve paid request"),
    run: button(
      dialog,
      onboarding ? "Generate paid suggestions" : "Run paid check",
    ),
  };
}

async function submit(
  page: Page,
  api: string,
  selection: Awaited<ReturnType<typeof preview>>,
) {
  const { quote, approval, run } = selection;
  await expect(approval).not.toBeChecked();
  await expect(run).toBeDisabled();
  await approval.check();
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

test("the paid action is unavailable until a supplier is enabled", async ({
  page,
}) => {
  const stop = await startApi(revision);
  try {
    await withSession(page.context(), async () => {
      const { api, dashboard } = await setup(page.request, false);
      const { quote, approval, run } = await preview(
        page,
        api,
        dashboard,
        false,
      );
      await expect(approval).toBeDisabled();
      await expect(run).toBeDisabled();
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
        code: "PROVIDER_UNAVAILABLE",
      });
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
  const stop = await startApi(revision, undefined, true);
  try {
    await withSession(context, async () => {
      const client = context.request;
      const { api, dashboard, workspace, projectId } = await setup(
        client,
        false,
      );
      const selection = await preview(page, api, dashboard, false);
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
        repeats: 2,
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
      await expect(reopened.getByText(question, { exact: true })).toBeVisible();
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

async function limitTrial(
  client: APIRequestContext,
  api: string,
  limitUnits: 1 | 2,
) {
  await expect(
    await client.patch(api + "/budgets", {
      headers,
      data: { funding: "trial", limitMicros: 100_000, limitUnits },
    }),
  ).toBeOK();
}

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
        const budget = await read(
          client,
          check.path.split("/checks/")[0] + "/budgets",
        );
        expect(budget).toContainEqual(
          expect.objectContaining({
            funding: "trial",
            heldMicros: 0,
            heldUnits: 0,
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
  purpose: "measurement" | "onboarding",
  save: Save,
) {
  const receipt = await read(client, check.path + "/receipt");
  await save(purpose, receipt);
  const detail = await waitForCheck(client, check, "completed", save);
  await save(purpose + "-detail", detail);
  expect(receipt.status).toBe("completed");
  expect(detail).toMatchObject({
    purpose,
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
  expect(calls).toBe(purpose === "measurement" ? 1 : 0);
  const {
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    input_tokens_details: { cached_tokens: cachedTokens },
  } = receipt.usage;
  const cost =
    Math.ceil(
      ((inputTokens - cachedTokens) * 200_000 +
        cachedTokens * 20_000 +
        outputTokens * 1_250_000) /
        1_000_000,
    ) +
    10_000 * calls;
  expect(detail.costMicros).toBe(cost);
  expect(cost).toBeLessThanOrEqual(detail.maximumMicros);
  if (purpose === "onboarding") {
    expect(detail.observationId).toBeNull();
    expect(detail.proposals).toEqual(JSON.parse(original));
  } else {
    expect(detail.question).toBe(question);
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
  return detail;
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

if (env.PEDICULE_LIVE_TEST === "1") {
  test.use({ trace: "off" });
  test.describe("paid provider", () => {
    test.describe.configure({ retries: 0 });
    test("live measurement recovers after two worker stops and keeps onboarding separate", async ({
      context,
      page,
    }, info) => {
      test.setTimeout(300_000);
      if (!env.OPENAI_API_KEY || info.retry || info.repeatEachIndex) {
        throw new Error("Run the paid test once with a provider key");
      }
      const save = await evidence(env.PEDICULE_EVIDENCE_DIR);
      const stopApi = await startApi(revision, undefined, true);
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
            const project = await setup(client, true);
            await save("project", project);
            const { api, dashboard, setId } = project;
            await limitTrial(client, api, 1);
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
              await preview(page, api, dashboard, false),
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
            const result = await verifyResult(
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

            await limitTrial(client, api, 2);
            const onboarding = await submit(
              reopened,
              api,
              await preview(reopened, api, dashboard, true),
            );
            await save("onboarding-request", onboarding);
            await waitForCheck(client, onboarding, "analyzing", save);
            const suggestions = await verifyResult(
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
            expect(await read(client, api + "/budgets")).toContainEqual(
              expect.objectContaining({
                funding: "trial",
                spentMicros: result.costMicros + suggestions.costMicros,
                heldMicros: 0,
                spentUnits: 2,
                heldUnits: 0,
              }),
            );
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
