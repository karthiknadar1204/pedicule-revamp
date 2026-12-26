import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  candidateTask,
  judgeAnswers,
  modelTask,
  defaultAutomationModel,
} from "@repo/contracts";
import { modelPayload } from "../src/model-provider";
import { day } from "../src/keyword-rules";
import {
  applySearchJudgments,
  backlogNeeded,
  backlogShort,
  backlogTarget,
  earlyResearchAllowed,
  existingTopics,
  filterCandidates,
  ideasNeeded,
  isYoungSite,
  kdRecoveryKeys,
  keywordProposalTask,
  openCluster,
  pageTypeOf,
  pageTypeRoom,
  passesJudge,
  proposedKeywords,
  proposedSeeds,
  readJudgment,
  rejectionReason,
  researchEveryMs,
  searchPlan,
  seedProposalTask,
  seedsFor,
  selectRanked,
  stripQuestionLead,
  type Candidate,
  type FilterContext,
  type ResearchHistory,
  type ResearchProfile,
} from "../src/research-choices";

const now = new Date("2026-12-01T00:00:00.000Z");
const ago = (days: number) =>
  new Date(now.getTime() - days * day).toISOString();

const profile: ResearchProfile = {
  name: "Alpine Supplies",
  domain: "www.alpine-supplies.example",
  url: "https://www.alpine-supplies.example/",
  about: "Winter equipment",
  details: "Gear advice for cross-country skiers",
  tagline: "Winter outdoors",
  capabilities: ["Ski sizing"],
  categories: [
    "Alpine Supplies",
    "Cross country",
    "Ski boots",
    "sizing",
    "SkiBoots",
  ],
  tags: ["Wax care"],
  market: "Canada",
  language: "en-CA",
  blockedTopics: ["rental car"],
};

function history(): ResearchHistory {
  return {
    pages: [
      {
        url: profile.url,
        title: "Supplies",
        keywords: ["Welcome", "Snow conditions — today"],
      },
      {
        url: profile.url + "ski%20boot-sizing.html?source=feed",
        title: "Choosing a boot",
        keywords: ["Equipment maintenance and fitting for new skiers"],
      },
    ],
    topics: [{ keyword: "Boot size chart", title: "Measurement advice" }],
    approved: ["What is the recommended length for my skis?"],
    tracked: ["Trail passes", "Trail maps", "Wax temperature"],
    rejected: [{ keyword: "Snow cars", reason: "Different audience" }],
    search: [
      {
        date: ago(2).slice(0, 10),
        queries: [{ query: "ski boots", impressions: 100, position: 15 }],
      },
      {
        date: ago(1).slice(0, 10),
        queries: [
          { query: "travel slots", impressions: 18, position: 20 },
          { query: "country tracks", impressions: 20, position: 18 },
          { query: "ski boot", impressions: 10, position: 15 },
        ],
      },
    ],
  };
}

const pass = { fit: 0.7, intent: "commercial", pitch: 0.49, evergreen: 0.5 };
function candidate(
  keyword: string,
  volume: number,
  kd: number | null,
): Candidate {
  return {
    keyword,
    volume,
    kd,
    detectedLanguage: "en",
    isAnotherLanguage: false,
  };
}

function context(): FilterContext {
  const { keywords, texts } = existingTopics(history());
  return {
    languageCode: profile.language,
    blockedTopics: profile.blockedTopics,
    takenKeywords: keywords,
    existingTexts: texts,
    kdCeiling: 15,
    pageTypeRoom: pageTypeRoom(56, [], now),
  };
}

