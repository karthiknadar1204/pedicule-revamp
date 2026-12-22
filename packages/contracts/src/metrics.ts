import type { MetricName, Metrics, ReportRecord } from "./reports";

export { comparePeriods } from "./comparison";

type Interval = [number, number];

function wilson95(successes: number, total: number): Interval {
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

export function calculateMetrics(records: readonly ReportRecord[]): Metrics {
  function rate(
    metric: MetricName,
    score: (row: ReportRecord) => number | boolean,
  ) {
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

  const mentionRate = rate("mentionRate", (r) => r.mentions > 0);
  const averageRank = rate("averageRank", (r) => r.rank!);
  const positive = rate("positive", (r) => r.tone === "positive");
  return {
    scheduled: records.length,
    eligible: mentionRate.denominator,
    prose: mentionRate.numerator - averageRank.denominator,
    judgedTone: positive.denominator,
    collection: rate("collection", (r) => r.observed),
    overview: rate("overview", (r) => r.outcome === "answered"),
    mentionRate,
    shareOfVoice: rate("shareOfVoice", (r) => r.mentions),
    judgmentCoverage: rate("judgmentCoverage", (r) => r.recommended !== null),
    recommendationAmongMentions: rate(
      "recommendationAmongMentions",
      (r) => r.recommended === true,
    ),
    recommendationAmongAnswers: rate(
      "recommendationAmongAnswers",
      (r) => r.mentions > 0 && r.recommended === true,
    ),
    citationCoverage: rate("citationCoverage", (r) => r.citations),
    ownedPage: rate("ownedPage", (r) => r.owned),
    exactPage: rate("exactPage", (r) => r.exact),
    averageRank,
    topThree: rate("topThree", (r) => r.rank! <= 3),
    topicScore: topicScore(records),
    positive,
    neutral: rate("neutral", (r) => r.tone === "neutral"),
    negative: rate("negative", (r) => r.tone === "negative"),
    mixed: rate("mixed", (r) => r.tone === "mixed"),
  };
}
