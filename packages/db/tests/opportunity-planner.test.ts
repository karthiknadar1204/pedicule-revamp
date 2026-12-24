import { createHash } from "node:crypto";
import {
  discoveryEvidence,
  type TopicDecision,
  type OpportunityReport,
} from "@repo/contracts";
import { applyDiscovery, reviewedSearches } from "../src/discovery";
import {
  capacity,
  targets,
  chooseIdeas,
  type Entry,
  type PendingIdea,
} from "../src/idea-inventory";
import {
  firstDistinct,
  pageTypeOf,
  formatCapacity,
  alreadyCovered,
  passesJudge,
  demandScore,
} from "../src/idea-rules";

import { expect, test } from "bun:test";
import type {
  CrawlPage,
  KeywordResearch,
  OpportunityQuestion,
} from "@repo/contracts";
import {
  admittedCount,
  nextReview,
  researchTopics,
  screenResearch,
} from "../src/research-topics";
import { planTopics } from "../src/opportunity-planner";
import { searchQueries, searchDemand } from "../src/search-opportunities";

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
        position: 21,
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

const thresholds = { minVolume: 50, maxDifficulty: 10 };
const inventory = (rows: Entry[], backlog: PendingIdea[]) => ({
  ...capacity(rows, backlog, 3),
  grantId: "launch",
  country: "US" as const,
  ageDays: 30,
  subjects: new Set(["invoice"]),
  now: Date.now(),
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
    keywords: [{ ...first.keywords[0]!, keyword: "pdf tutorial" }],
    pages: [{ ...first.pages[0]!, url: guide.url + "/" }],
  };
  const independent = {
    ...first,
    id: "new",
    title: "New formats",
    keywords: [{ ...first.keywords[0]!, keyword: "new formats" }],
    action: "create" as const,
  };
  const queue = inventory([], []);
  const candidates = [first, second, independent];
  expect(
    chooseIdeas(queue, candidates, [guide], thresholds, false).selected,
  ).toEqual([first, independent]);
  const rows = [
    {
      topic: first.id,
      title: first.title,
      position: 1,
      phase: "queued",
      googleOnly: false,
      active: true,
      cluster: null,
      createdAt: new Date(),
      keyword: "invoice export",
      draftTitles: [],
      destination: guide.url,
    },
  ];
  expect(
    chooseIdeas(inventory(rows, []), candidates, [guide], thresholds, false)
      .selected,
  ).toEqual([independent]);
});

const byTerm = (
  keyword: string,
  volume: number,
  difficulty: number,
  pillar: string,
) => {
  const base = planTopics(research)[0]!;
  return {
    ...base,
    id: keyword,
    title: keyword,
    action: "create" as const,
    pages: [{ url: home.url, title: home.title!, evidence: home.text }],
    keywords: [{ ...base.keywords[0]!, keyword, volume, difficulty }],
    assessment: {
      fit: 0.7,
      pitch: 0.49,
      evergreen: 0.5,
      intent: "informational",
      pillar,
      coverageGap: "Different user need",
      audience: "Owners",
      competitor: null,
      outline: ["Export the data"],
    },
  };
};

test("AI review only receives distinct measurable candidates and preserves accepted topics after purchases", () => {
  const queue = inventory([], []);
  const rows = Array.from({ length: 120 }, (_, i) =>
    byTerm("subject" + i + " explanation", 200 - i, i % 10, "Explanations"),
  );
  const invalid = [
    byTerm("new niche", 9, 1, "Niche"),
    byTerm("medical billing", 200, 16, "Billing"),
    byTerm("best accounting tools", 400, 1, "Billing"),
  ];
  const initial = researchTopics(
    [...invalid, ...rows],
    queue,
    null,
    [],
    "initial",
  );
  expect(initial.length).toBe(30);
  expect(initial[0]?.id).toBe(rows[0]?.id);
  const ids = initial.map((t) => t.id);
  const next = researchTopics(
    [...rows].reverse(),
    queue,
    null,
    ids,
    "suggestions",
  );
  expect(next).toHaveLength(60);
  expect(next.slice(0, 30).map((t) => t.id)).toEqual(ids);
  expect(
    researchTopics(rows, queue, null, ids, "rank").map((t) => t.id),
  ).toEqual(ids);
  expect(researchTopics(rows, queue, null, ids, "wider")).toHaveLength(90);
  expect(researchTopics(invalid, queue, null, [], "initial")).toEqual([]);
});

