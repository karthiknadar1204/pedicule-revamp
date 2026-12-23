import type { MetricName, Metrics, RateMetric, ReportRecord } from "./reports";

export { comparePeriods, comparisonSettings } from "./comparison";

type Interval = [number, number];

export function wilson95(successes: number, total: number): Interval {
  const z = 1.959963984540054;
  const center = successes + z ** 2 / 2;
  const margin =
    z * Math.sqrt(successes * (1 - successes / total) + z ** 2 / 4);
  const scale = total + z ** 2;
  return [
    successes === 0 ? 0 : (center - margin) / scale,
    successes === total ? 1 : (center + margin) / scale,
  ];
}

function ratio(numerator: number, denominator: number, binomial: boolean) {
  return {
    numerator,
    denominator,
    value: denominator ? numerator / denominator : null,
    interval: denominator && binomial ? wilson95(numerator, denominator) : null,
  };
}

export function metricIncludes(metric: MetricName, row: ReportRecord): boolean {
  if (metric === "collection") return true;
  if (metric === "overview")
    return row.target === "google-overview" && row.observed;
  if (!row.answered) return false;
  switch (metric) {
    case "shareOfVoice":
      return row.occurrences > 0;
    case "judgmentCoverage":
    case "recommendationAmongMentions":
      return row.mentions > 0;
    case "ownedPage":
      return row.citations;
    case "exactPage":
      return row.citations && !!row.targetUrl;
    case "averageRank":
    case "topThree":
      return row.mentions > 0 && row.rank !== null;
    case "positive":
    case "neutral":
    case "negative":
    case "mixed":
      return row.mentions > 0 && row.tone !== "unknown";
    case "mentionRate":
    case "recommendationAmongAnswers":
    case "citationCoverage":
    case "topicScore":
      return true;
  }
}

function topicScore(records: readonly ReportRecord[]) {
  const questions = new Map<string, { hits: number; answers: number }>();
  for (const row of records) {
    if (!metricIncludes("topicScore", row)) continue;
    const counts = questions.get(row.promptId) ?? { hits: 0, answers: 0 };
    counts.hits += Number(row.mentions > 0);
    counts.answers++;
    questions.set(row.promptId, counts);
  }
  let sum = 0;
  for (const { hits, answers } of questions.values()) sum += hits / answers;
  return ratio(sum, questions.size, false);
}

export const rateMatches = {
  collection: (r) => r.observed,
  overview: (r) => r.outcome === "answered",
  mentionRate: (r) => r.mentions > 0,
  judgmentCoverage: (r) => r.recommended !== null,
  recommendationAmongMentions: (r) => r.recommended === true,
  recommendationAmongAnswers: (r) => r.mentions > 0 && r.recommended === true,
  citationCoverage: (r) => r.citations,
  ownedPage: (r) => r.owned,
  exactPage: (r) => r.exact,
  topThree: (r) => r.rank !== null && r.rank <= 3,
  positive: (r) => r.tone === "positive",
  neutral: (r) => r.tone === "neutral",
  negative: (r) => r.tone === "negative",
  mixed: (r) => r.tone === "mixed",
} satisfies Record<RateMetric, (row: ReportRecord) => boolean>;

const scores = {
  ...rateMatches,
  averageRank: (r: ReportRecord) => r.rank!,
  shareOfVoice: (r: ReportRecord) => r.mentions,
};

export function calculateMetrics(records: readonly ReportRecord[]): Metrics {
  function rate(metric: keyof typeof scores) {
    const score = scores[metric];
    let numerator = 0;
    let denominator = 0;
    let question: string | undefined;
    let binomial = metric !== "averageRank" && metric !== "shareOfVoice";
    for (const row of records) {
      if (!metricIncludes(metric, row)) continue;
      numerator += Number(score(row));
      denominator += metric === "shareOfVoice" ? row.occurrences : 1;
      question ??= row.promptId;
      if (question !== row.promptId) binomial = false;
    }
    return ratio(numerator, denominator, binomial);
  }

  const mentionRate = rate("mentionRate");
  const averageRank = rate("averageRank");
  const positive = rate("positive");
  return {
    scheduled: records.length,
    eligible: mentionRate.denominator,
    prose: mentionRate.numerator - averageRank.denominator,
    judgedTone: positive.denominator,
    collection: rate("collection"),
    overview: rate("overview"),
    mentionRate,
    shareOfVoice: rate("shareOfVoice"),
    judgmentCoverage: rate("judgmentCoverage"),
    recommendationAmongMentions: rate("recommendationAmongMentions"),
    recommendationAmongAnswers: rate("recommendationAmongAnswers"),
    citationCoverage: rate("citationCoverage"),
    ownedPage: rate("ownedPage"),
    exactPage: rate("exactPage"),
    averageRank,
    topThree: rate("topThree"),
    topicScore: topicScore(records),
    positive,
    neutral: rate("neutral"),
    negative: rate("negative"),
    mixed: rate("mixed"),
  };
}
