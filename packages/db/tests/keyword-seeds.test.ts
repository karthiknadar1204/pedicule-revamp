import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import type { KeywordCountry, KeywordMetric } from "@repo/contracts";
import {
  authSchema,
  googleService,
  libraryService,
  openDatabase,
  siteService,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";
import { automationKeywordSeeds, keywordSeeds } from "../src/keyword-seeds";
import { keywordThresholds, planKeywords } from "../src/keyword-planner";
import {
  keywordEvidence,
  nextKeywordWork,
  researchPlan,
} from "../src/keyword-research";
import type { KeywordRun } from "../src/keyword-schema";
import { tenant } from "../src/tenant";

test("research uses current owned pages, approved questions, confirmed rivals and relevant local queries", async () => {
  const config = readDatabaseConfig(process.env);
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED]) {
    if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
      throw new Error("Keyword tests require local PostgreSQL");
  }
  const api = openDatabase(config);
  const owner = connect(DATABASE_URL_UNPOOLED, 1);
  const id = randomUUID();
  const user = {
    id,
    email: id + "@example.org",
    name: "Owner",
    emailVerified: true,
    createdAt: new Date(),
  };
  const url = "https://studio.invalid/";
  try {
    await api.db.insert(authSchema.user).values(user);
    const workspace = workspaceService(api, user);
    const { id: w } = await workspace.createWorkspace("Research");
    const { id: p } = await workspace.createProject(w, "Studio");
    const { id: other } = await workspace.createProject(w, "Other");
    const discover = (country: KeywordCountry, projectId: string) =>
      tenant(api, user).scoped(w, projectId, "read", (tx) =>
        keywordSeeds(tx, { workspaceId: w, projectId, country }),
      );
    const automatic = (country: KeywordCountry, projectId: string) =>
      tenant(api, user).scoped(w, projectId, "read", (tx) =>
        automationKeywordSeeds(tx, { workspaceId: w, projectId, country }),
      );
    const site = siteService(api, user, w, p);
    await site.add({ url });
    await site.save({
      company: "Studio",
      market: "India",
      language: "en",
      timeZone: "Asia/Kolkata",
      reviewed: true,
      products: ["Studio AI Photo Editor"],
      description: "Studio is an AI photo editor for product photos.",
      exclusions: ["/private"],
      subdomains: [],
    });
    const library = libraryService(api, user, w, p);
    const { id: buyerId } = await library.saveLabel("buyers", null, {
      name: "Sellers",
      evidence: "Interviews",
    });
    const { id: topicId } = await library.saveLabel("topics", null, {
      name: "Product photo editing",
      evidence: "Customer questions",
    });
    const { products } = await library.get();
    const questions = await library.importQuestions(
      [
        "Which tools can remove a product photo background?",
        "What works for creating product listing images?",
        "Which tools can make product photography look consistent?",
        "How can I turn a plain product shot into a realistic photo?",
      ].map((text) => ({
        text,
        productId: products[0]!.id,
        buyerId,
        topicId,
        language: "en",
        market: "India",
        journey: "decision",
        intent: "Buy",
        constraints: "",
        targetUrl: url,
        source: "manual",
        track: "monitoring",
        evidence: "Support",
      })),
    );
    expect(questions.imported).toBe(4);
    const items = (await library.get()).prompts.map(({ id, revision }) => ({
      id,
      revision,
    }));
    const rival = {
      name: "Orbit",
      confirmed: true,
      domains: ["www.orbit.invalid"],
      exclusions: [],
      aliases: [],
      evidence: "Support",
    };
    await library.saveRival(null, rival);
    await library.saveRival(null, {
      ...rival,
      name: "Draft",
      domains: ["draft.invalid"],
      confirmed: false,
    });
    const before = await discover("IN", p);
    expect(
      before.seeds.every((s) => !s.track && s.source !== "Buyer question"),
    ).toBe(true);
    expect(before.competitors).toEqual(["orbit.invalid"]);
    expect(before.seeds.map((s) => s.keyword)).toContain("orbit alternatives");
    await library.review({ items, status: "approved" });
    const scan = randomUUID();
    await owner`insert into tasks(id,workspace_id,project_id,requester_id,request_key,kind,period,status,result,finished_at)
      values (${scan},${w},${p},${id},${randomUUID()},'site_crawl','all','completed','{}',now())`;
    await owner`insert into site_crawls(workspace_id,project_id,task_id,checkpoint)
      values (${w},${p},${scan},'{"url":"https://studio.invalid/","exclusions":["/private"]}')`;
    await owner`insert into site_content_versions(workspace_id,project_id,url,version,data)
      values (${w},${p},${url},1,'{"purpose":"home","title":"AI Photo Editor for Products, Portraits & Old Photos | Studio","headings":["Product collages","Photo background replacement","Wedding photo filters","Watercolor photo styles","Bulk photo exporter","Document photo repair","Product catalog layouts","Photo lighting presets","Portrait photo editor","Photo print sizes","Group photo retouching","Photo cropping"]}')`;
    await owner`insert into site_crawl_pages(workspace_id,project_id,task_id,url,version)
      values (${w},${p},${scan},${url},1)`;
    const refresh = randomUUID();
    await owner`insert into tasks(id,workspace_id,project_id,requester_id,request_key,kind,period)
      values (${refresh},${w},${p},${id},${randomUUID()},'site_crawl','all')`;
    await owner`insert into site_crawls(workspace_id,project_id,task_id,checkpoint)
      values (${w},${p},${refresh},'{"url":"https://studio.invalid/","exclusions":["/private"]}')`;
    const duringRefresh = await discover("IN", p);
    expect(duringRefresh.seeds[0]).toEqual({
      keyword: "ai photo editor",
      source: "Website",
      track: true,
    });
    expect(duringRefresh.seeds.map((s) => s.keyword)).toEqual(
      expect.arrayContaining([
        "product photo background",
        "product listing images",
        "product photography",
        "product shot",
      ]),
    );
    const google = googleService(
      api,
      user,
      w,
      p,
      randomBytes(32).toString("base64"),
    );
    const grant = await google.connect(
      {
        subject: randomUUID(),
        email: user.email,
        services: ["search"],
        scopes: ["webmasters.readonly"],
        accessToken: randomUUID(),
        refreshToken: randomUUID(),
        expiresAt: new Date(Date.now() + 3600000),
      },
      ["search"],
    );
    const link = await google.link(grant, {
      service: "search",
      id: "sc-domain:studio.invalid",
      name: "Studio",
      siteUrl: url,
      timeZone: "America/Los_Angeles",
      streamId: null,
    });
    await owner`update property_links set date_from=current_date-27,date_to=current_date where id=${link}`;
    for (const [key, source, country] of [
      ["photo restoration", url, "ind"],
      ["product photography", url, "usa"],
      ["photo background", "https://clerk.studio.invalid/", "ind"],
      ["photo effects", url + "private", "ind"],
      ["unrelated payment gateway", url, "ind"],
      ["site:editor %", url, "ind"],
      ["AI-photo Editor", url, "ind"],
      ["AI photo editors", url, "ind"],
    ] as const) {
      await owner`insert into search_daily(workspace_id,project_id,link_id,date,report,key,source,country,device,dimension,published,clicks,impressions)
        values (${w},${p},${link},current_date,'pairs',${key},${source},${country},'DESKTOP',${randomUUID()},true,1,${key === "AI photo editors" ? 30 : 20})`;
    }
    const result = await discover("IN", p);
    expect(result.seeds.filter((s) => s.track).map((s) => s.keyword)).toEqual([
      "ai photo editors",
      "photo restoration",
      "product photo editing",
    ]);
    expect(
      result.seeds.find((s) => s.keyword === "product photo editing")?.source,
    ).toBe("Buyer question");
    expect(
      result.seeds.filter((s) => s.keyword.startsWith("ai photo editor")),
    ).toHaveLength(1);
    const us = await discover("US", p);
    expect(us.seeds.filter((s) => s.track).map((s) => s.keyword)).toEqual([
      "product photography",
      "ai photo editor",
      "product photo editing",
    ]);
    expect(us.seeds[1]?.source).toBe("Website");
    expect(await discover("US", other)).toEqual({
      language: "en",
      domain: null,
      competitors: [],
      seeds: [],
    });
    const broad = await automatic("IN", p);
    expect(broad.seeds.length).toBeGreaterThan(10);
    expect(broad.seeds.filter((seed) => seed.track).length).toBeGreaterThan(3);
    expect(broad.seeds.map((seed) => seed.keyword)).toEqual(
      expect.arrayContaining([
        "photo cropping",
        "product catalog layouts",
        "photo restoration",
      ]),
    );
    for (const excluded of [
      "site:editor %",
      "unrelated payment gateway",
      "photo background",
      "photo effects",
      "draft alternatives",
    ])
      expect(broad.seeds.map((seed) => seed.keyword)).not.toContain(excluded);
    const plan = planKeywords({
      room: 1,
      runs: [],
      seeds: broad.seeds,
      approved: broad.seeds.map((s) => s.keyword),
      excluded: [],
      proposed: Array.from({ length: 50 }, (_, i) => "camera model " + i),
      now: Date.now(),
      language: broad.language,
      phase: "propose",
    });
    expect(plan.seeds).toHaveLength(30);
    expect(plan.seeds.some((seed) => seed.track)).toBe(false);
    expect(plan.expand.length).toBeLessThanOrEqual(8);
    expect(plan.expand.length).toBeGreaterThan(0);
    const first = nextKeywordWork({
      runs: [],
      cycleRunIds: [],
      language: broad.language,
      domain: broad.domain!,
      now: Date.now(),
      plan,
      shortlist: [],
      room: 6,
      needed: 8,
    });
    expect(first.steps.map((s) => s.operation)).toEqual(["overview", "domain"]);
    expect(first.steps[0]?.keywords).toHaveLength(30);
    expect(result.seeds.length).toBeLessThanOrEqual(10);
    expect((await automatic("IN", other)).seeds).toEqual([]);
    const hindi = siteService(api, user, w, other);
    await hindi.add({ url: "https://merchant.invalid/" });
    await hindi.save({
      company: "Merchant",
      market: "India",
      language: "hi",
      timeZone: "Asia/Kolkata",
      reviewed: true,
      products: ["दुकान का प्रबंधन"],
      description: "बिक्री प्रबंधन। ग्राहक खाता बही।",
      exclusions: [],
      subdomains: [],
    });
    const next = await automatic("IN", other);
    expect(next.language).toBe("hi");
    expect(next.seeds.map((seed) => seed.keyword)).toEqual(
      expect.arrayContaining([
        "दुकान का प्रबंधन",
        "बिक्री प्रबंधन",
        "ग्राहक खाता बही",
      ]),
    );
    await library.review({ items, status: "paused" });
    await google.invalidate(grant);
    const after = await discover("IN", p);
    expect(after.seeds.map((s) => s.source)).not.toContain("Buyer question");
    expect(after.seeds.map((s) => s.source)).not.toContain("Search Console");
  } finally {
    await owner`delete from "user" where id=${id}`;
    await Promise.all([owner.close(), api.close()]);
  }
}, 30000);