test("DispatchSEO intent rules reject navigational and promotional edits without excluding approved neighboring terms", () => {
  const valid = byTerm(
    "white background photo edit",
    1900,
    8,
    "Product photos",
  );
  const items = [
    valid,
    byTerm("professional headshot samples", 1900, 0, "Portraits"),
    byTerm("professional headshot cost", 590, 0, "Portraits"),
    byTerm("headshot edit", 90, 3, "Portraits"),
  ];
  const excluded = byTerm("product studio", 260, 2, "Product photos");
  const navigational = {
    ...excluded,
    action: "improve" as const,
    assessment: { ...excluded.assessment, intent: "navigational" },
  };
  expect(passesJudge(valid.assessment)).toBe(true);
  for (const reject of [
    { fit: 0.69 },
    { pitch: 0.5 },
    { evergreen: 0.49 },
    { intent: "transactional" },
    { intent: "navigational" },
  ])
    expect(passesJudge({ ...valid.assessment, ...reject })).toBe(false);
  const data = chooseIdeas(
    inventory([], []),
    [...items, navigational, byTerm("best portrait apps", 900, 1, "Portraits")],
    [home],
    thresholds,
    false,
  );
  expect(data.qualified).toEqual([
    items[1]!.title,
    items[0]!.title,
    items[2]!.title,
    items[3]!.title,
  ]);
  expect(data.shortlist).toEqual([
    items[1]!.title,
    items[0]!.title,
    items[2]!.title,
    items[3]!.title,
  ]);
  expect(data.selected.map((t) => t.title)).toEqual(data.qualified);
});

test("first-page competition and open clusters rank candidates, while young sites stay within two clusters", () => {
  const a = byTerm("monthly report layouts", 90, 3, "Reporting");
  const b = byTerm("monthly contract templates", 1000, 8, "Contracts");
  const c = byTerm("balance checks", 110, 2, "Reporting");
  const d = byTerm("office supplies", 50, 9, "Equipment");
  const row = {
    topic: "r",
    position: 1,
    destination: null,
    phase: "queued",
    googleOnly: false,
    title: "tax estimate",
    keyword: "tax estimate",
    active: true,
    createdAt: new Date(),
    draftTitles: [],
    cluster: "Reporting",
  };
  a.factors.push({
    label: "Page-one competition",
    points: 2,
    reason: "community",
  });
  const selection = chooseIdeas(
    inventory([row], []),
    [c, d, b, a],
    [home],
    thresholds,
    false,
  );
  expect(selection.qualified).toEqual([a.title, c.title, b.title]);
  expect(selection.shortlist).toEqual([b.title, c.title, a.title, d.title]);
  const mature = chooseIdeas(
    { ...inventory([row], []), ageDays: 90 },
    [c, d, b, a],
    [home],
    thresholds,
    false,
  );
  expect(mature.qualified).toEqual([a.title, c.title, b.title, d.title]);
});

test("the reserve limits spending to eight weeks, promotes old approvals first even if new demand must wait", () => {
  const names =
    "amber birch copper diamond emerald frost granite holly iris jasmine kelp lavender maple nickel oak pine quartz rose silver topaz umber violet willow xenon yellow zinc".split(
      " ",
    );
  const ideas = names.map((name, i) =>
    byTerm(name + " art", 120 - i, 1, "Botany"),
  );
  const initial = chooseIdeas(
    inventory([], []),
    ideas,
    [home],
    thresholds,
    false,
  );
  expect(initial).toMatchObject({
    approved: 24,
    backlogRoom: 0,
    researchRoom: 0,
  });
  expect(initial.selected).toEqual(ideas.slice(0, 6));
  expect(initial.backlog.map((i) => i.topic)).toEqual(ideas.slice(6, 24));
  expect(initial.shortlist).toHaveLength(12);
  const reserved = inventory([], initial.backlog);
  expect(reserved.short).toBe(false);
  expect(reserved.backlogCount).toBe(18);
  const promoted = chooseIdeas(reserved, [], [home], thresholds, true);
  expect(promoted.selected).toEqual(ideas.slice(6, 12));
  expect(promoted).toMatchObject({ approved: 0, researchRoom: 0 });
  expect(promoted.backlog).toHaveLength(12);
  expect(chooseIdeas(reserved, [], [], thresholds, true).selected).toEqual([]);
  expect(capacity([], [], 5)).toMatchObject({
    room: 10,
    backlogRoom: 40,
    short: true,
  });
  expect(capacity([], [], 1)).toMatchObject({
    room: 6,
    backlogRoom: 8,
    short: true,
  });
});