test("seed priority uses the latest search data and changes as the site matures", () => {
  const source = history();
  const dead = new Set(["ski boots"]);
  expect(seedsFor(profile, source, dead, true)).toEqual({
    seeds: [
      "country tracks",
      "cross country",
      "recommended length",
      "snow conditions",
    ],
    skippedDead: 1,
  });
  expect(seedsFor(profile, source, dead, false).seeds).toEqual([
    "country tracks",
    "trail passes",
    "wax temperature",
    "snow conditions",
    "cross country",
    "recommended length",
    "wax care",
  ]);
  expect(stripQuestionLead("What is a how to article?", "en")).toBe("article");
  expect(stripQuestionLead("Qu'est-ce qu'une piste?", "fr-CA")).toBe(
    "une piste",
  );
  expect(stripQuestionLead("積雪とは？", "ja")).toBe("積雪");
});

test("model inputs preserve the site's audience, active topics, exclusions and evidence", () => {
  const source = history();
  const dead = new Set(["ski boots"]);
  const proposal = modelTask.parse(
    keywordProposalTask(profile, source, dead, ["Trail access"], 150),
  );
  expect(proposal).toMatchObject({
    kind: "generate",
    format: "json",
    search: false,
    state: {
      site: profile,
      activeTopics: ["Trail access"],
      exhaustedTopics: ["ski boots"],
    },
  });
  expect(proposal.state).toHaveProperty("observed.0.query", "country tracks");
  const payload = modelPayload(
    { ...defaultAutomationModel, connectionId: randomUUID(), version: 1 },
    proposal,
    "low",
    false,
  );
  if (!("input" in payload) || typeof payload.input !== "string")
    throw new Error("Expected a text payload");
  expect(payload.input).toContain(JSON.stringify(profile.capabilities));
  expect(payload.input).toContain(profile.market);
  const wider = modelTask.parse(
    seedProposalTask(profile, source, dead, {
      failed: [{ ...pass, keyword: "wax alternatives", pitch: 0.51 }],
      seeds: ["cross country"],
      tooHard: { rejected: 11, kdCeiling: 15 },
    }),
  );
  expect(wider.state).toMatchObject({
    tracked: source.tracked,
    attempted: ["cross country"],
    difficulty: { rejected: 11, kdCeiling: 15 },
  });
  expect(wider.state).toHaveProperty("rejected.0.keyword", "wax alternatives");
  expect(wider.state).toHaveProperty("rejected.1.keyword", "Snow cars");
});

test("proposal normalization accepts both object and array responses without inventing measurement data", () => {
  const queries = [
    { keyword: "“Winter  boot rental?”", topic: "Boot-Rentals" },
    "winter boot rental",
    "boots",
    null,
    { keyword: "alpine routes", topic: "more than three words" },
    "where are the local ski trails today",
  ];
  const expected = [
    { keyword: "winter boot rental", topic: "boot rentals" },
    { keyword: "alpine routes", topic: "proposed" },
  ];
  expect(proposedKeywords(JSON.stringify({ keywords: queries }), 30)).toEqual(
    expected,
  );
  expect(proposedKeywords(JSON.stringify(queries), 1)).toEqual(
    expected.slice(0, 1),
  );
  expect(
    proposedSeeds(
      JSON.stringify({
        seeds: ["a", "long phrase with words", null, "waxing?", "ski  boots"],
      }),
    ),
  ).toEqual(["waxing", "ski boots"]);
  expect(() => proposedKeywords("{}", 30)).toThrow();
});

