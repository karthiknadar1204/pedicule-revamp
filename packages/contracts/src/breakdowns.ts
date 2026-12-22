import type { CompetitorAnswer } from "./competitors";
import { wilson95 } from "./metrics";
import type { ReportRecord } from "./reports";
import { canonicalPage } from "./sources";

export function estimatedSpecificity(question: string) {
  const constraints =
    question.match(
      /\b(?:under|without|within|between|only|except|in|for|with|below|less than)\b|\d+/gi,
    )?.length ?? 0;
  const words = question.trim().split(/\s+/).length;
  if (constraints >= 2 || words > 22) return "niche";
  if (constraints || words > 14) return "mid";
  return "general";
}

export function dimensionValue<K extends keyof ReportRecord>(
  row: ReportRecord,
  key: K,
): ReportRecord[K] | string {
  if (key === "specificity")
    return row.specificity ?? estimatedSpecificity(row.question);
  if (key === "targetUrl")
    return row.targetUrl
      ? (canonicalPage(row.targetUrl) ?? row.targetUrl)
      : "Unassigned";
  return row[key];
}

type Sample = Pick<
  CompetitorAnswer,
  "brand" | "mentions" | "assessments" | "results"
>;

function entity(name: string, brand: boolean) {
  return {
    name,
    brand,
    mentions: 0,
    answered: 0,
    positions: 0,
    prominence: 0,
    assessed: 0,
    reviewed: 0,
    recommended: 0,
    tone: { positive: 0, neutral: 0, negative: 0, mixed: 0 },
  };
}

export function shareOfVoice(answers: Sample[], company: string) {
  const brand = entity(company, true);
  const competitors = new Map<string, ReturnType<typeof entity>>();
  let total = 0;
  let covered = 0;
  for (const answer of answers) {
    const roster = new Map([[answer.brand, brand]]);
    for (const { name } of answer.results) {
      if (name === answer.brand) continue;
      const rival = competitors.get(name) ?? entity(name, false);
      competitors.set(name, rival);
      roster.set(name, rival);
    }
    const seen = new Set<string>();
    for (const hit of answer.mentions) {
      const row = roster.get(hit.name);
      if (!row || hit.review || hit.kind === "domain") continue;
      total++;
      row.mentions++;
      if (seen.has(hit.name)) continue;
      seen.add(hit.name);
      row.answered++;
      if (hit.prominence !== null) {
        row.positions++;
        row.prominence += 1 - hit.prominence;
      }
      const assessment = answer.assessments?.find((a) => a.name === hit.name);
      if (!assessment) continue;
      if (assessment.tone !== "unknown" || assessment.recommended !== null)
        row.reviewed++;
      if (assessment.tone !== "unknown") row.tone[assessment.tone]++;
      if (assessment.recommended !== null) {
        row.assessed++;
        if (assessment.recommended) row.recommended++;
      }
    }
    if (seen.size) covered++;
  }
  const rows = [
    brand,
    ...[...competitors.values()].sort(
      (a, b) => b.mentions - a.mentions || a.name.localeCompare(b.name),
    ),
  ].map((row) => ({
    ...row,
    share: total ? row.mentions / total : null,
    average: row.positions ? row.prominence / row.positions : null,
    rate: row.assessed ? row.recommended / row.assessed : null,
  }));
  const interval = answers.length ? wilson95(covered, answers.length) : null;
  const signal = !answers.length
    ? "No eligible answers"
    : !competitors.size
      ? "No competitors tracked"
      : !covered
        ? "No tracked mentions"
        : interval && interval[1] < 0.5
          ? "Low coverage"
          : !brand.answered
            ? "Competitors only"
            : null;
  return { total, covered, rows, interval, signal };
}
