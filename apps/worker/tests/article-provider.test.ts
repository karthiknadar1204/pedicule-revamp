import { expect, test } from "bun:test";
import {
  planArticle,
  articleBody,
  prepareRevision,
  writingTask,
} from "@repo/contracts";
import {
  articleResult,
  batchResult,
  prepareArticle,
} from "../src/article-provider";

const id = crypto.randomUUID();
const site = "https://studio.example/";
const guide = "https://camera.example/composition";
const now = new Date().toISOString();
const task = writingTask.parse({
  baseRevision: 0,
  company: "Studio",
  description: "Photo tools for online shops",
  language: "en",
  plan: {
    intent: "How to photograph products",
    format: "tutorial",
    sections: ["Choose a background", "Check the label"],
    contribution:
      "Show the difference between a clear label and a distracting backdrop.",
  },
  brief: {
    id,
    workspaceId: crypto.randomUUID(),
    projectId: crypto.randomUUID(),
    country: "US",
    createdAt: now,
    from: "2026-11-01",
    to: "2026-11-30",
    timeZone: "UTC",
    policy: {
      grantId: crypto.randomUUID(),
      authorizedBy: "Project owner",
      authorizedAt: now,
      repository: "studio/private-site",
      repositoryId: 1,
      branch: "main",
      sha: "abc",
      permission: "briefs_only",
      version: 1,
    },
    topic: {
      id: "studio",
      title: "Product photos",
      action: "improve",
      reason: "Missing instructions",
      nextStep: "Demonstrate a workflow",
      questions: [],
      keywords: [],
      pages: [],
      sources: [],
      search: [],
      score: 41,
      factors: [],
    },
    context: {
      country: "US",
      domain: "studio.example",
      rating: null,
      crawledAt: now,
      pages: 1,
      researchedAt: now,
      searchThrough: null,
      questionCount: 0,
      keywordCount: 0,
    },
    audience: ["Shop owners"],
    destination: site,
    outline: [],
    internalLinks: [{ title: "Product photo tools", url: site + "tools" }],
    recentGuides: [],
    measurement: "Track visibility",
    estimatedCostMicros: 0,
    research: {
      status: "ready",
      createdAt: now,
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      sources: [site, guide].map((url, index) => ({
        url,
        finalUrl: url,
        kind: index ? "search" : "owned",
        position: null,
        title: "Product photography",
        retrievedAt: now,
        error: null,
      })),
      facts: Array.from({ length: 60 }, (_, i) => ({
        kind: "example",
        url: i < 10 ? site : guide,
        quote:
          "Example " +
          i +
          " of a product photo with a detailed label. " +
          "色".repeat(220),
      })),
      issues: [
        {
          kind: "unsupported",
          reason: "Rejected by research",
          quote: "Unsupported product claim",
          url: site,
        },
      ],
      reasons: [],
      contribution: "Compare the two styles.",
    },
  },
});

const passage = "Turn the label toward the camera before pressing the shutter.";
const currentPage = [
  "Start with a simple light source.",
  passage,
  "Then compare the label at shop size.",
].join("\n");
task.brief.research!.details = {
  search: "web",
  coverage: [],
  gaps: [],
  medianWords: null,
  peopleAlsoAsk: [],
  relatedSearches: [],
  pageText: currentPage,
  reviews: [
    {
      problems: [],
      reason: "The practical example helps readers check the label.",
    },
  ],
  plan: {
    ...task.plan,
    title: "How to photograph a product label",
    description:
      "Use a simple background and check the text on the label before publishing a photo to your shop.",
    slug: "photograph-a-product-label",
    format: "Page improvement",
    targetWords: 210,
    reader: "Shop owners",
    voice: "Brief and specific",
    passage,
    evidence: [1, 13],
    faq: [],
    sections: [
      {
        heading: "Angle the label toward the camera",
        purpose: "Keep text in focus",
        factIds: [1],
      },
      {
        heading: "Check thumbnail legibility",
        purpose: "Test the smallest visible size",
        factIds: [13, 60],
      },
    ],
  },
};
task.plan = planArticle(task.brief)!;