test("a ten-candidate batch uses all forty questions, independently of editorial decisions", () => {
  const terms = Array.from({ length: 10 }, (_, i) =>
    candidate("alpine course " + i, 100, 0),
  );
  const task = candidateTask(profile, terms);
  const values = Object.fromEntries(
    terms.flatMap((_, i) => [
      ["fit_" + i, { noul: pass.fit }],
      ["intent_" + i, { choice: pass.intent }],
      ["pitch_" + i, { noul: pass.pitch }],
      ["evergreen_" + i, { noul: pass.evergreen }],
    ]),
  );
  expect(Object.keys(task.questions)).toHaveLength(40);
  const result = judgeAnswers(task.questions, values);
  expect(result.answers).toBeDefined();
  expect(readJudgment(result.answers!, 9)).toEqual(pass);
  expect(() => readJudgment(result.answers!, 10)).toThrow();
  expect(passesJudge(pass)).toBeTrue();
  expect(passesJudge({ ...pass, intent: "informational" })).toBeTrue();
  for (const change of [
    { fit: 0.699 },
    { evergreen: 0.499 },
    { pitch: 0.5 },
    { intent: "navigational" },
    { intent: "transactional" },
    { intent: null },
  ]) {
    expect(passesJudge({ ...pass, ...change })).toBeFalse();
    expect(rejectionReason({ ...pass, ...change })).not.toBe("");
  }
});

test("duplicate, threshold, language and page limits apply before opportunity ordering", () => {
  const filter = context();
  const pool = [
    candidate("  SKI  BOOT sizing", 100, 5),
    candidate("boot size charts", 100, 5),
    candidate("equipment fitting maintenance", 100, 5),
    candidate("What is skate skiing", 50, 15),
    candidate("What is ice", 100, 4),
    candidate("Best snow shoes", 200, 0),
    candidate("best rental cars", 200, 0),
    candidate("top 5 skis", 0, null),
    candidate("best ski apps", 500, 0),
    candidate("ski pole repairs", 49, 0),
    candidate("beeswax", 70, 16),
    { ...candidate("ski length", 90, 5), detectedLanguage: "es-ES" },
    { ...candidate("ski size", 90, 5), isAnotherLanguage: true },
    candidate("Moonlight trail", 120, null),
    candidate("moonlight trail", 100, 0),
    candidate("wax removal", 90, 0),
  ];
  const result = filterCandidates(pool, filter);
  expect(result.kept.map((row) => row.keyword)).toEqual([
    "moonlight trail",
    "what is ice",
    "wax removal",
    "what is skate skiing",
  ]);
  expect(result.dropped).toEqual({
    volume: 1,
    kd: 1,
    blocked: 4,
    duplicate: 1,
    "near-duplicate": 2,
    language: 2,
  });
  expect(filter.pageTypeRoom?.listLike).toEqual(0);
  expect(
    filterCandidates([candidate("8 ideas for skiers", 1000, 0)], filter).dropped
      .blocked,
  ).toEqual(1);
  expect(pageTypeOf("best time for skiing")).toBeNull();
  expect(pageTypeOf("מה ההבדל בין גלישה להליכה")).toBe("versus");
  expect(pageTypeOf("אפליקציות סקי מומלצות")).toBe("self-promo");
});

test("difficulty recovery picks the highest measured volume for terms with no available score", () => {
  const input = [
    candidate("Ski waxing", 50, null),
    candidate("ski waxing", 95, null),
    candidate("ski size", 75, null),
    candidate("frozen lake", 80, null),
    candidate("ski boots", 100, null),
    candidate("Ski Boots", 80, 20),
    candidate("top 3 skis", 100, null),
    candidate("boot size chart", 200, null),
    candidate("rental car", 55, null),
    candidate("what is frost", 10, null),
  ];
  const filter = context();
  expect(kdRecoveryKeys(input, filter, 2)).toEqual([
    "ski waxing",
    "frozen lake",
  ]);
  expect(filter.pageTypeRoom).toEqual({ versus: 1, listLike: 2 });
});

test("the 56-day comparison gate and the 28-day cooldown end at their exact boundaries", () => {
  const prior = (elapsed: number) => [
    { keyword: "boots vs shoes", createdAt: ago(elapsed) },
  ];
  expect(pageTypeRoom(55.99, [], now).versus).toBe(0);
  expect(pageTypeRoom(56, prior(27.99), now).versus).toBe(0);
  expect(pageTypeRoom(56, prior(28), now).versus).toBe(1);
  expect(isYoungSite(ago(89.99), now.getTime())).toBeTrue();
  expect(isYoungSite(ago(90), now.getTime())).toBeFalse();
});

