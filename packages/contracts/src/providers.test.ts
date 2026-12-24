import { expect, test } from "bun:test";
import {
  directRequestBody,
  verificationBody,
  matchesRoute,
  monitoringEndpoint,
  supportsTarget,
  fitsDirectInput,
  fitsInputLimit,
  connectionInput,
  providerConnection,
  quoteCost,
  quoteInput,
  reserveInput,
  rotateInput,
  versionInput,
  type ProviderConnection,
  type ProviderTarget,
  type QuoteInput,
} from "./index";

const plan: QuoteInput = {
  setId: crypto.randomUUID(),
  targetIds: ["nano", "mini"],
  markets: ["India", "Canada"],
  language: "en",
  repeats: 3,
  inputTokens: 1024,
  outputTokens: 129,
  retries: 2,
  judgment: true,
  rendering: true,
  funding: "customer",
  connectionId: crypto.randomUUID(),
};

const target: ProviderTarget = {
  id: "nano",
  assistant: "Research",
  channel: "api",
  supplier: "openai",
  model: "nano",
  login: "api-key",
  search: true,
  capabilityVersion: 1,
  markets: plan.markets,
  languages: [plan.language],
  disabledMarkets: [],
  capabilities: {
    text: true,
    inlineCitations: true,
    sources: true,
    queries: true,
    location: false,
  },
  unavailable: null,
  price: {
    id: "v1",
    currency: "USD",
    input: 200_000,
    output: 1_250_000,
    search: 93,
    observation: 500,
    judgment: 31,
    rendering: 9,
  },
};

test("quotes cap attempts and tokens and bind customer funding to one connection", () => {
  const connectionId = crypto.randomUUID();
  expect(quoteInput.parse(plan)).toEqual(plan);
  expect(quoteInput.parse({ ...plan, funding: undefined })).toEqual(plan);
  expect(
    quoteInput.safeParse({ ...plan, funding: "customer", connectionId })
      .success,
  ).toBe(true);
  for (const change of [
    { connectionId: undefined },
    { funding: "managed", connectionId },
    { funding: "trial" },
    { targetIds: [] },
    { targetIds: ["nano", "NANO"] },
    { targetIds: Array.from({ length: 1001 }, (_, i) => String(i)) },
    { targetConnections: {} },
    { targetConnections: { nano: crypto.randomUUID() } },
    { targetConnections: { other: crypto.randomUUID() } },
    { targetConnections: { mini: plan.connectionId } },
    { markets: ["India", " India "] },
    { markets: [] },
    { markets: Array.from({ length: 9 }, (_, index) => String(index)) },
    { repeats: 0 },
    { repeats: 14 },
    { retries: -1 },
    { retries: 3 },
    { inputTokens: 1023 },
    { inputTokens: 16_385 },
    { outputTokens: 127 },
    { outputTokens: 4097 },
    { outputTokens: 128.5 },
    { price: 0 },
  ])
    expect(quoteInput.safeParse({ ...plan, ...change }).success).toBe(false);
});

test("the estimate rounds each token fee up per observation and retries every enabled fee", () => {
  expect(quoteCost(target, plan, 3)).toEqual({
    input: 615,
    output: 486,
    search: 279,
    observation: 1500,
    judgment: 93,
    rendering: 27,
    retries: 6000,
    total: 9000,
  });
  expect(
    quoteCost(
      { ...target, search: false },
      { ...plan, retries: 0, judgment: false, rendering: false },
      1,
    ),
  ).toEqual({
    input: 205,
    output: 162,
    search: 0,
    observation: 500,
    judgment: 0,
    rendering: 0,
    retries: 0,
    total: 867,
  });
});