test("domain strength and measured search demand widen when too few candidates clear the current floor", () => {
  const terms = [
    { intent: "informational", volume: 90, difficulty: 13 },
    { intent: "commercial", volume: 10, difficulty: 10 },
    { intent: "navigational", volume: 10000, difficulty: 0 },
    { intent: "transactional", volume: 1000, difficulty: 0 },
    { intent: "commercial", volume: 1000, difficulty: null },
  ];
  expect(keywordThresholds(terms, 10, 1)).toEqual({
    minVolume: 50,
    maxDifficulty: 15,
  });
  expect(keywordThresholds(terms, 10, 2)).toEqual({
    minVolume: 10,
    maxDifficulty: 20,
  });
  expect(
    keywordThresholds(
      [...terms, { intent: "commercial", volume: 20, difficulty: 11 }],
      10,
      2,
    ),
  ).toEqual({ minVolume: 20, maxDifficulty: 20 });
  expect(keywordThresholds(terms, null, 1)).toEqual({
    minVolume: 20,
    maxDifficulty: 15,
  });
  expect(keywordThresholds(terms.slice(1), null, 1)).toEqual({
    minVolume: 10,
    maxDifficulty: 15,
  });
  expect(keywordThresholds(terms.slice(2), 40, 1)).toEqual({
    minVolume: 10,
    maxDifficulty: 40,
  });
});

