import { createHash, randomUUID } from "node:crypto";
import {
  calculateMetrics,
  comparePeriods,
  metricIncludes,
  metricVersion,
  reportRecord,
  visibilityReport,
  type CurrentUser,
  type ReportFilters,
  type ReportQuery,
  type ReportRecord,
  type MetricName,
} from "@repo/contracts";
import { and, between, eq, sql } from "drizzle-orm";
import type { Database } from "./index";
import { matches, type ProviderScope } from "./provider-targets";
import { dailyReports, reportSnapshots } from "./report-schema";
import { reportDays } from "./report-records";
import { projects } from "./workspace-schema";
import { siteProfiles } from "./site-schema";
import { tenant, authorize, required, type Tx } from "./tenant";

type Window = Pick<ReportFilters, "from" | "to" | "timeZone">;
type Page = {
  metric?: MetricName;
  period?: "previous" | "current";
  offset: number;
  limit: number;
};
const dimensions = [
  "channel",
  "track",
  "productId",
  "promptId",
  "topicId",
  "journey",
  "assistant",
  "target",
  "market",
  "language",
  "supplier",
  "login",
  "targetUrl",
] as const;

function select(
  days: Awaited<ReturnType<typeof reportDays>>,
  filters: ReportFilters,
) {
  const keys = dimensions.filter((k) => filters[k] !== undefined);
  const current: ReportRecord[] = [];
  let excludedCohort = 0;
  for (const day of days)
    for (const row of day.records) {
      if (keys.some((k) => row[k] !== filters[k])) continue;
      if (filters.cohort !== "all" && row.kind !== filters.cohort) {
        excludedCohort++;
        continue;
      }
      current.push(day.metrics ? reportRecord.parse(row) : row);
    }
  const all =
    days.length === 1 && filters.cohort === "all" && keys.length === 0;
  const metrics = all ? days[0]!.metrics : null;
  return {
    current,
    excludedCohort,
    metrics: metrics ?? calculateMetrics(current),
  };
}

function summarize(rows: ReportRecord[]) {
  const channels = new Map<ReportRecord["channel"], ReportRecord[]>();
  const rivals = new Set<string>();
  const analysisVersions = new Set<number>();
  const eligibleIds: string[] = [];
  const excluded: Record<string, number> = {};
  for (const row of rows) {
    const group = channels.get(row.channel) ?? [];
    group.push(row);
    channels.set(row.channel, group);
    if (row.answered) eligibleIds.push(row.observationId);
    if (row.excluded)
      excluded[row.excluded] = (excluded[row.excluded] ?? 0) + 1;
    if (row.analysisRevision !== null)
      analysisVersions.add(row.analysisRevision);
    for (const name of row.rivals) rivals.add(name);
  }
  return {
    eligibleIds,
    excluded,
    analysisVersions: [...analysisVersions].sort((a, b) => a - b),
    rivals: [...rivals].sort(),
    freshness: rows.at(-1)?.createdAt ?? null,
    channels: [...channels].map(([channel, group]) => ({
      channel,
      metrics: calculateMetrics(group),
    })),
  };
}

export async function reportWorkspace(
  database: Database,
  actor: CurrentUser,
  projectId: string,
) {
  return tenant(database, actor).directory(async (tx) => {
    const { rows } = await tx.execute<{ workspace: string | null }>(
      sql`select pedicule.report_workspace(${projectId}) as workspace`,
    );
    return required(rows[0]?.workspace);
  });
}