test("managed and batch requests keep complete quotes from both pages under the input limit", () => {
  const { body, line } = prepareArticle(task, id);
  expect(Buffer.byteLength(line)).toBeLessThan(32_000);
  expect(JSON.parse(line)).toEqual({
    custom_id: id,
    url: "/v1/responses",
    method: "POST",
    body,
  });
  expect(body.store).toBe(false);
  expect(body.text.format.strict).toBe(true);
  expect(body.max_output_tokens).toBe(4000);
  expect(line).not.toContain("private-site");
  expect(line).not.toContain("Unsupported product claim");
  const input = JSON.parse(body.input);
  expect(input.facts.length).toBeLessThan(60);
  expect(input.facts.length).toBeGreaterThanOrEqual(10);
  expect(
    new Set(input.facts.map((fact: { page: number }) => fact.page)),
  ).toEqual(new Set([1, 2]));
  for (const fact of input.facts)
    expect(fact.quote).toBe(task.brief.research?.facts[fact.id - 1]?.quote);
  expect(input.links).toEqual([{ id: 1, title: "Product photo tools" }]);
  expect(input.plan).toEqual(task.plan.strategy);
  expect(input.existingPage).toBe(currentPage);
  expect(input.facts.map((fact: { id: number }) => fact.id)).toContain(60);
  const unreviewed = structuredClone(task);
  delete unreviewed.brief.research!.details;
  expect(() => prepareArticle(unreviewed, id)).toThrow();
  const changed = structuredClone(task);
  changed.brief.research!.details!.pageText = "The target has changed.";
  expect(() => prepareArticle(changed, id)).toThrow();
  expect(() =>
    prepareArticle(
      { ...task, brief: { ...task.brief, research: undefined } },
      id,
    ),
  ).toThrow();
  expect(() =>
    prepareArticle(
      { ...task, plan: { ...task.plan, contribution: "a".repeat(32_000) } },
      id,
    ),
  ).toThrow();
});

const article = articleBody.parse({
  title: "How to photograph a product label",
  description:
    "Use a simple background and check the text on the label before publishing a photo to your shop.",
  slug: "photograph-a-product-label",
  introduction:
    "Choose a quiet background and turn the label towards the camera. Make sure the product name can be read at the size customers will see in the shop.",
  sections: [
    {
      heading: "Choose a background that suits the packaging",
      paragraphs: [
        "Try a sheet of matte paper behind a small dark bottle. Compare a pale blue background with a white one. Look at the edges of the label and choose whichever shows the shape most clearly. A glossy surface can reflect objects outside the frame.",
      ],
      factIds: [1],
      linkIds: [1],
    },
    {
      heading: "Check the label before publishing",
      paragraphs: [
        "View the finished photograph on a phone. Look closely at the letters on the label and compare the colors with the package in your hand. If glare obscures part of the text, turn the bottle slightly, take another shot and compare the results. Pick the image where the smallest lettering is still easy to read.",
      ],
      factIds: [11],
      linkIds: [],
    },
  ],
});

const receipt = {
  object: "response",
  id: "resp_test",
  model: "gpt-5.4-mini-2026-03-17",
  status: "completed",
  created_at: 1_800_000_000,
  usage: {
    input_tokens: 2001,
    input_tokens_details: { cached_tokens: 1024 },
    output_tokens: 300,
    total_tokens: 2301,
  },
  output: [
    {
      type: "message",
      role: "assistant",
      content: [{ type: "output_text", text: JSON.stringify(article) }],
    },
  ],
};