function previousResearch() {
  const now = Date.UTC(2026, 11, 24);
  const receipt = {
    id: randomUUID(),
    costMicros: 14000,
    code: 20000,
    status: "complete",
  } as const;
  const prior: KeywordRun = {
    id: randomUUID(),
    workspaceId: randomUUID(),
    projectId: randomUUID(),
    actorId: randomUUID(),
    connectionId: randomUUID(),
    analysisId: null,
    version: 1,
    domain: "site.invalid",
    country: "US",
    settings: "en",
    period: "2026-12",
    status: "partial",
    reservedMicros: 0,
    reservedUnits: 0,
    spentMicros: 70000,
    spentUnits: 5,
    lease: null,
    createdAt: new Date(now),
    nextAt: new Date(now),
    steps: [
      {
        operation: "overview",
        keywords: ["barley bread", "modern ovens"],
        estimate: 14000,
        language: "en",
        receipts: [
          {
            ...receipt,
            metrics: [
              {
                keyword: "barley bread",
                intent: "informational",
                difficulty: 13,
                volume: 10,
              },
              {
                keyword: "modern ovens",
                intent: "commercial",
                difficulty: 16,
                volume: 2000,
              },
            ],
          },
        ],
      },
      {
        operation: "ideas",
        keywords: ["wheat-bread"],
        estimate: 14000,
        language: "en",
        receipts: [
          {
            ...receipt,
            metrics: [
              {
                keyword: "buy toast",
                intent: "transactional",
                difficulty: 0,
                volume: 3000,
              },
            ],
          },
        ],
      },
      {
        operation: "related",
        keywords: ["rye-bread"],
        estimate: 14000,
        language: "en",
        receipts: [
          {
            ...receipt,
            metrics: [
              {
                keyword: "bread grinder",
                intent: "informational",
                difficulty: null,
                volume: 20,
              },
            ],
          },
        ],
      },
      {
        operation: "ideas",
        keywords: ["oven temperature"],
        estimate: 14000,
        language: "en",
        receipts: [{ ...receipt, status: "failed", code: 50000 }],
      },
      {
        operation: "related",
        keywords: ["coffee beans"],
        estimate: 14000,
        language: "fr",
        receipts: [{ ...receipt, metrics: [] }],
      },
      {
        operation: "rank",
        keywords: ["Ｂarley_bread"],
        estimate: 14000,
        depth: 100,
        language: "en",
        receipts: [
          {
            ...receipt,
            results: [],
            peopleAlsoAsk: ["How to proof pizza dough?"],
            relatedSearches: ["sourdough starter", "site:bad"],
          },
        ],
      },
    ],
  };
  return { prior, receipt, now };
}

