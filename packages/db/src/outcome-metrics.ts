import {
  canonicalPage,
  comparePeriods,
  comparisonSettings,
  googleMatch,
  outcomeReading,
  type OutcomePeriod,
  type OutcomeReading,
  type ReportRecord,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import { readGoogleLinks } from "./google-service";
import { matches, type ProviderScope } from "./provider-targets";
import { reportDays } from "./report-records";
import { siteProfiles } from "./site-schema";
import type { Tx } from "./tenant";

const week = 7 * 86400000;
const duration = 4 * week;

export type OutcomeTarget = {
  promptIds: string[];
  promptRevisions?: Record<string, number>;
  excludedPromptIds?: string[];
  publication: string;
  timeZone: string;
  url: string;
  newPage: boolean;
};

type Window = Pick<OutcomePeriod, "from" | "to">;
type Links = Partial<Record<"search" | "analytics", string>>;
export type OutcomeBaseline = {
  target: OutcomeTarget;
  period: OutcomePeriod;
  questions: ReportRecord[];
  controls: ReportRecord[];
  links: Links;
};

async function traffic(
  tx: Tx,
  scope: ProviderScope,
  window: Window,
  asOf: string,
  previous: Links | null,
) {
  const links: Links = {};
  const totals: Pick<OutcomePeriod, "clicks" | "sessions"> = {
    clicks: null,
    sessions: null,
  };
  const connections = await readGoogleLinks(
    tx,
    scope.workspaceId,
    scope.projectId,
  );
  if (!connections.length) return { links, totals };
  const [site] = await tx
    .select({ url: siteProfiles.url })
    .from(siteProfiles)
    .where(matches(scope, siteProfiles));
  for (const link of connections) {
    const { service, timeZone } = link.property;
    if (
      link.status === "failed" ||
      link.limited ||
      !site ||
      !googleMatch(site.url, link.property)
    )
      continue;
    if (previous && previous[service] !== link.id) continue;
    links[service] = link.id;
    const search = service === "search";
    const { rows } = await tx.execute<{ total: number | null }>(sql`
      with bounds as (
        select (${window.from}::timestamptz at time zone ${timeZone}) as first,
               (${window.to}::timestamptz at time zone ${timeZone})::date as stop
      ), days as (
        select first::date + (first::time <> '00:00'::time)::int as start, stop from bounds
      )
      select case when count(distinct date) = stop-start then sum(${search ? sql`clicks` : sql`sessions`})::float8 end as total
      from ${search ? sql`search_daily` : sql`analytics_daily`} cross join days
      where workspace_id=${scope.workspaceId} and project_id=${scope.projectId} and link_id=${link.id}
        and published and report=${search ? "totals" : "sessions"} and date>=start and date<stop
        and date < (${asOf}::timestamptz at time zone ${timeZone})::date
      group by start,stop`);
    totals[search ? "clicks" : "sessions"] = rows[0]?.total ?? null;
  }
  return { links, totals };
}

function similar(row: ReportRecord) {
  return JSON.stringify([
    row.productId,
    row.buyerId,
    row.topicId,
    row.kind,
    row.journey,
    row.target,
    row.supplier,
    row.model,
    row.market,
    row.language,
    row.search,
    row.login,
  ]);
}

function settings(row: ReportRecord) {
  return JSON.stringify([row.promptId, comparisonSettings(row)]);
}

function controlsFor(
  target: OutcomeTarget,
  questions: ReportRecord[],
  records: ReportRecord[],
) {
  const cohorts = new Set(questions.map(similar));
  const excluded = new Set([
    ...target.promptIds,
    ...(target.excludedPromptIds ?? []),
  ]);
  const pages = new Set([
    canonicalPage(target.url),
    ...questions.map((r) => r.targetUrl && canonicalPage(r.targetUrl)),
  ]);
  return records.filter(
    (r) =>
      !excluded.has(r.promptId) &&
      cohorts.has(similar(r)) &&
      r.targetUrl &&
      !pages.has(canonicalPage(r.targetUrl)),
  );
}

async function countPage(
  tx: Tx,
  scope: ProviderScope,
  rows: ReportRecord[],
  url: string,
) {
  if (!rows.length) return 0;
  const keys = rows.map((r) => ({
    id: r.answerId,
    revision: r.analysisRevision,
  }));
  const result = await tx.execute<{ count: number }>(sql`
    select count(distinct s.answer_id)::int as count from answer_sources s
    join jsonb_to_recordset(${JSON.stringify(keys)}::jsonb) as k(id uuid,revision int)
      on (s.answer_id,s.revision)=(k.id,k.revision)
    where s.workspace_id=${scope.workspaceId} and s.project_id=${scope.projectId}
      and s.data->>'role'='cited' and s.data->>'page'=${canonicalPage(url)}`);
  return result.rows[0]!.count;
}

async function sample(
  tx: Tx,
  scope: ProviderScope,
  target: OutcomeTarget,
  window: Window,
  asOf: string,
  baseline: OutcomeBaseline | null,
) {
  const day = new Intl.DateTimeFormat("sv-SE", {
    timeZone: target.timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const start = Date.parse(window.from);
  const end = Math.min(Date.parse(window.to), Date.parse(asOf));
  const days = await reportDays(
    tx,
    scope,
    { from: day.format(start), to: day.format(end), timeZone: target.timeZone },
    true,
  );
  const records = days
    .flatMap((d) => d.records)
    .filter(
      (r) =>
        r.track === "monitoring" &&
        r.answered &&
        Date.parse(r.createdAt) >= start &&
        Date.parse(r.createdAt) < end,
    );
  const ids = new Set(target.promptIds);
  const scoped = records.filter((r) => ids.has(r.promptId));
  const questions = scoped.filter((r) => {
    const version = target.promptRevisions?.[r.promptId];
    return version === undefined || version === r.revision;
  });
  const allowed = baseline && new Set(baseline.controls.map(settings));
  const controls = allowed
    ? records.filter((r) => allowed.has(settings(r)))
    : controlsFor(target, questions, records);
  const citations = questions.filter((r) => r.citations);
  const { links, totals } = await traffic(
    tx,
    scope,
    window,
    asOf,
    baseline?.links ?? null,
  );
  const period: OutcomePeriod = {
    ...window,
    ...totals,
    answers: questions.length,
    mentions: questions.filter((r) => r.mentions > 0).length,
    citationAnswers: citations.length,
    siteCitations: citations.filter((r) => r.owned).length,
    pageCitations:
      !baseline && target.newPage
        ? null
        : await countPage(tx, scope, citations, target.url),
    controlAnswers: controls.length,
    controlMentions: controls.filter((r) => r.mentions > 0).length,
  };
  return {
    period,
    questions,
    controls,
    links,
    changedRevision: scoped.length !== questions.length,
  };
}

export async function freezeBaseline(
  tx: Tx,
  scope: ProviderScope,
  target: OutcomeTarget,
): Promise<OutcomeBaseline> {
  const window = {
    from: new Date(Date.parse(target.publication) - duration).toISOString(),
    to: target.publication,
  };
  const { period, questions, controls, links } = await sample(
    tx,
    scope,
    target,
    window,
    target.publication,
    null,
  );
  return { target, period, questions, controls, links };
}

function completeWeeks(
  period: OutcomePeriod,
  rows: ReportRecord[],
  promptIds: string[],
) {
  const start = Date.parse(period.from);
  const weeks = new Map<string, Set<number>>();
  for (const row of rows) {
    const seen = weeks.get(row.promptId) ?? new Set<number>();
    seen.add(Math.floor((Date.parse(row.createdAt) - start) / week));
    weeks.set(row.promptId, seen);
  }
  return (
    promptIds.length > 0 && promptIds.every((id) => weeks.get(id)?.size === 4)
  );
}

function classify(
  invalid: boolean,
  incomplete: boolean,
  interval: OutcomeReading["interval"],
): OutcomeReading["status"] {
  if (invalid) return "invalid";
  if (incomplete || !interval) return "insufficient";
  if (interval[0] > 0) return "improved";
  if (interval[1] < 0) return "declined";
  return "no_clear_change";
}

export async function measureOutcome(
  tx: Tx,
  scope: ProviderScope,
  baseline: OutcomeBaseline,
  asOf: string,
): Promise<OutcomeReading> {
  const { target, period: before } = baseline;
  const end = Date.parse(target.publication) + duration;
  const window = { from: target.publication, to: new Date(end).toISOString() };
  const {
    period: after,
    questions,
    controls,
    changedRevision,
  } = await sample(tx, scope, target, window, asOf, baseline);
  const trend = comparePeriods(baseline.questions, questions);
  const comparison = comparePeriods(baseline.controls, controls);
  const reasons: string[] = [];
  const changed = Object.keys(trend.reasons).filter(
    (key) => key !== "unmatched",
  );
  if (changedRevision) changed.push("question revision");
  const invalid = changed.length > 0;
  if (invalid)
    reasons.push(`Comparison settings changed: ${changed.join(", ")}.`);
  if (Date.parse(asOf) < end)
    reasons.push("The 28-day observation period is still open.");
  if (trend.insufficient)
    reasons.push("At least five matched questions are needed.");
  if (
    !completeWeeks(before, baseline.questions, target.promptIds) ||
    !completeWeeks(after, questions, target.promptIds)
  )
    reasons.push(
      "Each approved question needs answers in all four weeks of both periods.",
    );
  const interval = invalid ? null : trend.interval;
  const status = classify(invalid, reasons.length > 0, interval);
  const controlIds = [...new Set(baseline.controls.map((r) => r.promptId))];
  const usableControls =
    !comparison.insufficient &&
    completeWeeks(before, baseline.controls, controlIds) &&
    completeWeeks(after, controls, controlIds);
  const controlPoints = usableControls ? comparison.changePoints : null;
  if (controlPoints === null)
    reasons.push(
      "Too few similar unchanged questions for a control comparison.",
    );
  if (target.newPage)
    reasons.push("The new page has no pre-publication citation baseline.");
  const changePoints = invalid ? null : trend.changePoints;
  const netPoints =
    changePoints !== null && controlPoints !== null
      ? Number((changePoints - controlPoints).toFixed(10))
      : null;
  return outcomeReading.parse({
    observedAt: asOf,
    status,
    reasons,
    before,
    after,
    matchedQuestions: trend.matchedQuestions,
    changePoints,
    interval,
    controlPoints,
    netPoints,
  });
}