test("Search Console fills the last visible slot first and research seeks one measured idea for a short reserve", () => {
  const rows: Entry[] = [
    "tax",
    "audit",
    "receipt",
    "credit",
    "debit",
    "expense",
  ].map((keyword, i) => ({
    topic: keyword,
    title: keyword,
    position: i + 1,
    phase: "queued",
    active: true,
    keyword,
    googleOnly: false,
    destination: null,
    cluster: "Invoicing",
    draftTitles: [],
    createdAt: new Date(),
  }));
  const checked = byTerm("invoice tracking", 500, 4, "Invoicing");
  const google = {
    ...byTerm("invoice layouts", 50, 3, "Invoicing"),
    keywords: [],
    search: [
      {
        query: "invoice layouts",
        page: home.url,
        days: 5,
        complete: true,
        impressions: 30,
        clicks: 1,
        position: 21,
      },
    ],
  };
  const full = inventory(rows, []);
  expect(chooseIdeas(full, [], [home], thresholds, false)).toMatchObject({
    room: 0,
    researchRoom: 1,
    backlogRoom: 18,
    short: true,
  });
  const last = inventory(rows.slice(1), []);
  expect(chooseIdeas(last, [google], [home], thresholds, false)).toMatchObject({
    selected: [google],
    room: 0,
    researchRoom: 1,
    qualified: [],
  });
  const chosen = chooseIdeas(
    last,
    [checked, google],
    [home],
    thresholds,
    false,
  );
  expect(chosen).toMatchObject({
    room: 0,
    researchRoom: 0,
    backlogRoom: 17,
    selected: [google],
    qualified: [checked.title],
  });
  expect(chosen.backlog.map((r) => r.topic)).toEqual([checked]);
  expect(chooseIdeas(full, [], [home], thresholds, true).researchRoom).toBe(0);
});

test("distinctive subject spacing falls back to the first choice and respects discounted demand", () => {
  expect(demandScore(590, 0)).toBeGreaterThan(demandScore(720, 9));
  expect(
    firstDistinct(["export invoice", "tax templates"], ["invoice export"], []),
  ).toBe(1);
  expect(
    firstDistinct(["export invoice", "invoice export"], ["invoice export"], []),
  ).toBe(0);
  expect(
    firstDistinct(
      ["ledger audit", "ledger fees"],
      ["ledger audit help"],
      [
        "ledger audit",
        "ledger fees",
        "ledger books",
        "ledger ideas",
        "ledger guide",
      ],
    ),
  ).toBe(1);
});

test("coverage includes slugs, headings, folded spellings and the entire subject of longer titles", () => {
  expect(
    alreadyCovered("3d architectural visualisations", [
      "3D Architectural Visualizations",
    ]),
  ).toBe(true);
  expect(
    alreadyCovered("b2b lead nurturing", [
      "B2B Lead Nurturing: A Practical Guide (2026)",
    ]),
  ).toBe(true);
  expect(
    alreadyCovered("lead nurturing", ["lead nurturing email examples"]),
  ).toBe(false);
  const pages = [
    {
      ...guide,
      url: home.url + "blog/rotate-document",
      headings: ["Create a tax receipt"],
    },
  ];
  const result = chooseIdeas(
    inventory([], []),
    ["rotate document", "create a tax receipt", "audited expense reports"].map(
      (t) => byTerm(t, 200, 2, "Billing"),
    ),
    pages,
    thresholds,
    false,
  );
  expect(result.qualified).toEqual(["audited expense reports"]);
});

