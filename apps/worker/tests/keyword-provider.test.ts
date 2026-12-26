import { expect, test } from "bun:test";
import {
  bestRank,
  keywordQuoteMicros,
  type KeywordInput,
} from "@repo/contracts";
import {
  keywordPlan,
  keywordRates,
  keywordReceipt,
  rankPlan,
  retryDepths,
  retryableRejection,
  runKeyword,
} from "../src/keyword-provider";
import { interrupted } from "../src/keyword-receipt";
import { mergeSuggestions, suggestionQueries } from "../src/keyword-suggest";

const input: KeywordInput = {
  operation: "overview",
  country: "DE",
  language: "en",
  domain: "example.org",
  keywords: ["Studio"],
  depth: 10,
  sweep: false,
  limit: 100,
  tag: crypto.randomUUID(),
};
const id = crypto.randomUUID();
type Plan = ReturnType<typeof keywordPlan>;
function response(plan: Plan, status: number, cost: number, result: unknown[]) {
  return {
    status_code: 20000,
    cost,
    tasks_count: 1,
    tasks: [
      {
        id,
        path: ["v3", ...plan.path.split("/")],
        data: { tag: plan.tag },
        status_code: status,
        cost,
        result_count: result.length,
        result,
      },
    ],
  };
}

test("project rates apply to matching operations and fall back separately when missing or incomplete", () => {
  const page = (cost: number) => ({
    priority_normal: [{ cost_type: "per_request", cost }],
  });
  const rates = keywordRates({
    serp: {
      task_post: page(0.001),
      live: { advanced: page(0.003), regular: page(0.0015) },
    },
    dataforseo_labs: {
      keyword_overview: {
        live: {
          priority_normal: [
            ...page(0.01).priority_normal,
            { cost_type: "per_result", cost: 0.0001 },
          ],
        },
      },
      related_keywords: { live: page(0.003) },
    },
    backlinks: { summary: { live: page(-1) } },
  });
  const quote = (operation: KeywordInput["operation"]) =>
    keywordQuoteMicros({ ...input, operation }, rates);
  expect(quote("volume")).toBe(10100);
  expect(quote("overview")).toBe(10100);
  expect(quote("related")).toBe(24000);
  expect(quote("domain")).toBe(24036);
  expect(quote("rank")).toBe(2000);
  expect(quote("live")).toBe(3000);
  expect(quote("snapshot")).toBe(9000);
  expect(keywordRates(null)).toEqual({});
  expect(keywordQuoteMicros(input, {})).toBe(keywordQuoteMicros(input));
});

test("overview and volume share a request and retain zero, missing and foreign-language evidence correctly", () => {
  const plan = keywordPlan({
    ...input,
    keywords: [
      "Studio",
      "studio",
      "  ",
      "photo",
      "boat",
      "home",
      "x".repeat(81),
    ],
  });
  expect(plan.task).toMatchObject({
    location_code: 2276,
    language_code: "en",
    keywords: ["studio", "photo", "boat", "home"],
  });
  expect(keywordPlan({ ...input, operation: "volume" }).path).toBe(plan.path);
  const result = keywordReceipt(
    plan,
    response(plan, 20000, 0.01248, [
      {
        items: [
          {
            keyword: "Studio",
            keyword_info: { search_volume: 0, cpc: 0, competition: 0.6 },
            keyword_properties: {
              keyword_difficulty: 0,
              detected_language: "en",
              is_another_language: false,
            },
          },
          { keyword: "photo", keyword_info: { search_volume: 20 } },
          { keyword: "boat", keyword_properties: { detected_language: "de" } },
          {
            keyword: "home",
            keyword_properties: { is_another_language: true },
          },
        ],
      },
    ]),
  );
  expect(result).toMatchObject({
    id,
    status: "complete",
    costMicros: 12480,
    returned: 4,
  });
  expect(result.metrics).toHaveLength(2);
  expect(result.metrics?.[0]).toMatchObject({
    keyword: "studio",
    volume: 0,
    cpc: 0,
    competition: 0.6,
    difficulty: 0,
    detectedLanguage: "en",
    otherLanguage: false,
  });
  expect(result.metrics?.[1]).toMatchObject({
    keyword: "photo",
    volume: 20,
    difficulty: null,
  });
});

test("bulk difficulty and overview enforce independent transport limits and preserve unknown values", () => {
  const terms = Array.from({ length: 1001 }, (_, i) => "term " + i);
  const plan = keywordPlan({
    ...input,
    operation: "difficulty",
    keywords: terms.slice(0, 1000),
  });
  expect(plan.path).toEndWith("/bulk_keyword_difficulty/live");
  expect(plan.task?.keywords).toHaveLength(1000);
  expect(() =>
    keywordPlan({ ...input, operation: "difficulty", keywords: terms }),
  ).toThrow();
  expect(
    keywordPlan({ ...input, keywords: terms.slice(0, 700) }).task?.keywords,
  ).toHaveLength(700);
  expect(() =>
    keywordPlan({ ...input, keywords: terms.slice(0, 701) }),
  ).toThrow();
  const result = keywordReceipt(
    plan,
    response(plan, 20000, 0.01236, [
      {
        items: [
          { keyword: "term 0", keyword_difficulty: 0 },
          { keyword: "term 1", keyword_difficulty: 101 },
          { keyword: "term 2" },
        ],
      },
    ]),
  );
  expect(result.metrics?.map((m) => m.difficulty)).toEqual([0, null, null]);
});

