import { expect, test } from "bun:test";
import { crawlPage, supportedFacts } from "./crawl";

test("only facts anchored in the page's own text or metadata can be used", () => {
  const url = "https://studio.example/";
  const feature = {
    kind: "feature" as const,
    value: "Batch exports",
    evidence: "Batch exports on Pro.",
    source: url,
  };
  const page = crawlPage.parse({
    url,
    title: "Studio",
    description: null,
    canonical: url,
    language: "en",
    purpose: "home",
    headings: [],
    subject: "Studio",
    text: feature.evidence,
    links: [],
    fingerprint: "a".repeat(64),
    facts: [
      feature,
      { ...feature, source: url + "pricing" },
      { ...feature, value: "Unlimited exports" },
      { ...feature, value: "Free", evidence: "Free for all customers." },
    ],
  });
  expect(supportedFacts(page)).toEqual([feature]);
});
