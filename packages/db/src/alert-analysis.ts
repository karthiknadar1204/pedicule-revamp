import {
  comparePeriods,
  comparisonSettings,
  type ReportRecord,
} from "@repo/contracts";
import { and, eq, ne, sql } from "drizzle-orm";
import { readGoogleLinks } from "./google-service";
import { matches, type ProviderScope } from "./provider-targets";
import { reportDays } from "./report-records";
import { scheduleOccurrences, schedules } from "./schedule-schema";
import { scheduleAccess } from "./schedules";
import type { Tx } from "./tenant";
import { currentResearchHealth } from "./research-health";

type Assessment = {
  key: string;
  kind: string;
  title: string;
  detail: string;
  drop: number | null;
  active: boolean;
};
type Weeks = [ReportRecord[], ReportRecord[], ReportRecord[]];
type Window = { through: Date; timeZone: string; threshold: number };

const minimumAnswers = 30;
const minimumRepeats = 3;
const minimumCoverage = 0.8;

function count(value: number, noun: string) {
  return `${value} ${noun}${value === 1 ? "" : "s"}`;
}

function warning(
  kind: string,
  source: string,
  title: string,
  detail: string,
): Assessment {
  return {
    key: kind + ":" + source,
    kind,
    title,
    detail,
    drop: null,
    active: true,
  };
}

function stableWeeks(weeks: Weeks, citations: boolean) {
  const cells = new Map<string, Weeks>();
  for (const [week, records] of weeks.entries()) {
    for (const row of records) {
      if (!row.answered || (citations && !row.citations)) continue;
      const id = JSON.stringify([row.promptId, comparisonSettings(row)]);
      const cell = cells.get(id) ?? [[], [], []];
      cell[week]!.push(
        citations ? { ...row, mentions: Number(row.owned) } : row,
      );
      cells.set(id, cell);
    }
  }
  const stable = [...cells.values()].filter((cell) =>
    cell.every((rows) => rows.length >= minimumRepeats),
  );
  const settingsPerPrompt = new Map<string, number>();
  for (const cell of stable) {
    const { promptId } = cell[0][0]!;
    settingsPerPrompt.set(promptId, (settingsPerPrompt.get(promptId) ?? 0) + 1);
  }
  const matched: Weeks = [[], [], []];
  const inverseCount = [0, 0, 0];
  for (const cell of stable) {
    const settings = settingsPerPrompt.get(cell[0][0]!.promptId)!;
    const weight = 1 / (settingsPerPrompt.size * settings);
    for (const [week, rows] of cell.entries()) {
      matched[week]!.push(...rows);
      inverseCount[week]! += weight ** 2 / rows.length;
    }
  }
  return { matched, inverseCount };
}

function decline(
  assistant: string,
  weeks: Weeks,
  kind: "visibility" | "citations",
  threshold: number,
): Assessment | null {
  const { matched, inverseCount } = stableWeeks(weeks, kind === "citations");
  const [history, previous, current] = matched;
  if (
    Math.min(history.length, previous.length, current.length) < minimumAnswers
  )
    return null;
  const replay = comparePeriods(history, previous);
  const trend = comparePeriods(previous, current);
  if (
    replay.changePoints === null ||
    trend.changePoints === null ||
    !trend.interval ||
    trend.previous === null ||
    trend.current === null
  )
    return null;
  const { previousCount: a, currentCount: b, changePoints } = trend;
  const prior = 1 / inverseCount[1]!;
  const recent = 1 / inverseCount[2]!;
  const pooled =
    (trend.previous * prior + trend.current * recent) / (prior + recent);
  const noise = Math.max(
    200 * Math.sqrt(pooled * (1 - pooled) * (1 / prior + 1 / recent)),
    trend.interval[1] - changePoints,
    Math.abs(replay.changePoints),
  );
  const drop = Math.max(0, -changePoints);
  const rate = (value: number) => (value * 100).toFixed(1) + "%";
  return {
    key: kind + ":" + assistant,
    kind,
    title:
      assistant +
      (kind === "citations" ? " owned citation rate" : " visibility") +
      (drop
        ? " fell by " + drop.toFixed(1) + " points"
        : " held steady or improved"),
    detail: `Over the last two seven-day periods, ${rate(trend.previous)} → ${rate(trend.current)} across ${trend.matchedQuestions} matched questions (${a} and ${b} answers). Expected variation was ±${noise.toFixed(1)} points. The minimum drop was ${threshold} points. The preceding change was ${replay.changePoints.toFixed(1)} points.`,
    drop,
    active: drop > threshold && drop > Number(noise.toFixed(10)),
  };
}

