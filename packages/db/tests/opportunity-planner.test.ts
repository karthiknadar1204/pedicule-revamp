import { createHash } from "node:crypto";
import {
  discoveryEvidence,
  type TopicDecision,
  type OpportunityReport,
} from "@repo/contracts";
import { applyDiscovery, reviewedSearches } from "../src/discovery";
import { selectBriefs } from "../src/replenish-content";

import { expect, test } from "bun:test";
import type {
  CrawlPage,
  KeywordResearch,
  OpportunityQuestion,
} from "@repo/contracts";
import { planTopics } from "../src/opportunity-planner";

const home: CrawlPage = {
  url: "https://ledger.example/",
  title: "Ledger for small businesses",
  description: null,
  canonical: null,
  language: "en",
  purpose: "home",
  subject: null,
  headings: [],
  links: [],
  fingerprint: "a".repeat(64),
  text: "Export invoices and track expenses. Our invoice export saves each document as a PDF.",
  facts: [],
};
const guide: CrawlPage = {
  ...home,
  url: home.url + "guide",
  purpose: "article",
  title: "Invoice export",
};
const keyword: KeywordResearch["keywords"][number] = {
  keyword: "invoice export",
  source: "Keyword idea",
  difficulty: 10,
  volume: 150,
  intent: "commercial",
  position: null,
  checkedAt: null,
  history: [],
  results: [],
};
const question: OpportunityQuestion = {
  id: "1",
  text: "Which tools help with invoice export?",
  topic: "Billing",
  intent: "Purchase",
  targetUrl: null,
  answers: 5,
  misses: 3,
  targets: 3,
  lostCitations: 1,
  recommended: ["Rival"],
  comparisons: [],
  observationIds: [],
  markets: ["US"],
};
const research: Parameters<typeof planTopics>[0] = {
  pages: [home],
  questions: [],
  keywords: [keyword],
  search: [],
  domain: "ledger.example",
  competitors: [],
  rating: null,
  truncated: false,
  year: 2026,
};

test("new articles need an uncovered need, a confirmed feature, demand and a complete scan", () => {
  const request = {
    ...research,
    keywords: [{ ...keyword, keyword: "invoice export tutorial" }],
  };
  const [topic] = planTopics(request);
  expect(topic).toMatchObject({
    action: "create",
    pages: [
      {
        url: home.url,
        evidence: "Export invoices and track expenses.",
      },
    ],
  });
  expect(planTopics({ ...request, truncated: true })[0]?.action).not.toBe(
    "create",
  );
  expect(planTopics({ ...request, pages: [] })[0]?.action).toBe("defer");
  expect(
    planTopics({
      ...request,
      pages: [{ ...home, text: "Invoice export is not supported." }],
    })[0]?.action,
  ).toBe("gap");
  const restriction = "We do not support invoice export yet.";
  const [restricted] = planTopics({
    ...research,
    questions: [question],
    pages: [guide, { ...home, text: restriction }],
  });
  expect(restricted).toMatchObject({
    action: "gap",
    score: 0,
    pages: [{ url: home.url, evidence: restriction }],
  });
  expect(
    planTopics({
      ...request,
      pages: [{ ...guide, title: "Invoice export tutorial" }],
    })[0]?.action,
  ).toBe("improve");
  expect(
    planTopics({
      ...research,
      keywords: [
        { ...keyword, keyword: "invoice export tutorial", difficulty: 65 },
      ],
    })[0]?.action,
  ).toBe("defer");
});

test("credit the leading query once and explain how demand, omissions and effort count", () => {
  const ctx = {
    ...research,
    questions: [question],
    keywords: [keyword, { ...keyword, keyword: "export invoices" }],
  };
  const [topic] = planTopics(ctx);
  expect(topic?.action).toBe("improve");
  expect(topic?.factors.map((f) => f.points)).toEqual([20, 17, 10, 0, 10, 8]);
  expect(topic?.score).toBe(65);
  expect(topic?.factors[0]?.reason).toContain("= 100.");
  expect(
    planTopics({
      ...ctx,
      keywords: [...ctx.keywords].reverse(),
      questions: [question, question],
    }),
  ).toEqual([topic!]);
  expect(
    planTopics({ ...ctx, keywords: [{ ...keyword, difficulty: null }] })[0]
      ?.factors[0]?.reason,
  ).toContain("difficulty unknown");
});

