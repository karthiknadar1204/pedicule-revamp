import { expect, test } from "bun:test";
import { calculateMetrics, comparePeriods, metricIncludes } from "./metrics";
import { reportRecord, type ReportRecord } from "./reports";

const question = reportRecord.parse({
  observationId: crypto.randomUUID(),
  checkId: crypto.randomUUID(),
  promptId: crypto.randomUUID(),
  answerId: crypto.randomUUID(),
  createdAt: "2026-12-22T15:00:00Z",
  day: "2026-12-22",
  question: "Which providers host static sites?",
  kind: "discovery",
  track: "monitoring",
  topicId: crypto.randomUUID(),
  productId: crypto.randomUUID(),
  journey: "awareness",
  targetUrl: "https://pages.github.com/",
  channel: "app",
  assistant: "Google AI Overview",
  supplier: "dataforseo",
  target: "google-overview",
  model: "overview",
  login: "signed-out",
  market: "India",
  language: "en",
  repeat: 1,
  revision: 1,
  capabilityVersion: 1,
  company: "GitHub Pages",
  rivals: ["Netlify", "Vercel"],
  catalog: "catalog-1",
  ownership: "pages.github.com",
  analysisRevision: 1,
  rule: "mentions-v1",
  outcome: "answered",
  excluded: null,
  search: true,
  observed: true,
  answered: true,
  citations: true,
  owned: false,
  exact: false,
  mentions: 0,
  occurrences: 0,
  rank: null,
  recommended: null,
  tone: "unknown",
});

function series(promptId: string, answers: number, hits: number) {
  return Array.from({ length: answers }, (_, i) => ({
    ...question,
    promptId,
    repeat: i + 1,
    answerId: crypto.randomUUID(),
    checkId: crypto.randomUUID(),
    observationId: crypto.randomUUID(),
    mentions: Number(i < hits),
    occurrences: 1,
  }));
}

function absent(outcome: ReportRecord["outcome"]): ReportRecord {
  return {
    ...question,
    observationId: crypto.randomUUID(),
    checkId: crypto.randomUUID(),
    answerId: null,
    analysisRevision: null,
    outcome,
    excluded: outcome,
    observed: outcome === "no_overview",
    answered: false,
    citations: false,
  };
}

test("thirteen searches preserve every visibility numerator, denominator and contributing population", () => {
  const answers = series(question.promptId, 10, 3).map(
    (r, i): ReportRecord => ({
      ...r,
      mentions: i < 3 ? 2 : 0,
      occurrences: i < 5 ? 3 : 2,
      recommended: i < 3 ? i < 2 : null,
      tone: i < 2 ? "positive" : i === 2 ? "negative" : "unknown",
      rank: i === 0 ? 2 : i === 1 ? 4 : null,
      citations: i < 8,
      owned: i < 2,
      exact: i === 0,
    }),
  );
  const records = [
    ...answers,
    absent("failed"),
    absent("no_overview"),
    absent("no_overview"),
  ];
  const result = calculateMetrics(records);
  expect(result).toMatchObject({
    scheduled: 13,
    eligible: 10,
    judgedTone: 3,
    prose: 1,
  });
  const measures = {
    collection: [12, 13],
    overview: [10, 12],
    mentionRate: [3, 10],
    shareOfVoice: [6, 25],
    judgmentCoverage: [3, 3],
    recommendationAmongMentions: [2, 3],
    recommendationAmongAnswers: [2, 10],
    citationCoverage: [8, 10],
    ownedPage: [2, 8],
    exactPage: [1, 8],
    averageRank: [6, 2],
    topThree: [1, 2],
    positive: [2, 3],
    negative: [1, 3],
    neutral: [0, 3],
    mixed: [0, 3],
    topicScore: [0.3, 1],
  } as const;
  for (const name of Object.keys(measures) as (keyof typeof measures)[]) {
    const [numerator, denominator] = measures[name];
    expect(result[name]).toMatchObject({
      numerator,
      denominator,
      value: numerator / denominator,
    });
    const rows = records.filter((r) => metricIncludes(name, r));
    expect(calculateMetrics(rows)[name]).toEqual(result[name]);
    if (name === "shareOfVoice")
      expect(rows.reduce((n, r) => n + r.occurrences, 0)).toBe(25);
    else if (name === "topicScore")
      expect(new Set(rows.map((r) => r.promptId)).size).toBe(1);
    else expect(rows).toHaveLength(denominator);
  }
  expect(result.mentionRate.interval![0]).toBeCloseTo(0.10779, 5);
  expect(result.mentionRate.interval![1]).toBeCloseTo(0.60322, 5);
  expect(result.shareOfVoice.interval).toBeNull();
  expect(result.averageRank.interval).toBeNull();
});

test("missing, known zero, partial capture and unjudged answers have distinct denominators", () => {
  const empty = calculateMetrics([]);
  expect(empty.collection).toEqual({
    numerator: 0,
    denominator: 0,
    value: null,
    interval: null,
  });
  const incomplete = calculateMetrics([
    absent("failed"),
    absent("skipped"),
    absent("refused"),
    absent("unknown_submission"),
    absent("unsupported"),
    absent("pending"),
    absent("canceled"),
  ]);
  expect(incomplete.collection.value).toBe(0);
  expect(incomplete.collection.interval![0]).toBe(0);
  expect(incomplete.mentionRate.value).toBeNull();
  const result = calculateMetrics([
    question,
    { ...question, citations: false, mentions: 1, occurrences: 1 },
    {
      ...question,
      targetUrl: null,
      owned: true,
      mentions: 1,
      occurrences: 1,
      recommended: false,
      tone: "mixed",
    },
  ]);
  expect(result.citationCoverage.value).toBe(2 / 3);
  expect(result.ownedPage.value).toBe(0.5);
  expect(result.exactPage).toMatchObject({
    numerator: 0,
    denominator: 1,
    value: 0,
  });
  expect(result.judgmentCoverage.value).toBe(0.5);
  expect(result.judgedTone).toBe(1);
  expect(result.mixed.value).toBe(1);
  expect(result.mixed.interval![1]).toBe(1);
  expect(result.averageRank.value).toBeNull();
  expect(result.prose).toBe(2);
  expect(calculateMetrics([question]).shareOfVoice.value).toBeNull();
  expect(
    calculateMetrics([question]).recommendationAmongMentions.value,
  ).toBeNull();
});