test("the comparison age window, list mix and local-language page types use the same decision boundaries", () => {
  const today = Date.now();
  expect(pageTypeOf("Top 12 inventory apps")).toBe("self-promo");
  expect(pageTypeOf("best way to sort receipts")).toBeNull();
  expect(pageTypeOf("ledger vs bookkeeper")).toBe("versus");
  expect(pageTypeOf("what is liquidity")).toBe("glossary");
  expect(pageTypeOf("מה זה מס")).toBe("glossary");
  expect(pageTypeOf("7 ways to export")).toBe("listicle");
  expect(formatCapacity(55, [], today)).toEqual({ versus: 0, listLike: 2 });
  const recent = [
    "What is revenue",
    "5 tips for invoicing",
    "income vs profit",
  ].map((keyword) => ({ keyword, createdAt: new Date(today - 27 * 86400000) }));
  expect(formatCapacity(56, recent, today)).toEqual({ versus: 0, listLike: 0 });
  expect(formatCapacity(56, recent, today + 86400000)).toEqual({
    versus: 1,
    listLike: 0,
  });
});

test("Search Console counts each query day once, combining demand by query but keeping per-page evidence", () => {
  const page = {
    query: "Invoice PDFs",
    page: home.url,
    days: 3,
    dates: ["1", "2", "3"],
    clicks: 2,
    complete: true,
    impressions: 18,
    position: 14,
  };
  const second = { ...page, page: guide.url, dates: ["2", "3", "4"] };
  expect(searchDemand(searchQueries([page, second]))).toEqual([]);
  const ready = searchQueries([
    page,
    { ...second, dates: ["3", "4", "5"], position: 12 },
  ]);
  expect(ready.map((p) => p.days)).toEqual([3, 3]);
  expect(searchDemand(ready)).toEqual([
    { query: "invoice pdfs", impressions: 36, days: 5, position: 13 },
  ]);
  expect(searchDemand(ready.map((p) => ({ ...p, position: null })))).toEqual(
    [],
  );
  expect(searchDemand(ready.map((p) => ({ ...p, complete: false })))).toEqual(
    [],
  );
});

const dispatch = process.env.DISPATCHSEO_ROOT;
if (dispatch)
  test("DispatchSEO comparison of research eligibility, page types, queue size, near duplicates and writing priority", async () => {
    const ref = await import(dispatch + "/src/lib/autopilot/math.ts");
    const orders = await import(dispatch + "/src/lib/autopilot/idea-order.ts");
    const check = (a: unknown, b: unknown) => expect(a).toEqual(b);
    for (const t of [
      "best ways to learn",
      "best ways to edit",
      "top 10 guides",
      "alternatives",
      "seo software",
      "best apps",
      "ledger vs tax",
      "what is debt",
      "meaning of pay",
      "photograph home",
      "הכלים הטובים ביותר",
      "חלופה",
      "מה זה כסף",
      "versus vendor",
      "5 reasons",
      "8 tips",
      "best value",
    ])
      check(pageTypeOf(t), ref.pageTypeOf(t));
    for (const fit of [0.69, 0.7, 0.94])
      for (const evergreen of [0.49, 0.5, 0.8])
        for (const pitch of [0.2, 0.49, 0.5])
          for (const intent of [
            "informational",
            "commercial",
            "transactional",
            "navigational",
          ]) {
            const vals = { fit, evergreen, pitch, intent };
            check(passesJudge(vals), ref.passesJudge(vals));
          }
    for (const volume of [null, 0, 1, 590, 1300])
      for (const difficulty of [null, 0, 25, 50, 100])
        check(
          demandScore(volume, difficulty),
          orders.ideaScore({
            keyword_volume: volume,
            keyword_difficulty: difficulty,
          }),
        );
    for (const weekly of [1, 2, 3, 4, 5, 6, 7]) {
      const limits = targets(weekly);
      check(limits.visible, ref.targetApprovedIdeas(weekly));
      check(limits.reserve, ref.backlogTarget(weekly, false));
      check(ref.backlogShort(limits.refill, weekly), false);
      check(ref.backlogShort(limits.refill - 1, weekly), true);
    }
    const now = Date.now();
    for (const age of [10, 50, 55, 56, 90])
      for (const recent of [27, 28, 29, 38]) {
        const row = {
          keyword: "a vs b",
          createdAt: new Date(now - recent * 86400000),
        };
        check(
          formatCapacity(age, [row], now),
          ref.pageTypeRoom(
            age,
            [{ ...row, createdAt: row.createdAt.toISOString() }],
            new Date(now),
          ),
        );
      }
    for (const covered of [
      "studio designs",
      "outdoor photography class 2026",
      "3d visualisations",
      "recipe ideas",
      "b2b lead nurturing",
    ])
      for (const t of [
        "studio design",
        "studio creative design",
        "3d visualizations",
        "outdoor photography class",
        "B2B lead nurturing: a practical guide",
        "independent example",
      ]) {
        const result = ref.filterCandidates(
          [
            {
              keyword: t,
              volume: 100,
              kd: 2,
              detectedLanguage: "en",
              isAnotherLanguage: false,
            },
          ],
          {
            kdCeiling: 10,
            languageCode: "en",
            blockedTopics: [],
            existingTexts: [covered],
            takenKeywords: new Set(),
          },
        );
        check(alreadyCovered(t, [covered]), result.kept.length === 0);
      }
    for (const corpus of [
      [],
      [
        "ledger money",
        "ledger audit",
        "ledger bills",
        "ledger books",
        "ledger reports",
      ],
    ])
      for (const recent of [
        ["ledger audit"],
        ["ledger audit methods", "ledger fees"],
      ]) {
        const words = ref.distinctiveWords(corpus);
        const candidates = ["ledger audit", "ledger books", "other projects"];
        check(
          firstDistinct(candidates, recent, corpus),
          Math.max(
            0,
            candidates.findIndex(
              (c) => !recent.some((r) => ref.sameSubtopic(c, r, words)),
            ),
          ),
        );
      }
  });

