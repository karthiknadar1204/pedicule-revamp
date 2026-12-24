import { expect, test } from "bun:test";
import { keywordLanguage } from "@repo/contracts";
import {
  keywordPlan,
  keywordReceipts,
  rankPlan,
  rankReceipt,
} from "../src/keyword-provider";

const market = {
  domain: "example.com",
  locationCode: 2840,
  language: "en",
  depth: 30 as const,
  keywords: ["photo editor"],
};
const id = "11151456-0696-0066-0000-002a5915da37";

function receipt(
  plan: ReturnType<typeof keywordPlan>,
  code: number,
  cost: number,
  result: object[],
) {
  return {
    status_code: 20000,
    cost,
    tasks_count: 1,
    tasks: [
      {
        id,
        status_code: code,
        cost,
        path: ["v3", ...plan.path.split("/")],
        data: plan.tasks[0],
        result_count: result.length,
        result,
      },
    ],
  };
}

test("keyword research uses a supported Labs language for the selected country", () => {
  expect(keywordLanguage("CA", "fr-CA")).toBe("fr");
  expect(keywordLanguage("US", "es")).toBe("es");
  expect(keywordLanguage("IN", "hi-IN")).toBe("hi");
  expect(keywordLanguage("IL", "ar")).toBe("ar");
  expect(keywordLanguage("DE", "en")).toBe("de");
  expect(keywordLanguage("FR", null)).toBe("fr");
});

test("Keyword discovery applies market, language and volume filters before billing", () => {
  const ideas = keywordPlan({ ...market, operation: "ideas" });
  const related = keywordPlan({ ...market, operation: "related" });
  expect(ideas.path).toBe("dataforseo_labs/google/keyword_suggestions/live");
  expect(ideas.tasks[0]).toMatchObject({
    location_code: 2840,
    language_code: "en",
    limit: 20,
    include_seed_keyword: false,
    order_by: ["keyword_info.search_volume,desc"],
  });
  expect(related.tasks[0]).toMatchObject({
    depth: 1,
    limit: 10,
    include_seed_keyword: false,
    order_by: ["keyword_data.keyword_info.search_volume,desc"],
  });
  const data = {
    keyword: "Photo Editor",
    keyword_info: { search_volume: 2500 },
    keyword_properties: { keyword_difficulty: 0 },
    search_intent_info: { main_intent: "informational" },
  };
  const first = keywordReceipts(
    ideas,
    receipt(ideas, 20000, 0.01212, [{ items: [data] }]),
  );
  const second = keywordReceipts(
    related,
    receipt(related, 20000, 0.01212, [{ items: [{ keyword_data: data }] }]),
  );
  expect(first).toEqual(second);
  expect(first[0]).toMatchObject({
    costMicros: 12120,
    metrics: [
      {
        keyword: "photo editor",
        volume: 2500,
        difficulty: 0,
        intent: "informational",
      },
    ],
  });
});

test("Batch overview preserves unknown and zero separately", () => {
  const keywords = ["editor", "editing", "absent"];
  const plan = keywordPlan({ ...market, keywords, operation: "overview" });
  expect(plan.tasks).toHaveLength(1);
  expect(plan.tasks[0]?.keywords).toEqual(keywords);
  const response = receipt(plan, 20000, 0.01224, [
    {
      items: [
        { keyword: "editor", keyword_info: { search_volume: 0 } },
        {
          keyword: "editing",
          keyword_info: null,
          keyword_properties: { keyword_difficulty: 50 },
        },
      ],
    },
  ]);
  expect(keywordReceipts(plan, response)[0]?.metrics).toEqual([
    { keyword: "editor", volume: 0, difficulty: null, intent: null },
    { keyword: "editing", volume: null, difficulty: 50, intent: null },
  ]);
  expect(() => keywordReceipts(plan, { ...response, cost: 0.012 })).toThrow();
  expect(() => keywordReceipts(plan, { ...response, tasks: [] })).toThrow();
});

test("Domain strength uses rank on a 100-point scale and preserves unavailable data", () => {
  const plan = keywordPlan({ ...market, operation: "domain" });
  expect(
    keywordReceipts(
      plan,
      receipt(plan, 20000, 0.024036, [
        { rank: 227, referring_domains: 31, backlinks: 305 },
      ]),
    )[0],
  ).toMatchObject({
    costMicros: 24036,
    strength: { rating: 23, backlinks: 305, referringDomains: 31 },
  });
  expect(
    keywordReceipts(plan, receipt(plan, 20000, 0.024, []))[0]?.strength,
  ).toEqual({ rating: null, backlinks: null, referringDomains: null });
  expect(
    keywordReceipts(plan, { cost: 0, tasks_count: 0, status_code: 40210 }),
  ).toEqual([{ status: "failed", id: null, costMicros: 0, code: 40210 }]);
});

