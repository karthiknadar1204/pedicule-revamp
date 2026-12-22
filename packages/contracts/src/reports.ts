import { z } from "zod/mini";
import { outcome } from "./checks";
import { questionKind } from "./library";
import { timing } from "./schedules";
import { item } from "./text";
import { resourceId } from "./workspaces";

export const metricVersion = "1";
const count = z.int().check(z.nonnegative());
const date = z.iso.date().check(z.refine((d) => !d.startsWith("0000")));
const instant = z.iso.datetime({ offset: true });
const channel = z.enum(["api", "router", "app"]);
const track = z.enum(["monitoring", "experiment"]);
const cohort = z.enum(["discovery", "branded", "comparison", "all"]);
const timeZone = timing.shape.timeZone;
const period = { from: date, to: date, timeZone };
const range = (from: string, to: string) => from <= to;
export const rebuildInput = z
  .strictObject(period)
  .check(z.refine((v) => range(v.from, v.to)));

const dimensions = {
  channel: z.optional(channel),
  track: z.optional(track),
  productId: z.optional(resourceId),
  topicId: z.optional(resourceId),
  promptId: z.optional(resourceId),
  target: z.optional(item(120)),
  assistant: z.optional(item(160)),
  supplier: z.optional(item(120)),
  market: z.optional(item(120)),
  language: z.optional(item(35)),
  login: z.optional(item(80)),
  journey: z.optional(item(120)),
  targetUrl: z.optional(item(2048)),
  previousFrom: z.optional(date),
  previousTo: z.optional(date),
};
const version = z.literal(metricVersion);
const reportFilters = z.strictObject({
  ...period,
  ...dimensions,
  cohort,
  version,
});
export type ReportFilters = z.infer<typeof reportFilters>;
export const reportQuery = z
  .strictObject({
    ...dimensions,
    from: z.optional(date),
    to: z.optional(date),
    timeZone: z.optional(timeZone),
    cohort: z.optional(cohort),
    version: z.optional(version),
    source: z.optional(z.enum(["raw", "daily"])),
  })
  .check(
    z.refine(
      (q) =>
        ((!q.from && !q.to) || !!(q.from && q.to && range(q.from, q.to))) &&
        ((!q.previousFrom && !q.previousTo) ||
          !!(
            q.previousFrom &&
            q.previousTo &&
            q.from &&
            q.previousTo < q.from &&
            range(q.previousFrom, q.previousTo)
          )),
    ),
  );
export type ReportQuery = z.infer<typeof reportQuery>;
export const reportRecord = z.object({
  observationId: resourceId,
  checkId: resourceId,
  promptId: resourceId,
  answerId: z.nullable(resourceId),
  createdAt: instant,
  day: date,
  question: z.string(),
  kind: questionKind,
  track,
  topicId: resourceId,
  productId: resourceId,
  journey: z.string(),
  targetUrl: z.nullable(z.string()),
  channel,
  assistant: z.string(),
  supplier: z.string(),
  target: z.string(),
  model: z.string(),
  login: z.string(),
  market: z.string(),
  language: z.string(),
  repeat: count,
  revision: count,
  capabilityVersion: count,
  company: z.string(),
  rivals: z.array(z.string()),
  catalog: z.string(),
  ownership: z.string(),
  analysisRevision: z.nullable(count),
  rule: z.string(),
  outcome,
  excluded: z.nullable(z.string()),
  search: z.boolean(),
  observed: z.boolean(),
  answered: z.boolean(),
  citations: z.boolean(),
  owned: z.boolean(),
  exact: z.boolean(),
  mentions: count,
  occurrences: count,
  rank: z.nullable(count),
  recommended: z.nullable(z.boolean()),
  tone: z.enum(["positive", "negative", "neutral", "mixed", "unknown"]),
});
export type ReportRecord = z.infer<typeof reportRecord>;
const nullableNumber = z.nullable(z.number());
const interval = z.nullable(z.tuple([z.number(), z.number()]));
const metric = z.object({
  numerator: z.number(),
  denominator: count,
  value: nullableNumber,
  interval,
});
export type Metric = z.infer<typeof metric>;
const measures = z.object({
  collection: metric,
  overview: metric,
  mentionRate: metric,
  shareOfVoice: metric,
  judgmentCoverage: metric,
  recommendationAmongMentions: metric,
  recommendationAmongAnswers: metric,
  citationCoverage: metric,
  ownedPage: metric,
  exactPage: metric,
  averageRank: metric,
  topThree: metric,
  topicScore: metric,
  positive: metric,
  neutral: metric,
  negative: metric,
  mixed: metric,
});
export const metricName = z.keyof(measures);
export type MetricName = z.infer<typeof metricName>;
const metrics = z.object({
  ...measures.shape,
  prose: count,
  eligible: count,
  scheduled: count,
  judgedTone: count,
});
export type Metrics = z.infer<typeof metrics>;
const counts = z.record(z.string(), count);
const trend = z.object({
  previous: nullableNumber,
  current: nullableNumber,
  changePoints: nullableNumber,
  interval,
  matchedQuestions: count,
  previousCount: count,
  currentCount: count,
  excludedPrevious: count,
  excludedCurrent: count,
  reasons: counts,
  insufficient: z.boolean(),
});
export type Trend = z.infer<typeof trend>;
export const visibilityReport = z.object({
  snapshotId: resourceId,
  createdAt: instant,
  workspaceId: resourceId,
  projectId: resourceId,
  filters: reportFilters,
  metrics,
  eligibleIds: z.array(resourceId),
  excluded: counts,
  excludedCohort: count,
  analysisVersions: z.array(count),
  freshness: z.nullable(instant),
  channels: z.array(z.object({ channel, metrics })),
  rivals: z.array(z.string()),
  trend: z.nullable(trend),
});
export type VisibilityReport = z.infer<typeof visibilityReport>;
export const reportEvidence = z.object({
  rows: z.array(reportRecord),
  total: count,
  offset: count,
});
export type ReportEvidence = z.infer<typeof reportEvidence>;
export const evidenceQuery = z.strictObject({
  metric: z.optional(metricName),
  period: z.optional(z.enum(["current", "previous"])),
  offset: z.optional(z.coerce.number().check(z.int(), z.gte(0))),
  limit: z.optional(z.coerce.number().check(z.int(), z.gte(1), z.lte(100))),
});