test("suggestions and related-keyword requests use distinct filters and preserve raw returned count", () => {
  for (const operation of ["suggestions", "related"] as const) {
    const req = { ...input, operation };
    const plan = keywordPlan(req);
    const nested = operation === "related";
    const prefix = nested ? "keyword_data." : "";
    expect(plan.task).toMatchObject({
      keyword: "studio",
      limit: 100,
      filters: [
        [prefix + "keyword_info.search_volume", ">", 0],
        "and",
        [prefix + "keyword_properties.is_another_language", "=", false],
      ],
      order_by: [prefix + "keyword_info.search_volume,desc"],
    });
    expect(keywordQuoteMicros(req)).toBe(24000);
    const items = [
      ["studio lights", 10],
      ["Studio lights", 90],
      ["studio photo", 0],
    ].map(([keyword, volume]) => {
      const data = {
        keyword,
        keyword_info: { search_volume: volume, cpc: 1.25 },
        keyword_properties: { keyword_difficulty: 22 },
        search_intent_info: { main_intent: "commercial" },
      };
      return nested ? { keyword_data: data } : data;
    });
    const row = keywordReceipt(
      plan,
      response(plan, 20000, 0.01236, [{ items }]),
    );
    expect(row.returned).toBe(3);
    expect(row.metrics).toHaveLength(1);
    expect(row.metrics?.[0]).toMatchObject({
      keyword: "studio lights",
      volume: 90,
      cpc: 1.25,
      difficulty: 22,
      intent: "commercial",
    });
  }
});

test("an empty successful backlink lookup has zero authority, a failed task has no strength", () => {
  const plan = keywordPlan({ ...input, operation: "domain" });
  const empty = keywordReceipt(plan, response(plan, 20000, 0.024, []));
  expect(empty.strength).toEqual({
    rating: 0,
    backlinks: 0,
    referringDomains: 0,
    referringMainDomains: 0,
    spamScore: null,
  });
  const present = keywordReceipt(
    plan,
    response(plan, 20000, 0.024036, [
      {
        rank: 227,
        referring_domains: 14,
        referring_main_domains: 10,
        backlinks: 44,
        backlinks_spam_score: 4,
      },
    ]),
  );
  expect(present.strength).toMatchObject({
    rating: 23,
    backlinks: 44,
    referringDomains: 14,
    referringMainDomains: 10,
    spamScore: 4,
  });
  const failed = keywordReceipt(plan, response(plan, 40210, 0, []));
  expect(failed.failure).toBe("balance");
  expect(failed.strength).toBeUndefined();
  expect(
    keywordReceipt(plan, response(plan, 20000, 0.024, [{ rank: 1001 }])),
  ).toMatchObject({ status: "failed", failure: "invalid", costMicros: 24000 });
});

test("snapshot features include dated redirects, questions, related searches and unique AI sources", () => {
  const plan = keywordPlan({ ...input, operation: "snapshot" });
  expect(plan.task).toMatchObject({ depth: 10, load_async_ai_overview: true });
  const items = [
    {
      type: "organic",
      rank_absolute: 4,
      url: "https://www.google.com/goto?url=opaque",
      domain: "google.com",
      breadcrumb: "https://blog.example.org › Photos",
      timestamp: "2026-10-03 00:00:00 +00:00",
    },
    {
      type: "organic",
      rank_absolute: 1,
      url: "https://notexample.org/",
      domain: "notexample.org",
    },
    {
      type: "people_also_ask",
      items: [
        { title: "Camera?" },
        { seed_question: "Lens?" },
        { title: "Camera?" },
      ],
    },
    { type: "related_searches", items: ["lighting", { title: "lighting" }] },
    { type: "discussions_and_forums" },
    { type: "discussions_and_forums" },
    {
      type: "ai_overview",
      references: [{ url: "https://example.org/", title: "First" }],
      items: [
        {
          references: [
            { url: "https://example.org/" },
            { domain: "other.org", source: "Second" },
          ],
        },
      ],
    },
  ];
  const row = keywordReceipt(plan, response(plan, 20000, 0.006, [{ items }]));
  expect(row).toMatchObject({
    aiOverview: true,
    forumBlocks: 2,
    peopleAlsoAsk: ["Camera?", "Lens?"],
    relatedSearches: ["lighting"],
  });
  expect(bestRank(row.results!, "example.org")).toMatchObject({
    position: 4,
    domain: "blog.example.org",
    publishedAt: "2026-10-03 00:00:00 +00:00",
  });
  expect(row.aiReferences).toEqual([
    { url: "https://example.org/", domain: "example.org", title: "First" },
    { url: null, domain: "other.org", title: "Second" },
  ]);
});

