import { expect, test } from "bun:test";
import {
  budgetInput,
  directRequestBody,
  fitsDirectInput,
  fitsInputLimit,
  connectionInput,
  providerConnection,
  quoteCost,
  quoteInput,
  reserveInput,
  rotateInput,
  versionInput,
  type BudgetInput,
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
  funding: "trial",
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
  expect(
    quoteInput.safeParse({ ...plan, funding: "customer", connectionId })
      .success,
  ).toBe(true);
  for (const change of [
    { connectionId },
    { funding: "managed", connectionId },
    { funding: "customer" },
    { targetIds: [] },
    { targetIds: ["nano", "NANO"] },
    { targetIds: ["a", "b", "c", "d", "e"] },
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

test("the spending ceiling rounds each token fee up per observation and retries every enabled fee", () => {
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

test("budget caps and accepted observation counts require exact integers", () => {
  const budget: BudgetInput = {
    funding: "customer",
    limitMicros: 10_000_000_000,
    limitUnits: 100_000,
  };
  expect(budgetInput.parse(budget)).toEqual(budget);
  expect(
    budgetInput.safeParse({ ...budget, limitMicros: 0, limitUnits: 0 }).success,
  ).toBe(true);
  for (const change of [
    { limitMicros: -1 },
    { limitMicros: 0.1 },
    { limitMicros: 10_000_000_001 },
    { limitUnits: 100_001 },
    { limitUnits: 0.5 },
    { spentMicros: 0 },
  ])
    expect(budgetInput.safeParse({ ...budget, ...change }).success).toBe(false);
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

test("customer measurements keep search off and OpenRouter pinned to a single priced model", () => {
  const input = {
    purpose: "measurement",
    model: "openai/gpt-5.4-mini",
    instructions: "Answer for India.",
    market: "India",
    question: "Which tools track expenses?",
    outputTokens: 512,
    search: false,
  } as const;
  for (const supplier of [
    "google",
    "anthropic",
    "perplexity",
    "openrouter",
  ] as const) {
    expect(directRequestBody(supplier, { ...input, search: true })).toBeNull();
    expect(
      directRequestBody(supplier, { ...input, purpose: "assessment" }),
    ).toBeNull();
    expect(
      directRequestBody(supplier, { ...input, purpose: "onboarding" }),
    ).toBeNull();
  }
  expect(
    directRequestBody("openrouter", { ...input, model: "openrouter/auto" }),
  ).toBeNull();
  expect(directRequestBody("openrouter", input)).toMatchObject({
    max_tokens: 512,
    provider: {
      only: ["openai"],
      allow_fallbacks: false,
      require_parameters: true,
      max_price: { prompt: "0.75", completion: "4.5", request: "0" },
    },
  });
});
