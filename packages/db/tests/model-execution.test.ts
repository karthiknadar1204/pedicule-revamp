import { createHash } from "node:crypto";
import { expect, test } from "bun:test";
import {
  automationModels,
  defaultAutomationModel,
  defaultUtilityModel,
  directRequestBody,
  responseOutput,
  routerModel,
  searchCount,
  type ModelRoute,
} from "@repo/contracts";
import {
  requestFingerprints,
  executeModel,
  modelRequest,
  modelResponse,
} from "../src/model-execution";

const openai = defaultAutomationModel;
const claude = { supplier: "anthropic", model: "claude-sonnet-4-6" } as const;
const gemini = { supplier: "google", model: "gemini-3.1-flash-lite" } as const;
const router = { supplier: "openrouter", model: routerModel } as const;
const now = 1_800_000_000;
const prompt = {
  instructions: "Summarize the supplied material.",
  input: "Packaging and shipping",
  max_output_tokens: 512,
};

test("onboarding and assessment schemas reach every supported model synchronously", () => {
  for (const purpose of ["onboarding", "assessment"] as const) {
    const task = directRequestBody("openai", {
      purpose,
      instructions: prompt.instructions,
      question: prompt.input,
      model: defaultUtilityModel.model,
      market: "Canada",
      search: false,
      outputTokens: 512,
    });
    const encoded = JSON.stringify(task);
    for (const model of automationModels) {
      const payload = modelRequest(model, encoded);
      expect(payload).not.toHaveProperty("background");
      expect(payload.store).not.toBe(true);
      expect(JSON.stringify(payload)).toContain(
        purpose === "onboarding" ? "company" : "recommended",
      );
      if (model.supplier === "google")
        expect(payload).toHaveProperty("generationConfig.responseJsonSchema");
      else if (model.supplier === "anthropic")
        expect(payload).toHaveProperty("output_config.format.schema");
      else if (model.supplier === "openrouter")
        expect(payload).toHaveProperty("response_format.json_schema.schema");
      else
        expect(payload).toMatchObject({
          model: model.model,
          text: { format: { type: "json_schema" } },
        });
    }
  }
});

test("visual review supports embedded images only, with explicit search capabilities", () => {
  const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const visual = (route: ModelRoute, url: string) =>
    modelRequest(
      route,
      JSON.stringify({
        ...prompt,
        input: [
          {
            role: "user",
            content: [
              { type: "input_text", text: prompt.input },
              { type: "input_image", image_url: url },
            ],
          },
        ],
      }),
    );
  const search = JSON.stringify({ ...prompt, tools: [{ type: "web_search" }] });
  for (const model of automationModels) {
    expect(
      JSON.stringify(visual(model, "data:image/png;base64," + png)),
    ).toContain(png);
    expect(() => visual(model, "https://example.org/photo.jpg")).toThrow();
    if (model.search)
      expect(JSON.stringify(modelRequest(model, search))).toMatch(
        /googleSearch|web_search/,
      );
    else expect(() => modelRequest(model, search)).toThrow();
  }
  expect(modelRequest(router, JSON.stringify(prompt))).toMatchObject({
    provider: {
      only: ["openai"],
      allow_fallbacks: false,
      require_parameters: true,
    },
  });
});

