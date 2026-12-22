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