test("rounds prioritize measured phrases, remember empty expansions and avoid repeating fresh rank tasks", () => {
  const { prior, receipt, now } = previousResearch();
  const input = {
    runs: [prior],
    seeds: [],
    approved: [
      "barley bread",
      "bread grinder",
      "how to proof pizza dough",
      "sourdough starter",
    ],
    excluded: [],
    proposed: [
      "wheat bread",
      "wheat breads",
      "modern ovens",
      "oven temperature",
      "coffee beans",
      "site:bad",
      "<skip>",
      "test%20",
    ],
    language: "en",
    phase: "expand",
  } as const;
  const plan = planKeywords({ room: 1, ...input, now });
  expect(plan.qualified).toEqual(["barley bread"]);
  expect(plan.exhausted).toEqual(["wheat bread"]);
  expect(plan.expand[0]).toBe("barley bread");
  expect(plan.expand).toContain("oven temperature");
  const keywords = plan.seeds.map((s) => s.keyword);
  expect(keywords).toEqual(
    expect.arrayContaining([
      "how to proof pizza dough",
      "sourdough starter",
      "coffee beans",
    ]),
  );
  for (const excluded of [
    "site:bad",
    "test%20",
    "<skip>",
    "wheat bread",
    "wheat breads",
    "modern ovens",
    "buy toast",
  ])
    expect(keywords).not.toContain(excluded);
  expect(plan.seeds.some((s) => s.track)).toBe(false);
  expect(plan.recover.map((m) => m.keyword)).toEqual(["bread grinder"]);
  const rechecked = {
    ...prior,
    id: randomUUID(),
    createdAt: new Date(now + 100),
    steps: [
      {
        operation: "overview" as const,
        keywords: ["bread grinder"],
        estimate: 14000,
        language: "en",
        receipts: [
          {
            ...receipt,
            metrics: [
              {
                keyword: "bread grinder",
                intent: "informational",
                difficulty: 18,
                volume: 20,
              },
            ],
          },
        ],
      },
    ],
  };
  const resolved = planKeywords({
    room: 1,
    ...input,
    now: now + 200,
    runs: [prior, rechecked],
  });
  expect(resolved.exhausted).toEqual(["wheat bread", "rye bread"]);
  expect(resolved.seeds.map((s) => s.keyword)).not.toContain("bread grinder");
  const pivot = planKeywords({ room: 1, ...input, phase: "pivot", now });
  expect(pivot.expand[0]).toBe("oven temperature");
  const aging = planKeywords({ room: 1, ...input, now: now + 7 * 86400000 });
  expect(aging.seeds.map((s) => s.keyword)).not.toContain("sourdough starter");
  expect(aging.exhausted).toEqual(["wheat bread"]);
  const expired = planKeywords({ room: 1, ...input, now: now + 30 * 86400000 });
  expect(expired.exhausted).toEqual([]);
  expect(expired.expand).toContain("wheat bread");
  expect(expired.measured).toEqual([]);
});

test("automatic measurement reuses alternate spellings while manual quotes preserve exact terms", () => {
  const { now, prior, receipt } = previousResearch();
  const { domain } = prior;
  const seeds = [
    "barley bread",
    "wheat bread",
    "rye bread",
    "bread grinder",
  ].map((keyword) => ({
    keyword,
    source: "Website",
    track: keyword === "barley bread",
  }));
  const runs = [prior];
  const manual = researchPlan(runs, seeds, "en", domain, now);
  expect(
    manual.steps.map(({ operation, keywords }) => [operation, keywords]),
  ).toEqual([
    ["overview", ["wheat bread", "rye bread"]],
    ["ideas", ["barley bread"]],
    ["related", ["barley bread"]],
    ["domain", [domain]],
    ["rank", ["barley bread"]],
  ]);
  prior.steps.push({
    operation: "ideas",
    keywords: ["coffee beans"],
    estimate: 14400,
    language: "en",
    receipts: [
      {
        ...receipt,
        metrics: [
          {
            keyword: "Ｃoffee-grinder",
            volume: 200,
            difficulty: 5,
            intent: "commercial",
          },
        ],
      },
    ],
  });
  const plan = planKeywords({
    room: 1,
    runs,
    seeds: [],
    excluded: [],
    approved: ["bread grinder"],
    proposed: ["Coffee Grinder"],
    language: "en",
    now,
    phase: "expand",
  });
  expect(plan.expand).toContain("coffee grinder");
  const order = {
    runs,
    cycleRunIds: [],
    language: "en",
    domain,
    now,
    plan,
    shortlist: ["barley bread", "coffee grinder"],
    room: 0,
    needed: 0,
  };
  const round = nextKeywordWork(order);
  expect(round.stage).toBe("rank");
  expect(round.steps.map((s) => s.keywords)).toEqual([["coffee grinder"]]);
  expect(round.rankDepth).toBe(10);
  expect(nextKeywordWork({ ...order, language: "fr" }).steps).toHaveLength(2);
  expect(
    nextKeywordWork({ ...order, now: now + 7 * 86400000 }).steps,
  ).toHaveLength(2);
  expect(
    nextKeywordWork({ ...order, shortlist: ["coffee grinder"] }).tasks,
  ).toBe(0);
});

test("low-fit terms cannot re-enter paid rounds through measurements, questions, tracked seeds or difficulty checks", () => {
  const { prior, now } = previousResearch();
  const input = {
    runs: [prior],
    seeds: [{ keyword: "barley breads", source: "Website", track: true }],
    approved: [
      "barley bread",
      "bread grinder",
      "how to proof pizza dough",
      "sourdough starter",
    ],
    proposed: ["barley bread machine", "bread proofing basket"],
    now,
    language: "en",
  } as const;
  const excluded = [
    "ＢARLEY-Bread",
    "bread_grinders",
    "sourdough starter",
    "proof pizza dough",
  ];
  for (const phase of ["propose", "expand", "pivot"] as const) {
    const original = planKeywords({ room: 1, ...input, phase, excluded: [] });
    const plan = planKeywords({ room: 1, ...input, phase, excluded });
    expect(original.qualified).toContain("barley bread");
    expect(plan.qualified).toEqual([]);
    expect(plan.measured).toEqual(original.measured);
    expect(plan.seeds.map((seed) => seed.keyword)).toEqual([
      "bread proofing basket",
    ]);
    expect(plan.expand).toEqual(["bread proofing basket"]);
    const order = {
      runs: [prior],
      cycleRunIds: [],
      language: "en",
      domain: prior.domain,
      now,
      plan,
      shortlist: [],
      room: 6,
      needed: 8,
    };
    const work = nextKeywordWork(order);
    for (const step of work.steps)
      if (step.operation !== "domain")
        expect(step.keywords).toEqual(["bread proofing basket"]);
    const empty = planKeywords({
      room: 1,
      ...input,
      phase,
      excluded,
      proposed: [],
    });
    expect(nextKeywordWork({ ...order, plan: empty }).tasks).toBe(0);
  }
});

