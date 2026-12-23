import { sourceFilters } from "./source-view";
import { z } from "zod/mini";
import { outcome } from "./checks";
import { judgment } from "./analysis";
import { question, questionKind, specificity } from "./library";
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
  buyerId: z.optional(resourceId),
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
export const reportFilters = z.strictObject({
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

export function dashboardPeriod(timeZone: string, end: Date) {
  const to = new Intl.DateTimeFormat("sv-SE", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(end);
  const before = (days: number) =>
    new Date(Date.parse(to) - days * 86400000).toISOString().slice(0, 10);
  return {
    from: before(29),
    to,
    previousFrom: before(59),
    previousTo: before(30),
  };
}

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
  buyerId: z.optional(resourceId),
  source: z.optional(question.shape.source),
  topicId: resourceId,
  productId: resourceId,
  journey: z.string(),
  targetUrl: z.nullable(z.string()),
  specificity: z.optional(specificity),
  assessments: z.optional(
    z.array(z.pick(judgment, { name: true, tone: true, recommended: true })),
  ),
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
export const rateMetric = z.keyof(
  z.omit(measures, { averageRank: true, shareOfVoice: true, topicScore: true }),
);
export type RateMetric = z.infer<typeof rateMetric>;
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
  channels: z.array(
    z.object({ channel, metrics, trend: z.optional(z.nullable(trend)) }),
  ),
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

export const groupBy = z.enum([
  "assistant",
  "specificity",
  "targetUrl",
  "buyerId",
  "journey",
  "productId",
  "topicId",
  "market",
  "language",
  "promptId",
  "day",
]);
export type GroupBy = z.infer<typeof groupBy>;
export const dashboardCursor = z
  .string()
  .check(z.regex(/^[A-Za-z0-9_-]{1,256}$/));
const page = {
  limit: evidenceQuery.shape.limit,
  cursor: z.optional(dashboardCursor),
  variants: z.optional(z.enum(["true", "false"])),
};
const next = z.nullable(dashboardCursor);
export const reportGroupsQuery = z
  .strictObject({
    ...page,
    channel: dimensions.channel,
    by: groupBy,
    misses: z.optional(z.enum(["true", "false"])),
  })
  .check(z.refine((q) => q.misses !== "true" || q.by === "promptId"));
export type ReportGroupsQuery = z.infer<typeof reportGroupsQuery>;
export const reportGroup = z.object({
  value: z.string(),
  label: z.string(),
  channel,
  metrics,
  estimated: z.optional(count),
  trend: z.nullable(trend),
  question: z.optional(question),
});
export type ReportGroup = z.infer<typeof reportGroup>;
export const reportGroups = z.object({ rows: z.array(reportGroup), next });
export type ReportGroups = z.infer<typeof reportGroups>;
export const dashboardRecordsQuery = z
  .strictObject({
    ...page,
    result: z.optional(
      z.enum(["eligible", "mentioned", "missed", "matched", "all"]),
    ),
    channel: dimensions.channel,
    assistant: dimensions.assistant,
    journey: dimensions.journey,
    market: dimensions.market,
    language: dimensions.language,
    buyerId: dimensions.buyerId,
    topicId: dimensions.topicId,
    productId: dimensions.productId,
    promptId: dimensions.promptId,
    specificity: z.optional(specificity),
    targetUrl: z.optional(item(4096)),
    day: z.optional(date),
    observationId: z.optional(resourceId),
    answerId: z.optional(resourceId),
    metric: evidenceQuery.shape.metric,
    period: evidenceQuery.shape.period,
  })
  .check(
    z.refine(
      (q) => q.result !== "matched" || rateMetric.safeParse(q.metric).success,
    ),
  );
export type DashboardRecordsQuery = z.infer<typeof dashboardRecordsQuery>;
export const dashboardRecords = z.object({
  rows: z.array(reportRecord),
  total: count,
  eligible: count,
  mentioned: count,
  sample: z.nullable(z.object({ matched: count, total: count })),
  next,
});
export type DashboardRecords = z.infer<typeof dashboardRecords>;
export const unmeasuredPromptsQuery = z.strictObject(page);
export type UnmeasuredPromptsQuery = z.infer<typeof unmeasuredPromptsQuery>;
export const unmeasuredPrompts = z.object({ rows: z.array(question), next });
export type UnmeasuredPrompts = z.infer<typeof unmeasuredPrompts>;
export const competitorView = z.object({
  mode: z.optional(z.enum(["original", "current"])),
  tab: z.optional(z.enum(["overview", "discover", "claims", "facts"])),
  rival: z.optional(item(120)),
  groupChannel: z.optional(channel),
  comparisonMarket: dimensions.market,
  outcomeView: z.optional(
    z.enum([
      "losses",
      "both",
      "citationOnly",
      "mentions",
      "cited",
      "ranked",
      "top",
    ]),
  ),
});
export type CompetitorView = z.infer<typeof competitorView>;
export const dashboardViewInput = z.strictObject({
  ...competitorView.shape,
  ...sourceFilters.shape,
  name: item(80),
  filters: reportFilters.check(
    z.refine((v) => reportQuery.safeParse(v).success),
  ),
  page: z.enum(["home", "visibility", "prompts", "competitors", "sources"]),
  by: z.optional(groupBy),
  variants: z.optional(z.boolean()),
  misses: z.optional(z.boolean()),
  unmeasured: z.optional(z.boolean()),
});
export type DashboardViewInput = z.infer<typeof dashboardViewInput>;
export const dashboardView = z.object({
  id: resourceId,
  ...dashboardViewInput.shape,
});
export type DashboardView = z.infer<typeof dashboardView>;
export const dashboardViews = z.array(dashboardView);
export type DashboardViews = z.infer<typeof dashboardViews>;
export const dashboardStatus = z.object({
  latest: z.nullable(instant),
  running: count,
  timeZone,
  reviewed: z.boolean(),
  company: z.nullable(z.string()),
  markets: z.array(z.string()),
  languages: z.array(z.string()),
  assistants: z.array(z.string()),
});
export type DashboardStatus = z.infer<typeof dashboardStatus>;