test("prefer consolidation, freshness checks and internal links to duplicate articles", () => {
  const second = { ...guide, url: home.url + "example" };
  expect(planTopics({ ...research, pages: [guide, second] })[0]?.action).toBe(
    "consolidate",
  );
  expect(
    planTopics({
      ...research,
      pages: [guide, { ...second, canonical: guide.url }],
    })[0]?.action,
  ).toBe("improve");
  expect(
    planTopics({
      ...research,
      pages: [{ ...guide, title: "Invoice export in 2023" }],
    })[0]?.action,
  ).toBe("refresh");
  expect(planTopics({ ...research, pages: [home, guide] })[0]?.action).toBe(
    "link",
  );
  expect(
    planTopics({ ...research, pages: [home, guide], truncated: true })[0]
      ?.action,
  ).toBe("improve");
  expect(
    planTopics({
      ...research,
      pages: [{ ...home, links: [guide.url + "/?ref=header"] }, guide],
    })[0]?.action,
  ).toBe("improve");
});

test("two independent tools in search results support evaluating a tool, a single site does not", () => {
  const results = ["one.example", "two.example"].map((domain, i) => ({
    domain,
    position: i + 1,
    title: "Invoice export converter",
    url: "https://" + domain + "/",
  }));
  const ctx = { ...research, keywords: [{ ...keyword, results }] };
  expect(planTopics(ctx)[0]?.action).toBe("tool");
  expect(planTopics({ ...ctx, domain: "one.example" })[0]?.action).toBe(
    "improve",
  );
  expect(
    planTopics({
      ...ctx,
      keywords: [{ ...keyword, results, difficulty: 63 }],
    })[0]?.action,
  ).toBe("tool");
});

test("defer hard keywords without direct demand even when the site missed the sampled results", () => {
  const search = {
    ...keyword,
    difficulty: 25,
    results: [
      {
        domain: "billing.example",
        position: 1,
        title: "Billing",
        url: "https://billing.example/",
      },
    ],
  };
  const ctx = { ...research, keywords: [search] };
  expect(planTopics(ctx)[0]?.action).toBe("defer");
  expect(planTopics({ ...ctx, rating: 20 })[0]?.action).toBe("improve");
  expect(
    planTopics({
      ...ctx,
      keywords: [{ ...search, volume: null, difficulty: null }],
    })[0]?.action,
  ).toBe("defer");
  expect(
    planTopics({
      ...ctx,
      search: [
        {
          query: keyword.keyword,
          page: home.url,
          impressions: 30,
          days: 5,
          complete: true,
          clicks: 1,
          position: 11,
        },
      ],
    })[0]?.action,
  ).toBe("improve");
});

test("a verified omission supports publisher outreach while missing capabilities block claims", () => {
  const request = {
    ...question,
    comparisons: ["https://reviews.example/billing"],
  };
  const ctx = { ...research, questions: [request] };
  expect(planTopics(ctx)[0]).toMatchObject({
    action: "external",
    sources: [{ url: request.comparisons[0] }],
  });
  for (const text of [
    "Which tools can export invoices and add digital signatures?",
    "Which tools support batch invoice export?",
    "Which tools support offline invoice export?",
  ]) {
    const [topic] = planTopics({ ...ctx, questions: [{ ...request, text }] });
    expect(topic).toMatchObject({ action: "gap", score: 0, factors: [] });
  }
});

test("search-only recommendations require a complete window and sustained demand outside the top ten", () => {
  const eligible = {
    query: keyword.keyword,
    page: home.url,
    days: 5,
    complete: true,
    impressions: 30,
    position: 11,
    clicks: 1,
  };
  function decide(change: Partial<typeof eligible>) {
    return planTopics({
      ...research,
      keywords: [{ ...keyword, volume: null, difficulty: null }],
      search: [{ ...eligible, ...change }],
    })[0]?.action;
  }
  expect(decide({})).toBe("improve");
  expect(decide({ complete: false })).toBe("defer");
  expect(decide({ position: 1, clicks: 8, days: 1, impressions: 10 })).toBe(
    "defer",
  );
  expect(decide({ position: 10 })).toBe("defer");
  expect(decide({ days: 4 })).toBe("defer");
  expect(decide({ impressions: 29 })).toBe("defer");
});