export function reportService(
  database: Database,
  actor: CurrentUser,
  workspaceId: string,
  projectId: string,
) {
  const scope: ProviderScope = { workspaceId, projectId };
  const { scoped } = tenant(database, actor);
  const inProject = matches(scope, reportSnapshots);

  async function access<T>(
    mode: "read" | "write",
    action: (tx: Tx, zone: string) => Promise<T>,
  ) {
    return scoped(workspaceId, projectId, mode, async (tx, role) => {
      authorize(role, mode === "read" ? "reports.read" : "schedules.manage");
      const [project] = await tx
        .select({ zone: siteProfiles.timeZone })
        .from(projects)
        .leftJoin(siteProfiles, matches(scope, siteProfiles))
        .where(
          and(
            eq(projects.workspaceId, workspaceId),
            eq(projects.id, projectId),
          ),
        );
      return action(tx, required(project).zone || "UTC");
    });
  }
  async function saved(tx: Tx, id: string) {
    const [row] = await tx
      .select({ report: reportSnapshots.report })
      .from(reportSnapshots)
      .where(and(inProject, eq(reportSnapshots.id, id)));
    return required(row).report;
  }
  function get(id: string) {
    return access("read", (tx) => saved(tx, id));
  }
  function report(query: ReportQuery) {
    return access("read", async (tx, zone) => {
      const { source, ...request } = query;
      const timeZone = request.timeZone ?? zone;
      const to =
        request.to ??
        new Intl.DateTimeFormat("sv-SE", {
          timeZone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(new Date());
      const from =
        request.from ??
        new Date(Date.parse(to) - 29 * 86400000).toISOString().slice(0, 10);
      const filters: ReportFilters = {
        ...request,
        from,
        to,
        timeZone,
        version: metricVersion,
        cohort: request.cohort ?? "discovery",
      };
      const { previousFrom, previousTo } = filters;
      const days = await reportDays(
        tx,
        scope,
        { from: previousFrom ?? from, to, timeZone },
        source !== "raw",
      );
      const { current, metrics, excludedCohort } = select(
        days.filter((d) => d.day >= from),
        filters,
      );
      const previous = previousTo
        ? select(
            days.filter((d) => d.day <= previousTo),
            filters,
          ).current
        : [];
      const fingerprint = createHash("sha256")
        .update(JSON.stringify([filters, excludedCohort, current, previous]))
        .digest("hex");
      const condition = and(
        inProject,
        eq(reportSnapshots.fingerprint, fingerprint),
      );
      const find = async () =>
        (
          await tx
            .select({ report: reportSnapshots.report })
            .from(reportSnapshots)
            .where(condition)
        )[0]?.report;
      const existing = await find();
      if (existing) return existing;
      const id = randomUUID();
      const result = visibilityReport.parse({
        ...scope,
        snapshotId: id,
        createdAt: new Date().toISOString(),
        filters,
        metrics,
        excludedCohort,
        ...summarize(current),
        trend: previousTo ? comparePeriods(previous, current) : null,
      });
      const [created] = await tx
        .insert(reportSnapshots)
        .values({
          ...scope,
          id,
          fingerprint,
          report: result,
          current,
          previous,
        })
        .onConflictDoNothing()
        .returning({ id: reportSnapshots.id });
      return created ? result : required(await find());
    });
  }
  function evidence(id: string, page: Page) {
    return access("read", async (tx) => {
      const records =
        page.period === "previous"
          ? reportSnapshots.previous
          : reportSnapshots.current;
      const [row] = await tx
        .select({ records })
        .from(reportSnapshots)
        .where(and(inProject, eq(reportSnapshots.id, id)));
      const { offset, limit, metric } = page;
      const rows = required(row).records.filter(
        (r) => !metric || metricIncludes(metric, r),
      );
      return {
        rows: rows.slice(offset, offset + limit),
        total: rows.length,
        offset,
      };
    });
  }
  function rebuild(period: Window) {
    return access("write", async (tx) => {
      const days = await reportDays(tx, scope, period, false);
      await tx
        .delete(dailyReports)
        .where(
          and(
            matches(scope, dailyReports),
            eq(dailyReports.version, metricVersion),
            eq(dailyReports.timeZone, period.timeZone),
            between(dailyReports.day, period.from, period.to),
          ),
        );
      for (let i = 0; i < days.length; i += 50) {
        await tx.insert(dailyReports).values(
          days.slice(i, i + 50).map(({ day, stamp, records }) => ({
            ...scope,
            day,
            stamp,
            records,
            metrics: calculateMetrics(records),
            version: metricVersion,
            timeZone: period.timeZone,
          })),
        );
      }
      return {
        days: days.length,
        observations: days.reduce((n, d) => n + d.records.length, 0),
      };
    });
  }
  return { report, get, evidence, rebuild };
}