test("capacity is applied before a young site's two-cluster limit", () => {
  const rows = ["skiing", "boots", "wax", null, "skiing"].map((cluster, i) => ({
    ...candidate("topic " + i, 50, 10),
    cluster,
  }));
  const limits = { needed: 4, visibleNeeded: 2, open: ["boots"], young: true };
  expect(selectRanked(rows, limits).map((row) => row.status)).toEqual([
    "approved",
    "approved",
    "deferred",
    "pending",
    "deferred",
  ]);
  expect(
    selectRanked(rows, { ...limits, young: false }).map((row) => row.status),
  ).toEqual(["approved", "approved", "pending", "pending", "deferred"]);
  expect(openCluster(["wax", "boots", "boots", "wax"])).toBe("wax");
  expect(openCluster([...Array(12).fill("boots"), "wax"])).toBeNull();
  expect(ideasNeeded(1, 3)).toBe(5);
  expect(backlogNeeded(1, backlogTarget(3))).toBe(23);
  expect(backlogShort(12, 3)).toBeFalse();
  expect(backlogTarget(0)).toBe(8);
  expect(backlogTarget(99)).toBe(100);
  expect(earlyResearchAllowed({ recent_added: [1, 0] })).toBeFalse();
  expect(researchEveryMs({ recent_added: [0, 0] })).toBe(28 * day);
  expect(researchEveryMs({ recent_added: [1, 0] })).toBe(6.5 * day);
});

test("Search Console requires observed dates, weighted position, demand and queue room before judging", () => {
  const source = history();
  source.search = Array.from({ length: 25 }, (_, i) => ({
    date: ago(i + 1).slice(0, 10),
    queries:
      i >= 5
        ? []
        : [
            {
              query: "country ski gear",
              impressions: i ? 2 : 22,
              position: i ? 1 : 15,
            },
            { query: "cross country poles", impressions: 9, position: 14 },
            { query: "cross country racing", impressions: 8, position: 14 },
            { query: "country race course", impressions: 7, position: 14 },
            { query: "country ski trail", impressions: 6, position: 10 },
            { query: "best country apps", impressions: 10, position: 50 },
            { query: "country maps", impressions: 5, position: 50 },
            { query: "country rental cars", impressions: 15, position: 50 },
            { query: "country boots?", impressions: 15, position: 50 },
            { query: "alpine weather", impressions: 10, position: 50 },
            { query: "ski boot sizing", impressions: 40, position: 20 },
            ...(i < 4
              ? [{ query: "country ski rules", impressions: 25, position: 20 }]
              : []),
          ],
  }));
  const stats = { total: 8, fromSearch: 5, approved: 5 };
  const plan = searchPlan(profile, source, now, stats);
  expect(plan.room).toBe(2);
  expect(plan.batch.map((row) => row.keyword)).toEqual([
    "alpine weather",
    "cross country poles",
    "cross country racing",
    "country race course",
  ]);
  const weighted = plan.decisions.find(
    (row) => row.keyword === "country ski gear",
  );
  expect(weighted?.position).toBeCloseTo(338 / 30);
  expect(weighted?.status).toBe("deferred");
  expect(plan.decisions.filter((row) => row.status === "skipped")).toHaveLength(
    7,
  );
  applySearchJudgments(plan, 5, [{ ...pass, fit: 0.1 }, pass, pass, pass]);
  expect(plan.batch.map((row) => row.status)).toEqual([
    "rejected",
    "approved",
    "pending",
    "deferred",
  ]);
  expect(
    searchPlan(profile, source, now, { ...stats, fromSearch: 7 }).batch,
  ).toHaveLength(0);
  source.search.pop();
  source.search.push(source.search[0]!);
  expect(searchPlan(profile, source, now, stats).batch).toHaveLength(0);
});