test("no eligible observations cost zero and unsafe charges are rejected", () => {
  const unsupported = { ...target, price: null, unavailable: "No fixed price" };
  expect(
    Object.values(quoteCost(unsupported, plan, 0)).every(
      (value) => value === 0,
    ),
  ).toBe(true);
  expect(() => quoteCost(unsupported, plan, 1)).toThrow();
  expect(() => quoteCost({ ...target, price: null }, plan, 1)).toThrow();
  for (const count of [
    -1,
    1.5,
    Number.MAX_SAFE_INTEGER,
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    expect(() => quoteCost(target, plan, count)).toThrow();
  }
  for (const input of [-1, 0.1, Number.MAX_SAFE_INTEGER + 1])
    expect(() =>
      quoteCost({ ...target, price: { ...target.price!, input } }, plan, 1),
    ).toThrow();
});

test("accepted observation counts require exact integers", () => {
  const requestKey = crypto.randomUUID();
  expect(reserveInput.parse({ requestKey, eligible: 18 })).toEqual({
    requestKey,
    eligible: 18,
  });
  for (const eligible of [0, -1, 1.5, "18", undefined])
    expect(reserveInput.safeParse({ requestKey, eligible }).success).toBe(
      false,
    );
});

test("credentials allow only printable non-space ASCII and cannot cross into public connection records", () => {
  const key = crypto.randomUUID();
  const supplier = "openai";
  expect(connectionInput.parse({ supplier, key })).toEqual({ supplier, key });
  expect(rotateInput.parse({ key, version: 1 })).toEqual({ key, version: 1 });
  for (const invalid of [
    "a".repeat(15),
    "a".repeat(513),
    " " + key,
    key + "\n",
    key + "é",
    key + "\0",
  ])
    expect(connectionInput.safeParse({ supplier, key: invalid }).success).toBe(
      false,
    );
  expect(rotateInput.safeParse({ version: 0, key }).success).toBe(false);
  expect(versionInput.safeParse({ version: 1, key }).success).toBe(false);
  const record: ProviderConnection = {
    id: crypto.randomUUID(),
    projectId: crypto.randomUUID(),
    ownerId: "owner",
    supplier,
    version: 1,
    masked: "••••" + key.slice(-4),
    status: "unverified",
    verifiedModels: [],
    updatedAt: new Date().toISOString(),
  };
  expect(providerConnection.parse(record)).toEqual(record);
  expect(providerConnection.safeParse({ ...record, key }).success).toBe(false);
});

test("direct request sizing includes UTF-8, JSON escaping, search tools and output schemas", () => {
  const prompt = {
    purpose: "measurement",
    question: 'Is "é" supported?\nWhat about नमस्ते?',
    instructions: "Answer for India.",
    market: "India",
    model: "gpt-5.4-nano-2026-03-17",
    outputTokens: 1024,
    search: false,
  } as const;
  const cases = [
    ["openai", prompt],
    ["openai", { ...prompt, search: true }],
    ["openai", { ...prompt, purpose: "onboarding" }],
    ["openai", { ...prompt, purpose: "assessment" }],
    ["google", prompt],
    ["anthropic", prompt],
    ["perplexity", prompt],
    ["openrouter", { ...prompt, model: "openai/gpt-5.4-mini" }],
  ] as const;
  for (const [supplier, input] of cases) {
    const body = directRequestBody(supplier, input);
    expect(body).not.toBeNull();
    const encoded = JSON.stringify(body);
    const limit = new TextEncoder().encode(encoded).length + 64;
    expect(fitsInputLimit(encoded, limit)).toBe(true);
    expect(fitsDirectInput(supplier, input, limit)).toBe(true);
    expect(fitsInputLimit(encoded, limit - 1)).toBe(false);
    expect(fitsDirectInput(supplier, input, limit - 1)).toBe(false);
  }
  expect(
    fitsDirectInput(
      "openai",
      { ...prompt, search: true, market: "Unknown" },
      8192,
    ),
  ).toBe(false);
});

test("search, structured outputs and model verification follow the chosen provider protocol", () => {
  const input = {
    purpose: "measurement",
    model: "openai/gpt-5.4-mini",
    instructions: "Answer for India.",
    market: "India",
    question: "Which tools track expenses?",
    outputTokens: 512,
    search: false,
  } as const;
  for (const [supplier, model, tool] of [
    ["google", "gemini-3.1-flash-lite", { google_search: {} }],
    [
      "anthropic",
      "claude-haiku-4-5-20251001",
      { name: "web_search", max_uses: 1 },
    ],
    ["perplexity", "perplexity/sonar", { type: "web_search" }],
    ["concentrate", input.model, { type: "web_search_preview" }],
    ["merge", input.model, { type: "web_search_preview" }],
    [
      "openrouter",
      "anthropic/claude-haiku-4.5",
      { name: "web_search", max_uses: 1 },
    ],
  ] as const) {
    expect(
      directRequestBody(supplier, { ...input, model, search: true }),
    ).toMatchObject({ tools: [tool] });
    expect(directRequestBody(supplier, { ...input, model })).not.toHaveProperty(
      "tools",
    );
    expect(verificationBody(supplier, model, true)).toMatchObject({
      tools: [tool],
    });
  }
  for (const purpose of ["assessment", "onboarding"] as const) {
    expect(
      directRequestBody("google", {
        ...input,
        model: "gemini-3.1-flash-lite",
        purpose,
      }),
    ).toMatchObject({
      generationConfig: {
        responseMimeType: "application/json",
        responseJsonSchema: { type: "object" },
      },
    });
    expect(
      directRequestBody("anthropic", {
        ...input,
        model: "claude-haiku-4-5-20251001",
        purpose,
      }),
    ).toMatchObject({
      output_config: {
        format: { type: "json_schema", schema: { type: "object" } },
      },
    });
    for (const supplier of [
      "perplexity",
      "openrouter",
      "concentrate",
      "merge",
    ] as const)
      expect(directRequestBody(supplier, { ...input, purpose })).toBeNull();
  }
  expect(
    verificationBody("openai", "gpt-5.4-nano-2026-03-17", false),
  ).toMatchObject({ store: false, max_output_tokens: 64 });
  expect(
    directRequestBody("openrouter", { ...input, search: true }),
  ).toBeNull();
  expect(
    directRequestBody("openrouter", { ...input, model: "openrouter/auto" }),
  ).toBeNull();
  expect(
    directRequestBody("openrouter", {
      ...input,
      model: "google/gemini-3.1-flash-lite",
    }),
  ).toMatchObject({
    provider: { only: ["google-vertex"], allow_fallbacks: false },
  });
  const request = directRequestBody("openrouter", input);
  expect(request).not.toHaveProperty("provider.max_price");
  expect(request).toMatchObject({
    max_tokens: 512,
    provider: {
      only: ["openai"],
      allow_fallbacks: false,
      require_parameters: true,
    },
  });
});

test("a routed model needs separate proof of web search on the same supplier", () => {
  const model = "anthropic/claude-haiku-4-5";
  const route = {
    ...target,
    channel: "router",
    supplier: "merge",
    model,
  } as const;
  const key = {
    status: "verified" as const,
    supplier: route.supplier,
    verifiedModels: [model],
  };
  expect(supportsTarget(key, { ...route, search: false })).toBe(true);
  expect(supportsTarget(key, route)).toBe(false);
  key.verifiedModels.push("search:" + model);
  expect(supportsTarget(key, route)).toBe(true);
  expect(supportsTarget(key, { ...route, supplier: "concentrate" })).toBe(
    false,
  );
  expect(supportsTarget({ ...key, status: "revoked" }, route)).toBe(false);
  const secret = crypto.randomUUID();
  for (const [supplier, host] of [
    ["merge", "api-gateway.merge.dev"],
    ["concentrate", "api.concentrate.ai"],
  ] as const) {
    const endpoint = monitoringEndpoint(supplier, model, secret)!;
    expect(new URL(endpoint.url).hostname).toBe(host);
    expect(endpoint.url).not.toContain(secret);
    expect(endpoint.headers["anthropic-version"]).toBe("2023-06-01");
    expect(monitoringEndpoint(supplier, "other", secret)).toBeNull();
  }
});

test("receipts accept known model versions without allowing a different model or provider", () => {
  const router = {
    supplier: "openrouter",
    model: "anthropic/claude-haiku-4.5",
  } as const;
  expect(matchesRoute(router, "claude-haiku-4-5-20251001")).toBe(true);
  expect(matchesRoute(router, "anthropic/claude-haiku-4-5")).toBe(true);
  expect(matchesRoute(router, "other/claude-haiku-4.5")).toBe(false);
  expect(matchesRoute(router, "claude-sonnet-4-6")).toBe(false);
  const gpt = { supplier: "merge", model: "openai/gpt-5.4-mini" } as const;
  expect(matchesRoute(gpt, "gpt-5.4-mini-2026-03-17")).toBe(true);
  expect(matchesRoute(gpt, "gpt-5.4-mini-unknown")).toBe(false);
  expect(matchesRoute(gpt, "gpt-5.4-nano-2026-03-17")).toBe(false);
});
