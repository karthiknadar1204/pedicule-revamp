import { createHash } from "node:crypto";
import {
  calculateMetrics,
  dimensionValue,
  comparePeriods,
  metricIncludes,
  rateMatches,
  rateMetric,
  type DashboardRecordsQuery,
  type Question,
  type ReportFilters,
  type ReportGroup,
  type ReportGroupsQuery,
  type ReportRecord,
  type UnmeasuredPromptsQuery,
} from "@repo/contracts";
import { and, inArray } from "drizzle-orm";
import { buyers, topics } from "./library-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { products } from "./site-schema";
import { WorkspaceError, type Tx } from "./tenant";

type Page = { limit?: number; cursor?: string };
function paginate<Row>(
  id: string,
  resource: string,
  { limit, cursor, ...filters }: Page,
  items: Row[],
  key: (row: Row) => string,
) {
  const tag = createHash("sha256")
    .update(JSON.stringify([id, resource, filters]))
    .digest("base64url");
  const token = (row: Row) => tag + "_" + key(row);
  const start = cursor ? items.findIndex((r) => token(r) === cursor) + 1 : 0;
  if (cursor && !start) throw new WorkspaceError(400, "INVALID_CURSOR");
  const end = start + (limit ?? 50);
  return {
    rows: items.slice(start, end),
    next: end < items.length ? token(items[end - 1]!) : null,
  };
}

function variant(source: string | undefined, variants: string | undefined) {
  return (
    variants === undefined || (source === "variant") === (variants === "true")
  );
}

export function recordsPage(
  id: string,
  records: ReportRecord[],
  query: DashboardRecordsQuery,
) {
  const {
    result,
    metric,
    variants,
    cursor: _,
    limit: __,
    period: ___,
    ...filters
  } = query;
  const keys = Object.keys(filters) as (keyof typeof filters)[];
  let eligible = 0;
  let mentioned = 0;
  const rate = rateMetric.safeParse(metric);
  const sample = rate.success ? { matched: 0, total: 0 } : null;
  const selected = records.filter((row) => {
    if (
      !variant(row.source, variants) ||
      keys.some((k) => dimensionValue(row, k) !== filters[k])
    )
      return false;
    if (row.answered) {
      eligible++;
      if (row.mentions) mentioned++;
    }
    if (metric && !metricIncludes(metric, row)) return false;
    if (rate.success && sample) {
      const matched = rateMatches[rate.data](row);
      sample.total++;
      if (matched) sample.matched++;
      if (result === "matched") return matched;
    }
    if (result === "mentioned") return row.answered && row.mentions > 0;
    if (result === "missed") return row.answered && row.mentions === 0;
    if (result === "eligible") return row.answered;
    return true;
  });
  return {
    ...paginate(
      id,
      "records",
      query,
      selected.reverse(),
      (row) => row.observationId,
    ),
    eligible,
    mentioned,
    sample,
    total: selected.length,
  };
}

type Bucket = {
  value: string;
  label: string;
  channel: ReportRecord["channel"];
  current: ReportRecord[];
  previous: ReportRecord[];
};

function buckets(
  current: ReportRecord[],
  previous: ReportRecord[],
  filters: ReportFilters,
  { channel, by, variants }: ReportGroupsQuery,
) {
  const groups = new Map<string, Bucket>();
  const shift = filters.previousFrom
    ? Date.parse(filters.from) - Date.parse(filters.previousFrom)
    : 0;
  for (const period of ["current", "previous"] as const) {
    for (const row of period === "current" ? current : previous) {
      if (
        (channel && row.channel !== channel) ||
        !variant(row.source, variants)
      )
        continue;
      const value =
        by === "day" && period === "previous"
          ? new Date(Date.parse(row.day) + shift).toISOString().slice(0, 10)
          : dimensionValue(row, by);
      if (!value) continue;
      const key = row.channel + ":" + value;
      let group = groups.get(key);
      if (!group) {
        if (period === "previous") continue;
        group = {
          value,
          label: value,
          channel: row.channel,
          current: [],
          previous: [],
        };
        groups.set(key, group);
      }
      if (by === "promptId" && period === "current") group.label = row.question;
      group[period].push(row);
    }
  }
  return [...groups.values()];
}

export async function groupsPage(
  tx: Tx,
  scope: ProviderScope,
  id: string,
  current: ReportRecord[],
  previous: ReportRecord[],
  filters: ReportFilters,
  query: ReportGroupsQuery,
) {
  const { by, misses } = query;
  const groups = buckets(current, previous, filters, query)
    .map((group) => ({ ...group, metrics: calculateMetrics(group.current) }))
    .filter(
      ({ metrics }) =>
        misses !== "true" ||
        (metrics.eligible >= 2 && metrics.mentionRate.numerator === 0),
    )
    .sort((a, b) => {
      if (by === "day")
        return (
          b.value.localeCompare(a.value) || a.channel.localeCompare(b.channel)
        );
      const rate =
        (a.metrics.mentionRate.value ?? 2) - (b.metrics.mentionRate.value ?? 2);
      return (
        rate ||
        b.metrics.eligible - a.metrics.eligible ||
        a.value.localeCompare(b.value) ||
        a.channel.localeCompare(b.channel)
      );
    });
  const page = paginate(
    id,
    "groups",
    query,
    groups,
    (group) => group.current[0]!.observationId,
  );
  const rows: ReportGroup[] = page.rows.map(
    ({ value, label, channel, metrics, current, previous }) => ({
      value,
      label,
      channel,
      metrics,
      ...(by === "specificity"
        ? { estimated: current.filter((r) => !r.specificity).length }
        : {}),
      trend: filters.previousFrom ? comparePeriods(previous, current) : null,
    }),
  );
  const ids = rows.map((row) => row.value);
  if (
    ids.length &&
    (by === "buyerId" || by === "topicId" || by === "productId")
  ) {
    const table = { buyerId: buyers, topicId: topics, productId: products }[by];
    const names = await tx
      .select({ id: table.id, name: table.name })
      .from(table)
      .where(and(matches(scope, table), inArray(table.id, ids)));
    for (const row of rows)
      row.label = names.find((n) => n.id === row.value)?.name ?? row.value;
  }
  return { rows, next: page.next };
}

export function unmeasuredPage(
  id: string,
  questions: Question[],
  current: ReportRecord[],
  filters: ReportFilters,
  query: UnmeasuredPromptsQuery,
) {
  const measured = new Set(current.map((r) => r.promptId));
  const dimensions = [
    "buyerId",
    "productId",
    "topicId",
    "journey",
    "market",
    "language",
    "track",
    "targetUrl",
  ] as const;
  const selected = questions.filter(
    (q) =>
      !measured.has(q.id) &&
      variant(q.source, query.variants) &&
      (!filters.promptId || q.id === filters.promptId) &&
      (filters.cohort === "all" || filters.cohort === q.kind) &&
      dimensions.every((k) => filters[k] === undefined || q[k] === filters[k]),
  );
  return paginate(id, "unmeasured", query, selected, (q) => q.id);
}