test("one available slot compares every distinct candidate before deciding on the winner", () => {
  const queue = { ...inventory([], []), room: 1, backlogRoom: 1 };
  const candidates = [
    "invoice terms",
    "tracking payments",
    "deferred revenue",
    "forecast costs",
  ].map((word, i) => byTerm(word, 500 - i * 50, 3, "Accounting"));
  const last = candidates[3]!;
  last.factors.push({
    label: "Page-one competition",
    points: 2,
    reason: "community",
  });
  const result = chooseIdeas(queue, candidates, [home], thresholds, false);
  expect(result.shortlist).toEqual(candidates.map((t) => t.title));
  expect(result.qualified).toEqual([last.title]);
  expect(result.selected).toEqual([last]);
  expect(
    chooseIdeas(
      { ...queue, backlogRoom: 0 },
      candidates,
      [home],
      thresholds,
      false,
    ),
  ).toMatchObject({ shortlist: [], fullAtStart: true });
});

test("a blocked attempt releases a destination and old group but never permits the same idea twice", () => {
  const prior = {
    topic: "old",
    position: 1,
    destination: home.url,
    phase: "blocked",
    googleOnly: false,
    title: "company policy",
    keyword: "company policy",
    active: true,
    createdAt: new Date(),
    draftTitles: [],
    cluster: "departments",
  };
  const next = {
    ...byTerm("signing terms", 90, 2, "Contracts"),
    action: "improve" as const,
  };
  const repeat = { ...next, id: prior.topic };
  const queue = inventory([prior], []);
  expect(queue.clusters).toEqual([]);
  expect(
    chooseIdeas(queue, [repeat, next], [home], thresholds, false).selected,
  ).toEqual([next]);
  const writing = inventory([{ ...prior, phase: "writing" }], []);
  expect(writing.room).toBe(6);
  expect(
    chooseIdeas(writing, [next], [home], thresholds, false).selected,
  ).toEqual([]);
});

