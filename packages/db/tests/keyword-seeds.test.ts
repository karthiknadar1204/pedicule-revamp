import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import type { KeywordCountry } from "@repo/contracts";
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
import { researchPlan } from "../src/keyword-research";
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
    expect(plan.seeds.filter((seed) => seed.track)).toHaveLength(6);
    expect(plan.expand).toHaveLength(3);
    expect(
      new Set(
        plan.expand.map((k) => plan.seeds.find((s) => s.keyword === k)?.source),
      ).size,
    ).toBe(3);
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

test("domain strength and measured search demand widen only when the ordinary threshold excludes every candidate", () => {
  const terms = [
    { intent: "informational", volume: 90, difficulty: 13 },
    { intent: "commercial", volume: 10, difficulty: 10 },
    { intent: "navigational", volume: 10000, difficulty: 0 },
    { intent: "transactional", volume: 1000, difficulty: 0 },
    { intent: "commercial", volume: 1000, difficulty: null },
  ];
  expect(keywordThresholds(terms, 10)).toEqual({
    minVolume: 50,
    maxDifficulty: 15,
  });
  expect(keywordThresholds(terms, null)).toEqual({
    minVolume: 20,
    maxDifficulty: 15,
  });
  expect(keywordThresholds(terms.slice(1), null)).toEqual({
    minVolume: 10,
    maxDifficulty: 15,
  });
  expect(keywordThresholds(terms.slice(2), 40)).toEqual({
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
  const plan = planKeywords({ ...input, now });
  expect(plan.qualified).toEqual(["barley bread"]);
  expect(plan.exhausted).toEqual(["wheat bread"]);
  expect(plan.expand[0]).toBe("barley bread");
  expect(plan.expand).toContain("oven temperature");
  const keywords = plan.seeds.map((s) => s.keyword);
  expect(keywords).toEqual(
    expect.arrayContaining([
      "bread grinder",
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
  expect(plan.seeds.find((s) => s.keyword === "barley bread")?.track).toBe(
    false,
  );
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
    ...input,
    now: now + 200,
    runs: [prior, rechecked],
  });
  expect(resolved.exhausted).toEqual(["wheat bread", "rye bread"]);
  expect(resolved.seeds.map((s) => s.keyword)).not.toContain("bread grinder");
  const pivot = planKeywords({ ...input, phase: "pivot", now });
  expect(pivot.expand[0]).toBe("oven temperature");
  const aging = planKeywords({ ...input, now: now + 7 * 86400000 });
  expect(aging.seeds.map((s) => s.keyword)).not.toContain("sourdough starter");
  expect(aging.exhausted).toEqual(["wheat bread"]);
  const expired = planKeywords({ ...input, now: now + 30 * 86400000 });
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
  const cycle = researchPlan(runs, seeds, "en", domain, now, [
    "wheat bread",
    "rye_bread",
    "rye bread",
  ]);
  expect(
    cycle.steps.map(({ operation, keywords }) => [operation, keywords]),
  ).toEqual([
    ["overview", ["wheat bread", "rye bread", "bread grinder"]],
    ["related", ["wheat bread"]],
    ["ideas", ["rye bread"]],
    ["domain", [domain]],
  ]);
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
  const round = researchPlan(runs, plan.seeds, "en", domain, now, plan.expand);
  const overview = round.steps.find((s) => s.operation === "overview");
  expect(overview?.keywords).toContain("bread grinder");
  expect(overview?.keywords).not.toContain("coffee grinder");
  const rank = round.steps.find((s) => s.operation === "rank");
  expect(rank?.keywords).toContain("coffee grinder");
  expect(rank?.keywords).not.toContain("barley bread");
});

test("automatic rank history remains scoped to the language and deduplicates drop confirmations", () => {
  const { now, prior } = previousResearch();
  const rank = prior.steps.find((step) => step.operation === "rank")!;
  rank.receipts[0]!.results = [
    {
      domain: prior.domain,
      position: 5,
      title: "Bakery",
      url: "https://site.invalid/",
    },
  ];
  const seeds = ["Barley   Bread", "barley_bread", "barley-bread"].map(
    (keyword) => ({
      keyword,
      source: "Website",
      track: true,
    }),
  );
  const schedule = (language: string, days: number) =>
    researchPlan(
      [prior],
      seeds,
      language,
      prior.domain,
      now + days * 86400000,
      [],
    );
  expect(schedule("en", 0).steps.map((s) => s.operation)).toEqual(["domain"]);
  const recheck = schedule("en", 2);
  expect(recheck.steps.find((s) => s.operation === "rank")).toMatchObject({
    depth: 30,
    keywords: ["barley bread"],
    verifyDrop: ["barley bread"],
  });
  expect(recheck.tasks).toBe(3);
  for (const request of [schedule("fr", 0), schedule("en", 36)]) {
    expect(request.steps.map((s) => [s.operation, s.keywords])).toEqual([
      ["overview", ["barley bread"]],
      ["domain", [prior.domain]],
      ["rank", ["barley bread"]],
    ]);
    expect(request.rankDepth).toBe(100);
  }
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
    const original = planKeywords({ ...input, phase, excluded: [] });
    const plan = planKeywords({ ...input, phase, excluded });
    expect(original.qualified).toContain("barley bread");
    expect(plan.qualified).toEqual([]);
    expect(plan.measured).toEqual(original.measured);
    expect(plan.seeds.map((seed) => seed.keyword)).toEqual([
      "bread proofing basket",
    ]);
    expect(plan.expand).toEqual(["bread proofing basket"]);
    const work = researchPlan(
      [prior],
      plan.seeds,
      "en",
      prior.domain,
      now,
      plan.expand,
    );
    for (const step of work.steps)
      if (step.operation !== "domain")
        expect(step.keywords).toEqual(["bread proofing basket"]);
    const empty = planKeywords({ ...input, phase, excluded, proposed: [] });
    expect(
      researchPlan([prior], empty.seeds, "en", prior.domain, now, empty.expand)
        .tasks,
    ).toBe(0);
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
  const original = planKeywords({ ...input, excluded: [] });
  expect(original.qualified).toEqual(["pizza ovens"]);
  expect(original.minVolume).toBe(50);
  const niche = planKeywords({ ...input, excluded: ["pizza oven"] });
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
  const empty = planKeywords(input);
  expect(
    researchPlan([prior], empty.seeds, "en", prior.domain, now, empty.expand)
      .tasks,
  ).toBe(0);
  const withReview = planKeywords({
    ...input,
    proposed: ["bread proofing basket"],
  });
  expect(withReview.seeds.map((s) => s.keyword)).toEqual([
    "bread proofing basket",
  ]);
});
