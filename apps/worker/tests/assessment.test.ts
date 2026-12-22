import { expect, test } from "bun:test";
import { assessmentModel, extractMentions } from "@repo/contracts";
import { assessmentEvidence, parseAssessment } from "../src/assessment";

const text = "I recommend Acme. Nimbus is also available.";
const items = extractMentions(text, [
  { name: "Acme Hosting", aliases: ["Acme"], exclusions: [] },
  { name: "Nimbus", aliases: [], exclusions: [] },
]).map(({ name, quote, recommended }) => ({
  name,
  matched: quote,
  excerpt: text,
  recommended,
}));
const question = JSON.stringify({ items });

const acme = {
  name: "Acme Hosting",
  tone: "positive",
  recommended: true,
  excerpt: "I recommend Acme.",
} as const;

test("assessment keeps valid alias evidence and rejects unsupported judgments", () => {
  const nimbus = {
    name: "Nimbus",
    tone: "neutral",
    recommended: null,
    excerpt: "Nimbus is also available.",
  };
  for (const invalid of [
    { recommended: true },
    { excerpt: "Nimbus is the best." },
    { excerpt: acme.excerpt },
    { name: "Another company" },
    { tone: "unclassified" },
  ]) {
    const result = JSON.stringify({ items: [{ ...nimbus, ...invalid }, acme] });
    expect(parseAssessment(result, question, assessmentModel)).toEqual([
      { ...acme, model: assessmentModel },
      {
        name: "Nimbus",
        tone: "unknown",
        recommended: null,
        excerpt: null,
        model: assessmentModel,
      },
    ]);
  }
});

test("malformed output, duplicate names and oversized evidence fail closed", () => {
  for (const result of ["{", JSON.stringify({ items: [acme, acme] })]) {
    expect(
      parseAssessment(result, question, assessmentModel).map((r) => r.tone),
    ).toEqual(["unknown", "unknown"]);
  }
  const tooMany = Array.from({ length: 9 }, (_, i) => ({
    ...items[0],
    name: "Acme " + i,
  }));
  for (const invalid of [
    [items[0], items[0]],
    tooMany,
    [{ ...items[0], matched: "Missing" }],
  ]) {
    expect(assessmentEvidence(JSON.stringify({ items: invalid }))).toEqual([]);
  }
});

test("semantic recommendations need the exact supporting passage and a confirmed name", () => {
  const excerpt = "Nimbus is a good choice for static websites.";
  const source = JSON.stringify({
    items: [
      {
        name: "Nimbus",
        matched: "Nimbus",
        excerpt,
        recommended: null,
        infer: true,
      },
    ],
  });
  const data = {
    name: "Nimbus",
    excerpt,
    tone: "positive",
    recommended: true,
  } as const;
  const classify = (evidence: string) =>
    parseAssessment(
      JSON.stringify({ items: [{ ...data, excerpt: evidence }] }),
      source,
      assessmentModel,
    )[0];
  expect(classify(excerpt)).toEqual({ ...data, model: assessmentModel });
  for (const unsupported of [
    "Nimbus",
    "a good choice for static websites.",
    "Nimbus is the best.",
  ])
    expect(classify(unsupported)).toMatchObject({
      tone: "unknown",
      recommended: null,
      excerpt: null,
    });
});

test("the response can use the casing of the exact printed name while retaining the canonical brand", () => {
  const excerpt = "Try PhotoRoom for a batch of photos.";
  const evidence = {
    name: "Photoroom",
    matched: "PhotoRoom",
    excerpt,
    infer: true,
  };
  const question = JSON.stringify({ items: [evidence] });
  const result = {
    name: "PhotoRoom",
    tone: "positive",
    recommended: true,
    excerpt,
  } as const;
  expect(
    parseAssessment(
      JSON.stringify({ items: [result] }),
      question,
      assessmentModel,
    ),
  ).toEqual([{ ...result, name: "Photoroom", model: assessmentModel }]);
  expect(
    parseAssessment(
      JSON.stringify({
        items: [{ ...result, excerpt: "Try Photoroom for a batch of photos." }],
      }),
      question,
      assessmentModel,
    )[0]?.tone,
  ).toBe("unknown");
});