test("screening and admission reserve the same pages for drafts, queued edits and backlog edits", () => {
  const topic = {
    ...byTerm("business account setup", 90, 2, "Account setup"),
    action: "improve" as const,
  };
  const decision: TopicDecision = {
    ...topic.assessment,
    id: topic.id,
    action: topic.action,
    reason: topic.reason,
    nextStep: topic.nextStep,
    url: "https://www.ledger.example/?campaign=business",
    quote: home.text,
    evidence: createHash("sha256")
      .update(discoveryEvidence(topic))
      .digest("hex"),
  };
  const prior: Entry = {
    topic: "previous",
    position: 1,
    destination: home.url,
    phase: "blocked",
    googleOnly: false,
    title: "company policy",
    keyword: "company policy",
    active: true,
    createdAt: new Date(),
    draftTitles: [],
    cluster: "departments",
  };
  const pending = {
    topic: {
      ...topic,
      id: prior.topic,
      title: prior.title,
      keywords: [
        { ...topic.keywords[0]!, keyword: prior.keyword, cluster: "Policy" },
      ],
    },
    country: "US" as const,
    addedAt: new Date().toISOString(),
    grantId: "launch",
  };
  const screens = [
    { rows: [prior], backlog: [], count: 1 },
    { rows: [{ ...prior, phase: "queued" }], backlog: [], count: 0 },
    {
      rows: [{ ...prior, draftTitles: ["Policy guide"] }],
      backlog: [],
      count: 0,
    },
    { rows: [], backlog: [pending], count: 0 },
  ];
  for (const { rows, backlog, count } of screens) {
    const queue = { ...inventory(rows, backlog), indexed: 0 };
    if (backlog.length) expect(queue.clusters).toEqual(["policy"]);
    const { screen } = screenResearch({
      queue,
      topics: [topic],
      stage: "suggestions",
      rating: null,
      raw: [],
      pages: [home],
      previous: null,
      refused: [],
      savedOnly: true,
    });
    expect(
      admittedCount(screen, [
        decision,
        { ...decision, id: "another", url: home.url },
      ]),
    ).toBe(count);
    const picks = chooseIdeas(
      queue,
      [...backlog.map((r) => r.topic), topic],
      [home],
      thresholds,
      false,
    );
    expect(picks.selected.filter((t) => t.id === topic.id)).toHaveLength(count);
    const retained = { ...topic, id: prior.topic };
    expect(
      nextReview({ ...screen, needed: 0 }, [retained, topic], [], 0, 0),
    ).toEqual([retained]);
  }
});

test("young-site topic locks apply to the top ranked slots after page-one comparison", () => {
  const topics = [
    byTerm("working capital", 1500, 3, "Finance"),
    byTerm("office chairs", 1400, 3, "Equipment"),
    byTerm("rental deposits", 1300, 3, "Leases"),
    byTerm("payment terms", 600, 3, "Finance"),
  ];
  const queue = { ...inventory([], []), room: 3, backlogRoom: 3 };
  const result = chooseIdeas(queue, topics, [home], thresholds, false);
  expect(result.shortlist).toEqual(topics.map((t) => t.title));
  expect(result.selected).toEqual(topics.slice(0, 2));
  expect(result.researchRoom).toBe(0);
  expect(
    chooseIdeas({ ...queue, ageDays: 90 }, topics, [home], thresholds, false)
      .selected,
  ).toEqual(topics.slice(0, 3));
});

test("equally valuable candidates prefer the larger measured demand before taking the shortlist", () => {
  const low = byTerm("accounts receivable", 90, 0, "Invoicing");
  const high = byTerm("unpaid bills", 100, 10, "Invoicing");
  const queue = inventory([], []);
  expect(researchTopics([low, high], queue, null, [], "initial")).toEqual([
    high,
    low,
  ]);
  expect(
    chooseIdeas(queue, [low, high], [home], thresholds, false).shortlist,
  ).toEqual([high.title, low.title]);
});

test("new guides respect near-identical Search Console rankings through position twenty", () => {
  const topic = byTerm(
    "invoice design for small businesses",
    250,
    3,
    "Billing",
  );
  const signal = {
    query: "invoice design for small businesses today",
    position: 20,
    impressions: 90,
    days: 10,
    complete: true,
    page: home.url,
    clicks: 1,
  };
  const pick = (query: string, position: number) =>
    chooseIdeas(
      inventory([], []),
      [{ ...topic, search: [{ ...signal, query, position }] }],
      [home],
      thresholds,
      false,
    ).qualified;
  expect(pick(signal.query, 20)).toEqual([]);
  expect(pick(signal.query, 21)).toEqual([topic.title]);
  expect(pick("unrelated guide", 17)).toEqual([topic.title]);
});