test("managed and batch receipts price cached tokens and preserve evidence on the saved revision", () => {
  const standard = articleResult(receipt, "managed");
  expect(standard.article).toEqual(article);
  expect(standard.receipt).toEqual({
    responseId: "resp_test",
    model: receipt.model,
    inputTokens: 2001,
    cachedTokens: 1024,
    outputTokens: 300,
    costMicros: 2160,
  });
  const row = {
    custom_id: id,
    response: { status_code: 200, body: receipt },
    error: null,
  };
  const batch = batchResult(row, id);
  expect(batch.article).toEqual(article);
  expect(batch.receipt?.costMicros).toBe(1080);
  if (!batch.article) throw new Error("Missing article.");
  const revision = prepareRevision(task, batch.article, "batch", batch.receipt);
  expect(revision?.receipt).toEqual(batch.receipt);
  expect(revision?.checks).toEqual([]);
  expect(revision?.sources[10]?.url).toBe(guide);
  expect(revision?.links[0]?.url).toBe(site + "tools");
  expect(() => batchResult(row, "other")).toThrow();
});

test("malformed copy preserves a confirmed charge and uncertain usage cannot free the reservation", () => {
  const failed = articleResult({ ...receipt, output: [] }, "managed");
  expect(failed.article).toBeNull();
  expect(failed.receipt?.costMicros).toBe(2160);
  expect(() =>
    articleResult(
      { ...receipt, usage: { ...receipt.usage, total_tokens: 1 } },
      "managed",
    ),
  ).toThrow();
  expect(() =>
    articleResult({ ...receipt, model: "other" }, "batch"),
  ).toThrow();
  expect(
    batchResult(
      { custom_id: id, response: null, error: { code: "batch_expired" } },
      id,
    ).receipt,
  ).toBeNull();
  expect(() =>
    batchResult(
      { custom_id: id, response: null, error: { code: "internal" } },
      id,
    ),
  ).toThrow();
});

test("page improvements exclude other vendors' feature descriptions and flag incorrect source use", () => {
  const edited = structuredClone(task);
  const facts = edited.brief.research!.facts;
  facts[10] = {
    url: guide,
    kind: "capability",
    quote: "Camera provides a portrait preset for every product.",
  };
  facts[11] = {
    url: guide,
    kind: "guidance",
    quote: "Apply the Camera portrait preset to the photo.",
  };
  const { body } = prepareArticle(edited, id);
  expect(body.input).not.toContain("portrait preset");
  const candidate = structuredClone(article);
  candidate.introduction += " The product costs $97.";
  const checks = prepareRevision(edited, candidate, "agent", null)?.checks;
  expect(checks).toContain(
    "Check for features attributed to this product using another provider’s documentation.",
  );
  expect(checks).toContain("Check numbers against the cited evidence.");
});

test("a reviewed plan drives the format and evidence, including for topics with different vocabulary", () => {
  const { brief } = structuredClone(task);
  expect(planArticle(brief)?.format).toBe("Page improvement");
  const details = brief.research!.details!;
  brief.topic.action = "create";
  brief.topic.title = "Une étude de la netteté";
  details.plan!.passage = null;
  details.pageText = null;
  for (const format of [
    "Tutorial",
    "Product guide",
    "Comparison",
    "Alternatives",
    "Reference",
    "Checklist",
    "Frequently asked questions",
    "Educational article",
  ]) {
    details.plan!.format = format;
    expect(planArticle(brief)?.format).toBe(format);
  }
  details.plan!.format = "Original study";
  expect(planArticle(brief)).toBeNull();
  brief.research!.facts[0] = {
    url: site,
    kind: "statistic",
    quote: "We measured focus on 210 images in our 2026 study.",
  };
  expect(planArticle(brief)?.format).toBe("Original study");
  details.reviews.push({
    problems: ["Missing independent evidence"],
    reason: "The example uses a disputed measurement.",
  });
  expect(planArticle(brief)).toBeNull();
  details.reviews.pop();
  brief.topic.action = "external";
  expect(planArticle(brief)).toBeNull();
});