test("Ranking requests reject higher-priced operators and preserve submission order", () => {
  const rank = (keywords: string[]) =>
    keywordPlan({ ...market, operation: "rank", keywords });
  for (const word of [
    "site:example.com",
    "site%3Aexample.com",
    "filetype：pdf",
  ])
    expect(() => rank([word])).toThrow();
  const group = Array.from({ length: 30 }, (_, i) => "group " + i);
  expect(rank(group.slice(0, 6)).tasks).toHaveLength(6);
  expect(() => rank(group.slice(0, 7))).toThrow();
  expect(
    keywordPlan({ ...market, operation: "overview", keywords: group }).tasks[0],
  ).toMatchObject({ keywords: group });
  expect(() =>
    keywordPlan({
      ...market,
      operation: "overview",
      keywords: [...group, "extra"],
    }),
  ).toThrow();
  const plan = rank(["photo editor", "image editor"]);
  expect(plan.tasks[0]).toMatchObject({
    priority: 1,
    depth: 30,
    max_crawl_pages: 3,
    resolve_poisoned_results: true,
  });
  const rows = plan.tasks.map((data, i) => ({
    data,
    id: crypto.randomUUID(),
    cost: i === 0 ? 0.0006 : 0,
    status_code: i === 0 ? 20100 : 40501,
    path: ["v3", "serp", "google", "organic", "task_post"],
  }));
  const response = {
    cost: 0.0006,
    status_code: 20000,
    tasks_count: 2,
    tasks: [rows[1], rows[0]],
  };
  expect(keywordReceipts(plan, response)).toEqual([
    {
      id: rows[0]?.id ?? null,
      status: "pending",
      costMicros: 600,
      code: 20100,
    },
    { id: rows[1]?.id ?? null, status: "failed", costMicros: 0, code: 40501 },
  ]);
  expect(() =>
    keywordReceipts(plan, { ...response, tasks: [rows[0], rows[0]] }),
  ).toThrow();
});

test("Rank collection only accepts the saved task, never bills twice and keeps organic positions", () => {
  const get = rankPlan(id, 600);
  expect(() => rankPlan("../task_post", 600)).toThrow();
  for (const code of [40601, 40602])
    expect(keywordReceipts(get, receipt(get, code, 0, []))[0]).toEqual({
      id,
      status: "pending",
      costMicros: 0,
      code,
    });
  const item = {
    type: "organic",
    rank_absolute: 3,
    rank_group: 1,
    title: "Editor",
    url: "https://www.example.com/edit",
  };
  const result = {
    items: [
      { ...item, type: "paid", rank_absolute: 1 },
      { ...item, url: "javascript:alert(0)" },
      {
        ...item,
        url: "https://www.google.com/goto?url=x",
        rank_absolute: 5,
        breadcrumb: "https://sub.example.com › Products",
      },
      item,
    ],
  };
  expect(
    keywordReceipts(get, receipt(get, 20000, 0, [result]))[0]?.results,
  ).toEqual([
    { domain: "example.com", title: "Editor", position: 3, url: item.url },
    {
      domain: "sub.example.com",
      title: "Editor",
      position: 5,
      url: "https://www.google.com/goto?url=x",
    },
  ]);
  expect(
    keywordReceipts(get, receipt(get, 20000, 0.0006, [result]))[0],
  ).toMatchObject({ status: "complete", costMicros: 0 });
  expect(() =>
    keywordReceipts(get, receipt(get, 20000, 0.0012, [result])),
  ).toThrow();
  expect(() =>
    keywordReceipts(
      rankPlan(crypto.randomUUID(), 600),
      receipt(get, 20000, 0, [result]),
    ),
  ).toThrow();
});

test("country-specific checks recover page-one questions, related queries and deeper rankings", () => {
  const plan = keywordPlan({
    ...market,
    language: "fr",
    locationCode: 2250,
    depth: 100,
    operation: "rank",
  });
  expect(plan.tasks[0]).toMatchObject({
    depth: 100,
    max_crawl_pages: 10,
    language_code: "fr",
    location_code: 2250,
  });
  const get = rankPlan(id, 6600);
  expect(get.path).toBe("serp/google/organic/task_get/advanced/" + id);
  const data = receipt(get, 20000, 0, [
    {
      items: [
        {
          type: "people_also_ask",
          items: [{ title: "Comment retoucher une photo ?" }],
        },
        { type: "related_searches", items: ["logiciel photo"] },
        { type: "discussions_and_forums" },
        { type: "ai_overview" },
        {
          type: "organic",
          url: "https://exemple.fr/",
          rank_absolute: 32,
          title: "Studio",
        },
      ],
    },
  ]);
  expect(keywordReceipts(get, data)[0]).toMatchObject({
    peopleAlsoAsk: ["Comment retoucher une photo ?"],
    relatedSearches: ["logiciel photo"],
    forumBlocks: 1,
    aiOverview: true,
    results: [{ position: 32, domain: "exemple.fr" }],
  });
});

