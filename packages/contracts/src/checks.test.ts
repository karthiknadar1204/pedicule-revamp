import { expect, test } from "bun:test";
import { checkInput, decision, quoteInput, proposals } from "./index";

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
    funding: "trial" as const,
  };
  expect(quoteInput.parse(setup)).toEqual(setup);
  for (const fields of [
    { purpose: undefined },
    { setId: crypto.randomUUID() },
    { targetIds: ["nano-search"] },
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