test("a rejected high-volume group cannot raise the threshold for a relevant niche", () => {
  const { prior, now } = previousResearch();
  const overview = prior.steps.find((step) => step.operation === "overview")!;
  overview.receipts[0]!.metrics!.push({
    keyword: "pizza-ovens",
    volume: 17000,
    difficulty: 4,
    intent: "commercial",
  });
  const input = {
    runs: [prior],
    seeds: [],
    approved: ["barley bread", "pizza ovens"],
    proposed: [],
    language: "en",
    phase: "expand",
    now,
  } as const;
  const original = planKeywords({ room: 1, ...input, excluded: [] });
  expect(original.qualified).toEqual(["pizza ovens"]);
  expect(original.minVolume).toBe(50);
  const niche = planKeywords({ room: 1, ...input, excluded: ["pizza oven"] });
  expect(niche.measured).toEqual(original.measured);
  expect(niche.qualified).toEqual(["barley bread"]);
  expect(niche.expand[0]).toBe("barley bread");
  expect(niche.minVolume).toBe(10);
  expect(niche.maxDifficulty).toBe(15);
});

test("a pivot cannot buy raw heading fragments or unrelated follow-up questions when the model finds no new subjects", () => {
  const { prior, now } = previousResearch();
  const input = {
    runs: [prior],
    seeds: [{ keyword: "should you bake", source: "Website", track: true }],
    proposed: [],
    approved: [],
    excluded: [],
    language: "en",
    phase: "pivot",
    now,
  } as const;
  const empty = planKeywords({ room: 1, ...input });
  expect(
    nextKeywordWork({
      runs: [prior],
      cycleRunIds: [],
      language: "en",
      domain: prior.domain,
      now,
      plan: empty,
      shortlist: [],
      room: 6,
      needed: 8,
    }).tasks,
  ).toBe(0);
  const withReview = planKeywords({
    room: 1,
    ...input,
    proposed: ["bread proofing basket"],
  });
  expect(withReview.seeds.map((s) => s.keyword)).toEqual([
    "bread proofing basket",
  ]);
});

test("a positive phrase can survive a rejected broader subject and an unmeasured phrase cannot enter first-page checks", () => {
  const { now, prior, receipt } = previousResearch();
  prior.steps = [
    {
      operation: "overview",
      language: "en",
      keywords: ["professional headshot", "professional headshot samples"],
      estimate: 12240,
      receipts: [
        {
          ...receipt,
          metrics: [
            {
              keyword: "professional headshot",
              volume: 9400,
              intent: "navigational",
              difficulty: 25,
            },
            {
              keyword: "professional headshot samples",
              volume: 1900,
              intent: "informational",
              difficulty: 0,
            },
          ],
        },
      ],
    },
  ];
  const plan = planKeywords({
    room: 1,
    runs: [prior],
    seeds: [],
    approved: ["professional headshot samples"],
    excluded: ["professional headshot"],
    proposed: [],
    now,
    language: "en",
    phase: "expand",
  });
  expect(plan.qualified).toEqual(["professional headshot samples"]);
  expect(
    nextKeywordWork({
      runs: [prior],
      cycleRunIds: [prior.id],
      language: "en",
      domain: prior.domain,
      now,
      plan,
      shortlist: plan.qualified,
      room: 0,
      needed: 0,
    }).tasks,
  ).toBe(0);
});

test("difficulty recovery preserves volume, includes previously measured keywords, caches null answers and stops in barren markets", () => {
  const { now, prior, receipt } = previousResearch();
  const metrics = Array.from({ length: 229 }, (_, i) => ({
    keyword: "carpenter " + i,
    volume: 200 + i,
    intent: "informational",
    difficulty: null,
  }));
  prior.steps = [
    {
      operation: "overview",
      researchStage: "overview",
      keywords: metrics.map((m) => m.keyword),
      language: "en",
      estimate: 12000,
      receipts: [{ ...receipt, metrics }],
    },
  ];
  const request = (runs: KeywordRun[], when: number) => {
    const plan = planKeywords({
      room: 1,
      runs,
      seeds: [],
      approved: [],
      excluded: [],
      proposed: [],
      now: when,
      language: "en",
      phase: "expand",
    });
    return nextKeywordWork({
      runs,
      cycleRunIds: runs.map((r) => r.id),
      language: "en",
      domain: prior.domain,
      now: when,
      plan,
      shortlist: [],
      room: 6,
      needed: 8,
    });
  };
  const work = request([prior], now);
  expect(work.stage).toBe("difficulty");
  expect(work.tasks).toBe(1);
  expect(work.steps[0]!.keywords).toHaveLength(200);
  expect(work.steps[0]!.keywords[0]).toBe("carpenter 228");
  expect(work.estimateMicros).toBe(36000);
  const step = work.steps[0]!;
  const kd = {
    ...prior,
    id: randomUUID(),
    createdAt: new Date(now + 10),
    steps: [
      {
        ...step,
        keywords: step.keywords.slice(0, 20),
        receipts: [{ ...receipt, metrics: [] as KeywordMetric[] }],
      },
    ],
  };
  expect(request([kd, prior], now + 10).stage).toBe("done");
  kd.steps[0]!.receipts[0]!.metrics = [
    { keyword: "carpenter 228", volume: null, intent: null, difficulty: 0 },
  ];
  expect(request([kd, prior], now + 10).stage).toBe("done");
  const expansion = {
    ...prior,
    id: randomUUID(),
    createdAt: new Date(now + 20),
    spentMicros: 12_000,
    steps: [
      {
        ...prior.steps[0]!,
        operation: "suggestions" as const,
        researchStage: "suggestions" as const,
        keywords: ["woodwork"],
      },
    ],
  };
  const next = request([expansion, kd, prior], now + 20);
  expect(next.stage).toBe("difficulty");
  expect(next.steps[0]!.keywords[0]).toBe("carpenter 208");
  expect(next.steps[0]!.keywords).toHaveLength(200);
  const { keywords } = keywordEvidence([kd, prior], [], now + 10, "en");
  expect(keywords[0]).toMatchObject({
    keyword: "carpenter 228",
    volume: 428,
    difficulty: 0,
    intent: "informational",
  });
  expect(keywords[1]).toMatchObject({
    keyword: "carpenter 227",
    volume: 427,
    difficulty: null,
  });
  expect(keywordEvidence([kd, prior], [], now + 10, "de").keywords).toEqual([]);
});