test("posted and collected tasks settle one charge even after pending or repeated collection", () => {
  const req = {
    ...input,
    operation: "rank" as const,
    depth: 100 as const,
    sweep: true,
  };
  const post = keywordPlan(req);
  expect(post.task).toMatchObject({
    priority: 1,
    depth: 100,
    max_crawl_pages: 10,
    load_async_ai_overview: true,
  });
  const stored = keywordReceipt(post, response(post, 20100, 0.0072, []));
  expect(stored).toMatchObject({
    id,
    status: "pending",
    costMicros: keywordQuoteMicros(req),
  });
  const plan = rankPlan(id, stored.costMicros, true, input.tag);
  expect(() => rankPlan(id, 1000, false, "")).toThrow();
  expect(plan.path).toContain("/task_get/advanced/");
  for (const code of [40601, 40602])
    expect(keywordReceipt(plan, response(plan, code, 0, []))).toMatchObject({
      id,
      status: "pending",
      costMicros: 7200,
    });
  const settled = response(plan, 20000, 0.0066, [
    { items: [{ type: "organic", domain: "example.org", rank_absolute: 32 }] },
  ]);
  const row = keywordReceipt(plan, settled);
  expect(row).toMatchObject({
    id,
    status: "complete",
    costMicros: 6600,
    aiOverview: false,
    aiReferences: [],
  });
  expect(bestRank(row.results!, "example.org")?.position).toBe(32);
  expect(keywordReceipt(plan, settled)).toEqual(row);
  const echo = keywordReceipt(plan, response(plan, 20000, 0, [{ items: [] }]));
  expect(echo.costMicros).toBe(7200);
  expect(
    keywordReceipt(plan, response(plan, 20000, 0.008, [{ items: [] }])),
  ).toMatchObject({ id, status: "pending", costMicros: 7200 });
  expect(keywordReceipt(plan, response(plan, 40601, 0.001, []))).toMatchObject({
    id,
    status: "pending",
    costMicros: 7200,
  });
  const regular = rankPlan(id, 6600, false, input.tag);
  expect(regular.path).toContain("/task_get/regular/");
  expect(
    keywordReceipt(regular, response(regular, 20000, 0, [{ items: [] }]))
      .aiOverview,
  ).toBeUndefined();
  expect(interrupted(plan, 503)).toMatchObject({
    status: "pending",
    id,
    costMicros: 7200,
  });
  for (const change of [
    { id: crypto.randomUUID() },
    { data: { tag: crypto.randomUUID() } },
    { path: ["v3", "wrong"] },
  ]) {
    const wrong = { ...settled, tasks: [{ ...settled.tasks[0], ...change }] };
    expect(keywordReceipt(plan, wrong)).toMatchObject({
      status: "pending",
      id,
      costMicros: 7200,
    });
  }
});

test("only confirmed free rejections retry, ambiguous POSTs never auto-replay", async () => {
  const plan = keywordPlan(input);
  const failed = (code: number, cost: number) =>
    keywordReceipt(plan, response(plan, code, cost, []));
  expect(retryableRejection(failed(40101, 0))).toBeTrue();
  expect(retryableRejection(failed(50000, 0))).toBeTrue();
  expect(retryableRejection(failed(40101, 0.001))).toBeFalse();
  expect(retryableRejection(failed(40101, 0.0000001))).toBeFalse();
  expect(retryableRejection(failed(40210, 0))).toBeFalse();
  expect(interrupted(plan, 503).status).toBe("uncertain");
  expect(interrupted(plan, 0).status).toBe("uncertain");
  expect(
    keywordReceipt(plan, { ...response(plan, 20000, 0.012, []), cost: 0.1 })
      .status,
  ).toBe("uncertain");
  expect(
    keywordReceipt(
      plan,
      response(plan, 20000, 0.012, [{ items_count: 1, items: null }]),
    ).status,
  ).toBe("failed");
  expect(await runKeyword("", input)).toMatchObject({
    status: "failed",
    failure: "credentials",
    costMicros: 0,
  });
  expect(retryDepths({ ...input, operation: "live", depth: 100 })).toEqual([
    100, 100, 30, 10,
  ]);
  expect(retryDepths({ ...input, operation: "rank", depth: 30 })).toEqual([30]);
  for (const keyword of [
    "site:example.org",
    "site%3aexample.org",
    "site：example.org",
  ])
    expect(() =>
      keywordPlan({ ...input, operation: "live", keywords: [keyword] }),
    ).toThrow();
  expect(() =>
    keywordPlan({ ...input, country: "IL", language: "ar" }),
  ).toThrow();
});

test("free phrase expansion keeps modifier order and partial successes without repeating a seed", async () => {
  expect(suggestionQueries(" Photo ", ["how", "for", "vs"])).toEqual([
    "photo",
    "how photo",
    "photo for",
    "photo vs",
  ]);
  const batches = await Promise.allSettled([
    Promise.resolve(["Photo", "photo studio"]),
    Promise.reject(new Error("unavailable")),
    Promise.resolve(["PHOTO Studio", "photo lens"]),
  ]);
  expect(mergeSuggestions("photo", batches)).toEqual([
    "photo studio",
    "photo lens",
  ]);
});
