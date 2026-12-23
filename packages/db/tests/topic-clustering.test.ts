import { expect, test } from "bun:test";
import type { KeywordResearch, OpportunityQuestion } from "@repo/contracts";
import { clusterTopics } from "../src/topic-clustering";

function question(text: string, id: number): OpportunityQuestion {
  return {
    id: String(id),
    text,
    topic: "Product photo editing",
    intent: "Purchase",
    targetUrl: null,
    answers: 0,
    misses: 0,
    targets: 0,
    lostCitations: 0,
    recommended: [],
    comparisons: [],
    observationIds: [],
    markets: [],
  };
}

function search(
  keyword: string,
  ...paths: string[]
): KeywordResearch["keywords"][number] {
  return {
    keyword,
    source: "Keyword idea",
    intent: null,
    volume: null,
    difficulty: null,
    position: null,
    checkedAt: null,
    history: [],
    results: paths.map((path, i) => ({
      position: i + 1,
      domain: "example.org",
      title: path,
      url: "https://example.org/" + path,
    })),
  };
}

test("listing questions share a topic while batch editing, background removal and lifestyle photography stay separate", () => {
  const questions = [
    "What are the best affordable AI tools for editing a batch of product photos for a small business in India?",
    "Which AI photo editors help online sellers turn phone photos into clean product listings?",
    "Which AI photo editors can make marketplace listing images look consistent without changing the product colour?",
    "Which tools can remove a product photo background and add a natural shadow for my online store?",
    "What tools can help me turn a plain product shot into a realistic lifestyle photo for a shop listing?",
    "Is Studio AI Photo Editor at studio.example a good choice for creating product listing images?",
  ].map(question);
  const keywords = [
    "product photo background",
    "product listing images",
    "marketplace listing images",
    "ai powered photo editor",
    "photo editor ai",
    "ai photo editor",
    "ai editor photo",
    "product photo editing",
    "product shot",
  ].map((x) => search(x));
  const result = clusterTopics(questions, keywords);
  expect(result).toHaveLength(5);
  const listing = result.find((t) => t.title === "Product listing images")!;
  expect(listing.questions.map((q) => q.id).sort()).toEqual(["1", "2", "5"]);
  expect(listing.keywords.map((k) => k.keyword)).toEqual([
    "marketplace listing images",
    "product listing images",
    "product photo editing",
  ]);
  expect(
    result.find((t) => t.questions.some((q) => q.id === "0"))?.keywords,
  ).toEqual([]);
  expect(
    result
      .find((t) => t.questions.some((q) => q.id === "3"))
      ?.keywords.map((k) => k.keyword),
  ).toEqual(["product photo background"]);
  expect(
    result.find((t) => t.title === "AI photo editor")?.keywords,
  ).toHaveLength(4);
  expect(result.flatMap((t) => t.keywords)).toHaveLength(keywords.length);
  expect(
    clusterTopics([...questions].reverse(), [...keywords].reverse()),
  ).toEqual(result);
  const updated = clusterTopics(
    questions,
    keywords.map((k) => ({ ...k, volume: 9000 })),
  );
  const identity = ({ id, title }: (typeof result)[number]) => ({ id, title });
  expect(updated.map(identity)).toEqual(result.map(identity));
});

test("overlapping search results group alternate names without merging every page on the same host", () => {
  const terms = [
    search("newsletter campaigns", "newsletter", "email", "editor"),
    search(
      "outbound marketing",
      "newsletter?utm_source=feed",
      "email#delivery",
      "sales",
    ),
    search("lead discovery", "sales", "customer"),
    search("customer onboarding", "welcome", "overview"),
  ];
  const result = clusterTopics([], terms);
  expect(result).toHaveLength(3);
  expect(
    result.find((t) => t.keywords.length === 2)?.keywords.map((k) => k.keyword),
  ).toEqual(["newsletter campaigns", "outbound marketing"]);
});

test("repeated inputs emit each keyword and question ID once, preserving distinct evidence for similar questions", () => {
  const first = question("How do I remove image backgrounds?", 1);
  const second = question("Which tools remove photo backgrounds?", 2);
  const keywords = [
    search("Background removal"),
    search(" background    REMOVAL "),
    search(" "),
  ];
  const result = clusterTopics([first, second, first], keywords);
  expect(result).toHaveLength(1);
  expect(result[0]?.questions).toHaveLength(2);
  expect(result[0]?.keywords).toHaveLength(1);
  expect(clusterTopics([], [])).toEqual([]);
});

test("tutorial and guide searches share a brief while a separate product search keeps its intent", () => {
  const groups = clusterTopics(
    [],
    [
      "invoice export guide",
      "invoice export tutorials",
      "invoice export walkthrough",
      "invoice export",
    ].map((term) => search(term)),
  );
  expect(groups.map((g) => g.keywords.length).sort()).toEqual([1, 3]);
});