test("a cycle buys primary suggestions once, widens in threes and only snapshots the approved shortlist", () => {
  const { now, prior, receipt } = previousResearch();
  const searches = [
    "repair glasses",
    "contact lens fitting",
    "prescription lenses",
    "reading glasses",
    "optical frames",
    "vision exam",
    "contact lenses",
    "blue blockers",
    "sunglasses repair",
    "frame design",
  ];
  const next = (runs: KeywordRun[], room: number, shortlist: string[]) => {
    const plan = planKeywords({
      room: 1,
      runs,
      seeds: [],
      approved: [],
      excluded: [],
      proposed: searches,
      now,
      language: "en",
      phase: "propose",
    });
    return nextKeywordWork({
      runs,
      cycleRunIds: runs.map((r) => r.id),
      language: "en",
      domain: prior.domain,
      now,
      plan,
      shortlist,
      room,
      needed: 8,
    });
  };
  const overview = next([], 6, []);
  expect(overview.steps.map((s) => s.operation)).toEqual([
    "overview",
    "domain",
  ]);
  const first = {
    ...prior,
    spentMicros: 34000,
    steps: overview.steps.map((s) => ({ ...s, receipts: [receipt] })),
  };
  const main = next([first], 6, []);
  expect(main.stage).toBe("suggestions");
  expect(main.steps).toHaveLength(8);
  expect(main.steps.every((s) => s.operation === "suggestions")).toBe(true);
  const second = {
    ...prior,
    id: randomUUID(),
    spentMicros: 170000,
    steps: main.steps.map((s) => ({ ...s, receipts: [receipt] })),
  };
  const wider = next([first, second], 2, []);
  expect(wider.stage).toBe("wider");
  expect(wider.steps.length).toBeLessThanOrEqual(3);
  expect(wider.steps.flatMap((s) => s.keywords)).toEqual(searches.slice(8, 9));
  const shortlist = ["repair glasses", "contact lens fitting"];
  const rank = next([first, second], 0, shortlist);
  expect(rank.stage).toBe("rank");
  expect(rank.steps.map((s) => s.keywords[0])).toEqual(shortlist);
  expect(
    rank.steps.every((s) => s.operation === "snapshot" && s.depth === 10),
  ).toBe(true);
  expect(rank.estimateMicros).toBe(12000);
  expect(
    next([first, { ...second, spentMicros: 216000 }], 2, shortlist).stage,
  ).toBe("done");
  const final = { ...prior, id: randomUUID(), steps: rank.steps };
  expect(next([first, second, final], 2, shortlist).stage).toBe("done");
});

test("a first-page snapshot contributes evidence without rewriting the site's rank history", () => {
  const { now, prior, receipt } = previousResearch();
  const preview = {
    ...prior,
    id: randomUUID(),
    createdAt: new Date(now + 1000),
    steps: [
      {
        operation: "snapshot" as const,
        language: "en",
        depth: 10 as const,
        keywords: ["barley bread"],
        estimate: 6000,
        receipts: [
          {
            ...receipt,
            results: [
              {
                position: 1,
                url: "https://www.example.org/",
                domain: "example.org",
                title: "Wheat",
              },
            ],
            aiOverview: true,
            forumBlocks: 1,
          },
        ],
      },
    ],
  };
  const row = keywordEvidence(
    [preview, prior],
    [],
    now + 1000,
    "en",
  ).keywords.find((r) => r.keyword === "barley bread");
  expect(row).toMatchObject({
    volume: 10,
    difficulty: 13,
    depth: 10,
    position: null,
    checkedAt: preview.createdAt.toISOString(),
    history: [],
    aiOverview: true,
    forumBlocks: 1,
  });
  expect(row?.results[0]?.title).toBe("Wheat");
});

