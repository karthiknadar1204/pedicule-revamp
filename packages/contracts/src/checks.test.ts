import { expect, test } from "bun:test";
import {
  canRunQuote,
  capture,
  checkInput,
  decision,
  directRequestBody,
  parseSuggestions,
  quoteInput,
  proposals,
} from "./index";

test("onboarding has one bounded generation independent of monitoring sets", () => {
  const setup = {
    purpose: "onboarding" as const,
    targetIds: ["nano"],
    markets: ["India"],
    language: "en",
    repeats: 1,
    inputTokens: 8192,
    outputTokens: 1800,
    retries: 0,
    judgment: false,
    rendering: false,
    connectionId: crypto.randomUUID(),
    funding: "customer" as const,
  };
  expect(quoteInput.parse(setup)).toEqual(setup);
  for (const fields of [
    { purpose: undefined },
    { setId: crypto.randomUUID() },
    { targetIds: ["nano", "mini"] },
    { markets: ["India", "Canada"] },
    { repeats: 2 },
    { retries: 1 },
    { outputTokens: 4096 },
    { judgment: true },
  ]) {
    expect(quoteInput.safeParse({ ...setup, ...fields }).success).toBe(false);
  }
  const request = {
    requestKey: crypto.randomUUID(),
    quoteId: crypto.randomUUID(),
    setVersion: null,
  };
  expect(checkInput.parse(request)).toEqual(request);
  expect(checkInput.safeParse({ ...request, model: "other" }).success).toBe(
    false,
  );
});
test("suggestions must be distinct and customer decisions must be explicit", () => {
  const item = {
    product: "Studio",
    buyer: "Designers",
    topic: "Portfolio",
    competitor: "",
    question: "How can I show my work?",
    evidence: "Publish a portfolio",
  };
  const input = {
    company: "Studio",
    description: "Design tools",
    items: [item, { ...item, question: "Which tools support static hosting?" }],
  };
  expect(proposals.parse(input)).toEqual(input);
  expect(proposals.safeParse({ ...input, items: [item, item] }).success).toBe(
    false,
  );
  expect(decision.safeParse({ company: false, accepted: [] }).success).toBe(
    true,
  );
  for (const indices of [[-1], [0, 0], [4]])
    expect(
      decision.safeParse({ company: true, accepted: indices }).success,
    ).toBe(false);
});

test("multi-question runs require complete coverage and bounded volume", () => {
  const plan = quoteInput.parse({
    setId: crypto.randomUUID(),
    targetIds: ["nano", "mini"],
    markets: ["India"],
    language: "en",
    connectionId: crypto.randomUUID(),
    funding: "customer",
    repeats: 3,
    retries: 0,
    judgment: false,
    rendering: false,
    inputTokens: 2048,
    outputTokens: 256,
  });
  expect(canRunQuote({ plan, planned: 6, eligible: 6 })).toBe(true);
  expect(canRunQuote({ plan, planned: 6, eligible: 5 })).toBe(false);
  expect(canRunQuote({ plan, planned: 12, eligible: 12 })).toBe(true);
  expect(canRunQuote({ plan, planned: 7, eligible: 7 })).toBe(false);
  expect(canRunQuote({ plan, planned: 1002, eligible: 1002 })).toBe(false);
  expect(
    canRunQuote({ plan: { ...plan, repeats: 14 }, planned: 28, eligible: 28 }),
  ).toBe(false);
  expect(
    canRunQuote({ plan: { ...plan, retries: 1 }, planned: 6, eligible: 6 }),
  ).toBe(false);
});
test("evidence preserves the difference between negative and unknown", () => {
  const report = {
    searchRan: true,
    queriesCaptured: null,
    citationsComplete: false,
    observedMarket: null,
    observedLogin: null,
    domains: ["example.org"],
  };
  expect(capture.parse(report)).toEqual(report);
  expect(
    capture.safeParse({ ...report, observedLogin: "anonymous" }).success,
  ).toBe(false);
});

test("topic drafts lock the topic, buyer and product to the selected IDs and enforce the output count", () => {
  const variation = {
    topicId: crypto.randomUUID(),
    buyerId: crypto.randomUUID(),
    productId: crypto.randomUUID(),
    count: 20,
  };
  const plan = quoteInput.parse({
    purpose: "onboarding",
    variation,
    targetIds: ["nano"],
    markets: ["India"],
    language: "en",
    repeats: 1,
    inputTokens: 8192,
    outputTokens: 3072,
    retries: 0,
    judgment: false,
    rendering: false,
    connectionId: crypto.randomUUID(),
    funding: "customer",
  });
  for (const count of [0, 21, 1.5])
    expect(
      quoteInput.safeParse({ ...plan, variation: { ...variation, count } })
        .success,
    ).toBe(false);
  expect(
    quoteInput.safeParse({
      ...plan,
      purpose: undefined,
      setId: crypto.randomUUID(),
    }).success,
  ).toBe(false);
  expect(quoteInput.safeParse({ ...plan, outputTokens: 1800 }).success).toBe(
    false,
  );
  const labels = {
    company: "Studio",
    buyer: "Artists",
    product: "Portfolio",
    topic: "Publishing",
  };
  const question = JSON.stringify(labels);
  const request = directRequestBody("openai", {
    purpose: "onboarding",
    variation,
    question,
    market: "India",
    model: "gpt-5.4-nano-2026-03-17",
    instructions: "Write concise questions.",
    outputTokens: 3072,
    search: false,
  });
  expect(request).toMatchObject({
    input: question,
    text: {
      format: {
        strict: true,
        name: "topic_variations",
        schema: { properties: { items: { minItems: 20, maxItems: 20 } } },
      },
    },
  });
  const draft = {
    specificity: "general",
    question: "How do I host a portfolio?",
  };
  const single = JSON.stringify({ items: [draft] });
  const one = { ...variation, count: 1 };
  expect(parseSuggestions(one, question, single)).toMatchObject({
    variation: one,
    company: labels.company,
    items: [
      {
        ...draft,
        topic: labels.topic,
        buyer: labels.buyer,
        product: labels.product,
      },
    ],
  });
  expect(() => parseSuggestions(variation, question, single)).toThrow();
  const duplicates = JSON.stringify({
    items: [draft, { ...draft, question: "how do I host a portfolio" }],
  });
  expect(
    parseSuggestions({ ...variation, count: 2 }, question, duplicates).items,
  ).toHaveLength(1);
  for (const extra of [
    { topic: "Other" },
    { specificity: "unknown" },
    { competitor: "Unrequested" },
  ]) {
    expect(() =>
      parseSuggestions(
        one,
        question,
        JSON.stringify({ items: [{ ...draft, ...extra }] }),
      ),
    ).toThrow();
  }
  expect(decision.safeParse({ company: false, accepted: [19] }).success).toBe(
    true,
  );
  expect(decision.safeParse({ company: false, accepted: [20] }).success).toBe(
    false,
  );
});