test("Overview availability counts observed answer surfaces before extraction and excludes other targets", () => {
  const result = calculateMetrics([
    {
      ...question,
      analysisRevision: null,
      answered: false,
      excluded: "analysis_pending",
    },
    absent("no_overview"),
    { ...question, channel: "api", target: "nano" },
  ]);
  expect(result.overview).toMatchObject({
    numerator: 1,
    denominator: 2,
    value: 0.5,
  });
  expect(result.collection.value).toBe(1);
  expect(result.eligible).toBe(1);
});

test("the topic mean gives a question with two answers equal weight to one with ten", () => {
  const records = [
    ...series(question.promptId, 10, 9),
    ...series(crypto.randomUUID(), 2, 1),
  ];
  const result = calculateMetrics(records);
  expect(result.topicScore).toEqual({
    numerator: 1.4,
    denominator: 2,
    value: 0.7,
    interval: null,
  });
  expect(result.mentionRate).toEqual({
    numerator: 10,
    denominator: 12,
    value: 10 / 12,
    interval: null,
  });
});

test("a matched change from 20% to 35% equals 15 percentage points, keeping the matched question count", () => {
  const prompts = Array.from({ length: 5 }, () => crypto.randomUUID());
  const previous = prompts.flatMap((p) => series(p, 20, 4));
  const current = prompts.flatMap((p) => series(p, 20, 7));
  expect(comparePeriods(previous, current)).toEqual({
    previous: 0.2,
    current: 0.35,
    changePoints: 15,
    interval: [15, 15],
    previousCount: 100,
    currentCount: 100,
    excludedPrevious: 0,
    excludedCurrent: 0,
    matchedQuestions: 5,
    insufficient: false,
    reasons: {},
  });
});

test("paired confidence limits preserve repeat clusters and stay stable when rows are reordered", () => {
  const previous: ReportRecord[] = [];
  const current: ReportRecord[] = [];
  for (let i = 0; i < 5; i++) {
    const id = crypto.randomUUID();
    const count = i === 0 ? 1000 : 1;
    previous.push(...series(id, count, 0));
    current.push(...series(id, count, i === 0 ? count : 0));
  }
  const trend = comparePeriods(previous, current);
  expect(trend).toMatchObject({
    current: 0.2,
    changePoints: 20,
    interval: [0, 60],
    matchedQuestions: 5,
  });
  expect(comparePeriods(previous.reverse(), current.reverse())).toEqual(trend);
});

test("unstable questions are excluded with the volume of the change, and sparse comparisons lack an interval", () => {
  const cases: [string, Partial<ReportRecord>][] = [
    ["supplier", { supplier: "new" }],
    ["wording", { question: "Which hosts?" }],
    ["ownership", { ownership: "github.com" }],
    ["model", { model: "model-2" }],
    ["rivals", { rivals: [...question.rivals, "Cloudflare"] }],
    ["analysis", { rule: "mentions-v2" }],
    ["search", { search: false }],
    ["capability", { capabilityVersion: 2 }],
    ["catalog", { catalog: "catalog-2" }],
    ["access", { channel: "api" }],
    ["revision", { revision: 2 }],
    ["cohort", { kind: "branded" }],
  ];
  for (const [reason, change] of cases) {
    const row = { ...question, ...change };
    const trend = comparePeriods([question, question], [row]);
    expect(trend).toMatchObject({
      reasons: { [reason]: 3 },
      previous: null,
      current: null,
      changePoints: null,
      excludedPrevious: 2,
      excludedCurrent: 1,
      matchedQuestions: 0,
      insufficient: true,
      interval: null,
    });
  }
  const result = comparePeriods(
    [...series(question.promptId, 10, 4), absent("failed")],
    [...series(question.promptId, 5, 3), ...series(crypto.randomUUID(), 7, 7)],
  );
  expect(result).toMatchObject({
    previous: 0.4,
    current: 0.6,
    changePoints: 20,
    interval: null,
    matchedQuestions: 1,
    previousCount: 10,
    currentCount: 5,
    excludedPrevious: 1,
    excludedCurrent: 7,
    insufficient: true,
    reasons: { ineligible: 1, unmatched: 7 },
  });
});

test("matched settings within one prompt keep their weight as the number of repeats changes", () => {
  const secondary = { ...question, market: "UK", mentions: 1, occurrences: 1 };
  const other = { ...secondary, market: "Australia" };
  const result = comparePeriods(
    [question, secondary, other],
    [question, question, secondary],
  );
  expect(result).toMatchObject({
    previous: 0.5,
    current: 0.5,
    changePoints: 0,
    reasons: { market: 1 },
    matchedQuestions: 1,
    previousCount: 2,
    currentCount: 3,
    excludedPrevious: 1,
  });
});