test("when overview proposals are empty a site can still expand trusted subjects, with its open cluster first", () => {
  const { now, prior, receipt } = previousResearch();
  const seeds = [
    { keyword: "cloud accounting", source: "Search Console", track: true },
    { keyword: "payroll taxes", source: "Profile category", track: false },
    {
      keyword: "freelancer bookkeeping",
      source: "Approved guide",
      track: false,
    },
    { keyword: "read our latest articles", source: "Website", track: true },
  ];
  const base = {
    now,
    language: "en",
    seeds,
    approved: ["payroll taxes"],
    excluded: [],
  };
  const proposal = planKeywords({
    room: 1,
    ...base,
    runs: [],
    phase: "propose",
    proposed: [],
  });
  const input = {
    now,
    language: "en",
    domain: prior.domain,
    shortlist: [],
    room: 6,
    needed: 12,
    focus: "payroll taxes",
  };
  const lookup = nextKeywordWork({
    ...input,
    plan: proposal,
    runs: [],
    cycleRunIds: [],
  });
  expect(lookup.steps.map((s) => s.operation)).toEqual(["domain"]);
  const domain = {
    ...prior,
    id: randomUUID(),
    steps: lookup.steps.map((s) => ({ ...s, receipts: [receipt] })),
  };
  const primary = nextKeywordWork({
    ...input,
    plan: proposal,
    runs: [domain],
    cycleRunIds: [domain.id],
  });
  expect(primary.stage).toBe("suggestions");
  expect(primary.steps.flatMap((s) => s.keywords)).toEqual([
    "payroll taxes",
    "cloud accounting",
    "freelancer bookkeeping",
  ]);
  const first = {
    ...prior,
    spentMicros: primary.estimateMicros,
    steps: primary.steps.map((s) => ({ ...s, receipts: [receipt] })),
  };
  const proposed = [
    "customer invoicing",
    "income reporting",
    "business deductions",
    "vendor payments",
    "expense receipts",
    "bank reconciliation",
  ];
  const plan = planKeywords({
    room: 1,
    ...base,
    runs: [first],
    proposed,
    phase: "pivot",
  });
  const more = nextKeywordWork({
    ...input,
    plan,
    runs: [first],
    cycleRunIds: [first.id],
    widerBackoff: true,
  });
  expect(more.steps.flatMap((s) => s.keywords)).toEqual(proposed.slice(0, 3));
  const second = {
    ...prior,
    id: randomUUID(),
    spentMicros: more.estimateMicros,
    steps: more.steps.map((s) => ({ ...s, receipts: [receipt] })),
  };
  const request = {
    ...input,
    plan,
    runs: [first, second],
    cycleRunIds: [first.id, second.id],
  };
  expect(nextKeywordWork({ ...request, widerBackoff: true }).stage).toBe(
    "done",
  );
  expect(
    nextKeywordWork({ ...request, widerBackoff: false }).steps.flatMap(
      (s) => s.keywords,
    ),
  ).toEqual(proposed.slice(3));
  expect(
    nextKeywordWork({ ...request, cycleRunIds: [first.id, randomUUID()] })
      .tasks,
  ).toBe(0);
});

test("an existing difficulty remains available when another seed returns the same phrase without a score", () => {
  const { now, prior, receipt } = previousResearch();
  const sample = {
    keyword: "ceramic tile repair",
    volume: 250,
    intent: "informational",
  };
  prior.steps = [null, 0].map((difficulty, i) => ({
    operation: "suggestions",
    estimate: 24000,
    keywords: [["ceramic tile", "tile repair"][i]!],
    receipts: [{ ...receipt, metrics: [{ ...sample, difficulty }] }],
  }));
  const plan = planKeywords({
    room: 1,
    runs: [prior],
    seeds: [],
    proposed: [],
    approved: [],
    excluded: [],
    now,
    language: "en",
    phase: "expand",
  });
  expect(plan.recover).toEqual([]);
  expect(plan.qualified).toEqual([sample.keyword]);
  expect(keywordEvidence([prior], [], now, "en").keywords).toMatchObject([
    { ...sample, difficulty: 0 },
  ]);
});

test("a completed overview with no provider data blocks equivalent proposals without inventing a measurement", () => {
  const { now, prior, receipt } = previousResearch();
  prior.steps = [
    {
      operation: "overview",
      language: "en",
      keywords: ["clean listing images", "professional headshot"],
      estimate: 12240,
      receipts: [{ ...receipt, metrics: [] }],
    },
  ];
  const plan = planKeywords({
    room: 1,
    runs: [prior],
    now,
    language: "en",
    phase: "propose",
    seeds: [],
    approved: [],
    excluded: [],
    proposed: [
      "clean listing image",
      "listing clean images",
      "how to clean listing images",
      "headshot professional",
      "professional headshot cost",
      "cost professional headshot",
    ],
  });
  expect(plan.measured).toEqual([]);
  expect(plan.investigated).toEqual([
    "clean listing images",
    "professional headshot",
  ]);
  expect(plan.seeds.map((s) => s.keyword)).toEqual([
    "professional headshot cost",
  ]);
});

test("first measured topics survive follow-up suggestions, duplicate seeds and difficulty recovery", () => {
  const { now, prior, receipt } = previousResearch();
  const listing = {
    keyword: "clean listing images",
    volume: 150,
    intent: "informational",
    difficulty: 5,
  };
  const shop = {
    keyword: "shop display options",
    volume: 200,
    intent: "commercial",
    difficulty: null,
  };
  const overview = {
    ...prior,
    createdAt: new Date(now - 1000),
    steps: [
      {
        operation: "overview" as const,
        keywords: [listing.keyword],
        estimate: 12120,
        seedGroups: { [listing.keyword]: "product photography" },
        receipts: [{ ...receipt, metrics: [listing] }],
      },
    ],
  };
  const expansion = {
    ...prior,
    createdAt: new Date(now - 500),
    steps: [
      {
        operation: "suggestions" as const,
        keywords: ["shop-display"],
        estimate: 24000,
        receipts: [{ ...receipt, metrics: [shop, listing] }],
      },
    ],
  };
  prior.steps = [
    {
      operation: "suggestions",
      keywords: ["store layout"],
      estimate: 24000,
      receipts: [{ ...receipt, metrics: [shop] }],
    },
    {
      operation: "difficulty",
      keywords: [shop.keyword],
      estimate: 12120,
      receipts: [
        { ...receipt, metrics: [{ ...shop, difficulty: 6, volume: null }] },
      ],
    },
  ];
  const data = keywordEvidence([prior, expansion, overview], [], now, "en");
  expect(data.keywords).toMatchObject([
    {
      keyword: shop.keyword,
      cluster: "shop display",
      difficulty: 6,
      volume: 200,
    },
    {
      keyword: listing.keyword,
      cluster: "product photography",
      difficulty: 5,
      volume: 150,
    },
  ]);
});