test("search evidence, query counts and token categories survive Claude and Gemini normalization", () => {
  const url = "https://example.com/source";
  const text = "Shipping details";
  const a = modelResponse(
    claude,
    {
      id: "msg_1",
      model: claude.model,
      type: "message",
      role: "assistant",
      stop_reason: "end_turn",
      usage: {
        input_tokens: 70,
        cache_read_input_tokens: 30,
        output_tokens: 10,
        server_tool_use: { web_search_requests: 1 },
      },
      content: [
        {
          type: "server_tool_use",
          name: "web_search",
          id: "tool_1",
          input: { query: "shipping" },
        },
        {
          type: "web_search_tool_result",
          tool_use_id: "tool_1",
          content: [{ url }],
        },
        {
          type: "text",
          text,
          citations: [
            { type: "web_search_result_location", url, title: "Terms" },
          ],
        },
      ],
    },
    now,
  );
  const b = modelResponse(
    gemini,
    {
      responseId: "r-2",
      modelVersion: gemini.model,
      usageMetadata: {
        promptTokenCount: 95,
        toolUsePromptTokenCount: 5,
        totalTokenCount: 110,
        cachedContentTokenCount: 30,
      },
      candidates: [
        {
          finishReason: "STOP",
          content: { parts: [{ thought: true, text: "hidden" }, { text }] },
          groundingMetadata: {
            webSearchQueries: ["shipping", "rules"],
            groundingChunks: [{ web: { uri: url, title: "Terms" } }],
            groundingSupports: [
              { segment: { text }, groundingChunkIndices: [0] },
            ],
          },
        },
      ],
    },
    now,
  );
  expect(searchCount(a)).toBe(1);
  expect(searchCount(b)).toBe(2);
  for (const result of [a, b]) {
    expect(result.usage).toEqual({
      input_tokens: 100,
      output_tokens: 10,
      total_tokens: 110,
      input_tokens_details: { cached_tokens: 30 },
    });
    expect(responseOutput(result)).toMatchObject({
      text,
      citations: [{ url }],
      searches: [{ urls: [url] }],
    });
  }
});

test("routed charges and refusal receipts stay distinct from valid content", () => {
  const result = modelResponse(
    router,
    {
      object: "chat.completion",
      model: router.model,
      id: "gen-1",
      usage: {
        cost: 0.005,
        prompt_tokens: 100,
        completion_tokens: 20,
        total_tokens: 120,
      },
      choices: [
        {
          finish_reason: "content_filter",
          message: { role: "assistant", content: "discard" },
        },
      ],
    },
    now,
  );
  expect(result.usage.billed_micros).toBe(5000);
  expect(responseOutput(result)).toEqual({ refused: true });
  expect(result.output).toHaveLength(0);
  const receipt = {
    object: "response",
    model: openai.model,
    id: "resp_a",
    status: "incomplete",
    incomplete_details: { reason: "max_output_tokens" },
    output: [],
    usage: {
      input_tokens: 100,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens: 4,
      total_tokens: 104,
    },
  };
  expect(responseOutput(modelResponse(openai, receipt, now))).toEqual({
    error: "OUTPUT_LIMIT",
  });
  const merged = modelResponse(
    { supplier: "merge", model: routerModel },
    {
      ...receipt,
      usage: { ...receipt.usage, cost: 0.005 },
      routing: { merge_fee_usd: 0.00025 },
    },
    now,
  );
  expect(merged.usage.billed_micros).toBe(5250);
  expect(merged.model).toBe(routerModel);
  expect(merged.upstream_model).toBe(openai.model);
  expect(() => modelResponse(defaultUtilityModel, receipt, now)).toThrow();
  expect(() =>
    modelResponse(
      openai,
      { ...receipt, usage: { ...receipt.usage, total_tokens: 99 } },
      now,
    ),
  ).toThrow();
});

test("malformed payloads fail before dispatch without exposing the input", async () => {
  const body = "unserializable-private-data";
  await expect(
    executeModel(
      openai,
      crypto.randomUUID(),
      crypto.randomUUID(),
      body,
      AbortSignal.abort(),
    ),
  ).rejects.toThrow(/^Model request could not be confirmed$/);
});

test("research and preview checkpoints recognize responses saved before model selection", () => {
  const req = {
    store: false,
    reasoning: { effort: "none" },
    input: "Review this page",
  };
  for (const prefix of ["site_profile\n", ""]) {
    const hash = (body: object) =>
      createHash("sha256")
        .update(prefix + JSON.stringify(body))
        .digest("hex");
    expect(requestFingerprints(prefix, JSON.stringify(req))).toEqual({
      current: hash(req),
      legacy: hash({ model: "gpt-5.4-mini-2026-03-17", ...req }),
    });
  }
});