test("a shorter Google result settles the original ranking task at its lower final cost", () => {
  const plan = rankPlan(id, 6600);
  const result = [{ items: [] }];
  const settled = rankReceipt(plan, receipt(plan, 20000, 0.006, result));
  expect(settled).toMatchObject({ status: "complete", costMicros: 6000, id });
  expect(rankReceipt(plan, receipt(plan, 20000, 0, result)).costMicros).toBe(
    6600,
  );
  expect(rankReceipt(plan, receipt(plan, 40602, 0, [])).costMicros).toBe(6600);
  expect(() =>
    rankReceipt(plan, receipt(plan, 20000, 0.0072, result)),
  ).toThrow();
  expect(() =>
    rankReceipt(plan, { ...receipt(plan, 20000, 0.006, result), cost: 0.0054 }),
  ).toThrow();
});

test("automatic ideas use filtered suggestions and retain only matching detected languages", () => {
  const plan = keywordPlan({ ...market, operation: "suggestions" });
  expect(plan.path).toBe("dataforseo_labs/google/keyword_suggestions/live");
  expect(plan.tasks[0]).toMatchObject({
    limit: 100,
    keyword: "photo editor",
    location_code: 2840,
    language_code: "en",
    filters: [
      ["keyword_info.search_volume", ">", 0],
      "and",
      ["keyword_properties.is_another_language", "=", false],
    ],
    order_by: ["keyword_info.search_volume,desc"],
  });
  const items = ["es", "fr", "en_GB", "en-US", null].map((language, i) => ({
    keyword: "phrase " + i,
    keyword_properties: {
      detected_language: language,
      is_another_language: false,
    },
  }));
  const [result] = keywordReceipts(
    plan,
    receipt(plan, 20000, 0.0126, [{ items }]),
  );
  expect(result?.metrics?.map((row) => row.keyword)).toEqual([
    "phrase 2",
    "phrase 3",
    "phrase 4",
  ]);
});

test("bulk difficulty uses a single receipt and keeps absent, zero and invalid scores separate", () => {
  const terms = Array.from({ length: 200 }, (_, i) => "metric " + i);
  const plan = keywordPlan({
    ...market,
    keywords: terms,
    operation: "difficulty",
  });
  expect(plan.path).toBe("dataforseo_labs/google/bulk_keyword_difficulty/live");
  expect(plan.tasks).toHaveLength(1);
  expect(plan.tasks[0]).toMatchObject({
    keywords: terms,
    location_code: 2840,
    language_code: "en",
  });
  expect(() =>
    keywordPlan({
      ...market,
      keywords: [...terms, "extra"],
      operation: "difficulty",
    }),
  ).toThrow();
  const items = [
    { keyword: "metric 0", keyword_difficulty: 0 },
    { keyword: "metric 1", keyword_difficulty: 72 },
    { keyword: "metric 2", keyword_difficulty: 101 },
    { keyword: "metric 3" },
  ];
  const [result] = keywordReceipts(
    plan,
    receipt(plan, 20000, 0.01248, [{ items }]),
  );
  expect(result?.metrics?.map((row) => row.difficulty)).toEqual([
    0,
    72,
    null,
    null,
  ]);
  expect(result?.costMicros).toBe(12480);
});

test("a shortlisted query requests the live first page with async AI overviews and settles its charge immediately", () => {
  const input = {
    ...market,
    depth: 10 as const,
    operation: "snapshot" as const,
  };
  const plan = keywordPlan(input);
  expect(plan.path).toBe("serp/google/organic/live/advanced");
  expect(plan.tasks[0]).toMatchObject({
    keyword: "photo editor",
    location_code: 2840,
    language_code: "en",
    depth: 10,
    load_async_ai_overview: true,
  });
  expect(() => keywordPlan({ ...input, depth: 100 })).toThrow();
  expect(() =>
    keywordPlan({ ...input, keywords: ["site:example.com"] }),
  ).toThrow();
  expect(() =>
    keywordPlan({ ...input, keywords: ["first term", "second term"] }),
  ).toThrow();
  const result = {
    items: [
      {
        type: "organic",
        rank_absolute: 1,
        url: "https://example.com/a",
        title: "A",
      },
      { type: "discussions_and_forums" },
      { type: "ai_overview" },
    ],
  };
  const [check] = keywordReceipts(plan, receipt(plan, 20000, 0.006, [result]));
  expect(check).toMatchObject({
    status: "complete",
    code: 20000,
    costMicros: 6000,
    results: [
      {
        position: 1,
        url: "https://example.com/a",
        title: "A",
        domain: "example.com",
      },
    ],
    aiOverview: true,
    forumBlocks: 1,
  });
});