test("a qualifying Search Console query can become a new article only with reviewed fit, a verbatim capability and current demand", () => {
  const query = "invoice export tutorial";
  const input = {
    ...research,
    keywords: [{ ...keyword, keyword: query, volume: null, difficulty: null }],
    search: [
      {
        query,
        position: 17,
        days: 9,
        complete: true,
        impressions: 85,
        clicks: 1,
        page: home.url,
      },
    ],
  };
  const topics = planTopics(input);
  const report: OpportunityReport = {
    domain: research.domain,
    pages: 1,
    rating: null,
    country: "US",
    crawledAt: null,
    researchedAt: null,
    searchThrough: null,
    questionCount: 0,
    keywordCount: 0,
    topics,
  };
  const candidate = topics[0]!;
  const choice: TopicDecision = {
    id: candidate.id,
    action: "create",
    reason: "The home page states a capability but omits steps.",
    nextStep: "Explain exporting an invoice.",
    url: home.url,
    quote: "Export invoices and track expenses.",
    fit: 0.9,
    evergreen: 0.8,
    pitch: 0.1,
    intent: "informational",
    audience: "Accountants",
    pillar: "Invoicing",
    outline: ["Export an invoice", "Check the PDF"],
    coverageGap: "Checking downloaded files",
    competitor: null,
    evidence: createHash("sha256")
      .update(discoveryEvidence(candidate))
      .digest("hex"),
  };
  expect(reviewedSearches([candidate], [choice]).approved).toContain(
    candidate.title,
  );
  for (const rejected of [
    { fit: 0.04 },
    { pitch: 0.75 },
    { action: "defer" as const },
    { action: "gap" as const },
    { intent: "navigational" },
  ]) {
    const { excluded } = reviewedSearches(
      [candidate],
      [{ ...choice, ...rejected }],
    );
    expect(excluded).toContain(candidate.title);
    expect(excluded).toContain(candidate.search[0]!.query);
  }
  expect(
    reviewedSearches(
      [candidate],
      [{ ...choice, action: "defer", evidence: "stale" }],
    ),
  ).toEqual({ approved: [], excluded: [] });
  const decide = (changes: Partial<TopicDecision>) =>
    applyDiscovery(report, [home], false, {
      country: "US",
      language: "en",
      choices: [{ ...choice, ...changes }],
      seeds: [],
      assessedAt: new Date().toISOString(),
    })[0];
  expect(decide({})).toMatchObject({
    action: "create",
    assessment: { fit: 0.9 },
    pages: [{ url: home.url }],
  });
  for (const invalid of [
    { fit: 0.69 },
    { evergreen: 0.49 },
    { pitch: 0.5 },
    { quote: "Free invoices for life" },
    { intent: "transactional" },
    { evidence: "stale" },
  ])
    expect(decide(invalid)?.action).toBe("defer");
  expect(applyDiscovery(report, [home], false, "pending")[0]?.action).toBe(
    "defer",
  );
});

test("only page-one results affect competition and actual follow-up questions remain on the brief", () => {
  const first = {
    domain: "docs.example",
    title: "Billing help",
    url: "https://docs.example/help",
    position: 3,
    publishedAt: "2017-01-01T00:00:00Z",
  };
  const deep = {
    domain: "quora.com",
    title: "Invoice discussion",
    url: "https://quora.com/invoices",
    position: 31,
    publishedAt: first.publishedAt,
  };
  const [topic] = planTopics({
    ...research,
    keywords: [
      {
        ...keyword,
        intent: "informational",
        results: [first, deep],
        forumBlocks: 1,
        aiOverview: true,
        peopleAlsoAsk: ["How can I export invoices?"],
        relatedSearches: ["export billing history"],
      },
    ],
  });
  expect(
    topic?.factors.find((f) => f.label === "Page-one competition")?.points,
  ).toBe(1);
  expect(topic?.sources.map((s) => s.url)).toEqual([first.url]);
  expect(topic?.peopleAlsoAsk).toEqual(["How can I export invoices?"]);
  expect(topic?.relatedSearches).toEqual(["export billing history"]);
});

test("only one active brief can change a published article, while independent articles can still enter the queue", () => {
  const topic = planTopics(research)[0]!;
  const first = {
    ...topic,
    action: "improve" as const,
    pages: [{ url: guide.url, title: "PDF guide", evidence: guide.text }],
  };
  const second = {
    ...first,
    action: "refresh" as const,
    id: "refresh",
    title: "PDF tutorial",
    pages: [{ ...first.pages[0]!, url: guide.url + "/" }],
  };
  const independent = {
    ...first,
    id: "new",
    title: "New formats",
    action: "create" as const,
  };
  const queue = { rows: [], room: 6, otherRoom: 6 };
  const candidates = [first, second, independent];
  expect(selectBriefs(queue, candidates, [guide])).toEqual([
    first,
    independent,
  ]);
  const rows = [
    {
      topic: first.id,
      title: first.title,
      position: 1,
      phase: "queued",
      googleOnly: false,
      destination: guide.url,
    },
  ];
  expect(selectBriefs({ ...queue, rows }, candidates, [guide])).toEqual([
    independent,
  ]);
});