function assistantAlerts(
  assistant: string,
  weeks: Weeks,
  live: ReportRecord[],
  threshold: number,
) {
  const alerts: Assessment[] = [];
  const recent = [...weeks[2], ...live];
  const lost = recent.filter(
    (r) => r.answered && r.search && !r.citations,
  ).length;
  if (lost)
    alerts.push(
      warning(
        "capture",
        assistant,
        assistant + " citation capture is incomplete",
        `Citation rates exclude ${count(lost, "answer")} without confirmed search or complete citations.`,
      ),
    );
  const failed = recent.filter((r) =>
    [
      "failed",
      "missing_answer",
      "analysis_failed",
      "unknown_submission",
    ].includes(r.excluded ?? ""),
  ).length;
  if (failed)
    alerts.push(
      warning(
        "failure",
        assistant,
        assistant + " collection failure",
        `${count(failed, "check")} failed or could not be confirmed. Review run history.`,
      ),
    );

  const discovery = weeks.map((rows) =>
    rows.filter((r) => r.kind === "discovery"),
  ) as Weeks;
  if (!discovery[1].length && !discovery[2].length) return alerts;
  const answers = discovery[2].filter((r) => r.answered).length;
  const reliable = discovery.every(
    (rows) =>
      rows.filter((r) => r.observed).length >= minimumCoverage * rows.length,
  );
  const visibility =
    reliable && decline(assistant, discovery, "visibility", threshold);
  if (visibility) alerts.push(visibility);
  else if (
    answers < minimumAnswers ||
    !reliable ||
    discovery.every((rows) => rows.length)
  )
    alerts.push(
      warning(
        "coverage",
        assistant,
        assistant + " has limited comparison data",
        `${count(answers, "discovery answer")} in the last seven complete days. Decline alerts require three weeks with at least ${minimumCoverage * 100}% collection, ${minimumAnswers} comparable answers across five questions and ${minimumRepeats} repeats per setting each week.`,
      ),
    );
  const citationCoverage = discovery.every((rows) => {
    const searched = rows.filter((r) => r.search && r.answered);
    return (
      searched.length > 0 &&
      searched.filter((r) => r.citations).length >=
        minimumCoverage * searched.length
    );
  });
  if (reliable && citationCoverage) {
    const citations = decline(assistant, discovery, "citations", threshold);
    if (citations) alerts.push(citations);
  }
  return alerts;
}

async function collectionAlerts(
  tx: Tx,
  scope: ProviderScope,
  from: string,
  to: string,
  timeZone: string,
) {
  const alerts: Assessment[] = [];
  const health = await currentResearchHealth(tx, scope);
  if (
    health.rule &&
    health.reason &&
    health.pausedAt &&
    health.announced?.[health.rule] === health.pausedAt
  )
    alerts.push(
      warning(
        "research",
        health.rule,
        "Content automation paused",
        health.reason,
      ),
    );
  const links = await readGoogleLinks(tx, scope.workspaceId, scope.projectId);
  for (const { error, property } of links) {
    if (!error) continue;
    const name =
      property.service === "search" ? "Search Console" : "Google Analytics";
    const access = error === "reconnect" || error === "forbidden";
    alerts.push(
      warning(
        access ? "grant" : "failure",
        property.service,
        name + (access ? " access lost" : " sync failed"),
        access
          ? "Reconnect the Google account with read access to this property."
          : "Check the latest import and retry the sync.",
      ),
    );
  }
  const rows = await tx
    .select({ status: schedules.status, reason: schedules.reason })
    .from(schedules)
    .where(and(matches(scope, schedules), ne(schedules.status, "canceled")));
  const paused = rows.flatMap((r) =>
    r.status === "paused" && r.reason ? [r.reason] : [],
  );
  const quota = paused.filter((r) =>
    ["OPENAI_QUOTA_EXHAUSTED", "OPENAI_SPEND_LIMIT"].includes(r),
  );
  if (quota.length)
    alerts.push(
      warning(
        "budget",
        "schedules",
        "Provider quota reached",
        `${count(quota.length, "schedule")} paused. Check the provider account quota before resuming.`,
      ),
    );
  const active = rows.some((r) => r.status === "active");
  const site = active ? await scheduleAccess(tx, scope) : null;
  const grant = paused.filter((r) =>
    /^(ACCESS_REVOKED|MONITORING_REQUIRED|AUTHORIZATION_CHANGED|CONNECTION_UNAVAILABLE)$|_(401|403)$/.test(
      r,
    ),
  );
  if (grant.length || (active && (!site?.permission || !site.verified)))
    alerts.push(
      warning(
        "grant",
        "schedules",
        "Monitoring access lost",
        "Check domain verification, monitoring permission and provider access before resuming.",
      ),
    );
  const missed = await tx
    .select({ id: scheduleOccurrences.id })
    .from(scheduleOccurrences)
    .where(
      and(
        matches(scope, scheduleOccurrences),
        eq(scheduleOccurrences.status, "missed"),
        sql`${scheduleOccurrences.dueAt} >= (${from}::date::timestamp at time zone ${timeZone}) and ${scheduleOccurrences.dueAt} < ((${to}::date+1)::timestamp at time zone ${timeZone})`,
      ),
    )
    .limit(1);
  if (missed.length || paused.length > quota.length + grant.length)
    alerts.push(
      warning(
        "failure",
        "schedules",
        "Scheduled checks interrupted",
        "Check missed runs and schedules paused by provider or configuration changes.",
      ),
    );
  return alerts;
}

export async function analyzeAlerts(
  tx: Tx,
  scope: ProviderScope,
  { through, timeZone, threshold }: Window,
): Promise<Assessment[]> {
  const today = Date.parse(
    new Intl.DateTimeFormat("sv-SE", { timeZone }).format(through),
  );
  const ago = (days: number) =>
    new Date(today - days * 86400000).toISOString().slice(0, 10);
  const from = ago(7),
    previous = ago(14),
    to = ago(0);
  const days = await reportDays(
    tx,
    scope,
    { from: ago(21), to, timeZone },
    true,
  );
  const byAssistant = new Map<string, { weeks: Weeks; live: ReportRecord[] }>();
  for (const { day, records } of days) {
    const week = day >= from ? 2 : day >= previous ? 1 : 0;
    for (const row of records) {
      if (row.track !== "monitoring") continue;
      const sample = byAssistant.get(row.assistant) ?? {
        weeks: [[], [], []],
        live: [],
      };
      if (day !== to) sample.weeks[week].push(row);
      else if (Date.parse(row.createdAt) <= through.getTime())
        sample.live.push(row);
      byAssistant.set(row.assistant, sample);
    }
  }
  const alerts = await collectionAlerts(tx, scope, from, to, timeZone);
  for (const [assistant, { weeks, live }] of byAssistant)
    alerts.push(...assistantAlerts(assistant, weeks, live, threshold));
  return alerts;
}