test("a missing suggestion difficulty reuses a measured zero from a previous overview in selection and evidence", () => {
  const { prior, receipt, now } = previousResearch();
  const key = "ceramic tile repair";
  const metric = {
    keyword: key,
    volume: 250,
    difficulty: 0,
    intent: "informational",
  };
  const history = {
    ...prior,
    steps: [
      {
        operation: "overview" as const,
        estimate: 12120,
        keywords: [key],
        receipts: [{ ...receipt, metrics: [metric] }],
      },
    ],
  };
  const latest = {
    ...prior,
    id: randomUUID(),
    createdAt: new Date(now + 1),
    steps: [
      {
        operation: "suggestions" as const,
        estimate: 24000,
        keywords: ["ceramic tile"],
        receipts: [{ ...receipt, metrics: [{ ...metric, difficulty: null }] }],
      },
    ],
  };
  const runs = [latest, history];
  const plan = planKeywords({
    room: 4,
    now: now + 1,
    runs,
    phase: "expand",
    seeds: [],
    approved: [],
    excluded: [],
    proposed: [],
    language: "en",
  });
  expect(plan.recover).toEqual([]);
  expect(plan.qualified).toEqual([key]);
  expect(keywordEvidence(runs, [], now + 1, "en").keywords).toMatchObject([
    metric,
  ]);
});

test("exhausted and already expanded seed variants stay excluded across trusted sources", () => {
  const { prior, receipt, now } = previousResearch();
  prior.steps = [
    {
      operation: "suggestions",
      estimate: 24000,
      keywords: ["portfolio builder"],
      receipts: [{ ...receipt, metrics: [] }],
    },
    {
      operation: "overview",
      estimate: 12120,
      keywords: ["banking service"],
      seedGroups: { "banking service": "business credit" },
      receipts: [
        {
          ...receipt,
          metrics: [
            {
              keyword: "banking service",
              volume: 100,
              difficulty: 0,
              intent: "commercial",
            },
          ],
        },
      ],
    },
  ];
  for (const source of [
    "Profile category",
    "Search Console",
    "Home heading",
    "Approved guide",
  ]) {
    const plan = planKeywords({
      room: 3,
      now,
      runs: [prior],
      phase: "propose",
      seeds: [{ keyword: "portfolio builders", source, track: true }],
      approved: ["banking service"],
      excluded: [],
      proposed: ["building materials"],
      language: "en",
    });
    expect(plan.exhausted).toEqual(["portfolio builder", "business credit"]);
    expect(plan.expand).not.toContain("portfolio builders");
  }
});

test("adaptive exploration counts difficult raw rows and only distinct eligible subjects", async () => {
  const { adaptiveDemand } = await import("../src/research-topics");
  const rows = [
    { keyword: "high quality paper", volume: 800, difficulty: 0 },
    { keyword: "high quality papers", volume: 700, difficulty: 0 },
    { keyword: "paper high quality", volume: 850, difficulty: 0 },
    { keyword: "books versus courses", volume: 700, difficulty: 1 },
    { keyword: "used books", volume: 130, difficulty: 1 },
    { keyword: "writing manual", volume: 200, difficulty: 14 },
    { keyword: "publishing books", volume: 13, difficulty: null },
    ...Array.from({ length: 12 }, (_, i) => ({
      keyword: "new study " + i,
      volume: 80,
      difficulty: 70,
    })),
  ];
  const inventory = { rows: [], backlog: [], ageDays: 5, now: Date.now() };
  const refused = ["used books"];
  const result = adaptiveDemand(rows, inventory, [], refused, 10);
  expect(result).toMatchObject({
    strictKept: 1,
    strictDifficult: 13,
    tooDifficult: 13,
    withDemand: 19,
  });
  if (process.env.DISPATCHSEO_ROOT) {
    const ref = await import(
      process.env.DISPATCHSEO_ROOT + "/src/lib/autopilot/math.ts"
    );
    const classify = (minVolume: number, kdCeiling: number) =>
      ref.filterCandidates(
        rows.map((r) => ({
          ...r,
          kd: r.difficulty,
          isAnotherLanguage: false,
          detectedLanguage: null,
        })),
        {
          minVolume,
          kdCeiling,
          languageCode: "en",
          takenKeywords: new Set(refused),
          existingTexts: refused,
          blockedTopics: [],
          pageTypeRoom: ref.pageTypeRoom(
            inventory.ageDays,
            [],
            new Date(inventory.now),
          ),
        },
      );
    const strict = classify(50, 10);
    expect(result.strictKept).toEqual(strict.kept.length);
    expect(result.strictDifficult).toEqual(strict.dropped.kd);
    expect(result.tooDifficult).toEqual(classify(10, 15).dropped.kd);
  }
});
