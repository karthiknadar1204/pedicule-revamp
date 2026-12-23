import { createHash, randomUUID } from "node:crypto";
import {
  calculateMetrics,
  comparePeriods,
  metricIncludes,
  metricVersion,
  reportRecord,
  visibilityReport,
  type CurrentUser,
  type DashboardRecordsQuery,
  type DashboardViewInput,
  type ReportGroupsQuery,
  type UnmeasuredPromptsQuery,
  dashboardStatus,
  dashboardViews,
  type ReportFilters,
  type ReportQuery,
  type ReportRecord,
  type MetricName,
} from "@repo/contracts";
import { and, between, eq, sql } from "drizzle-orm";
import type { Database } from "./index";
import { checks } from "./check-schema";
import { groupsPage, recordsPage, unmeasuredPage } from "./dashboard";
import { libraryService } from "./library";
import { buyers, prompts, savedViews, topics } from "./library-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { dailyReports, reportSnapshots } from "./report-schema";
import { reportDays } from "./report-records";
import { projects } from "./workspace-schema";
import { products, siteProfiles } from "./site-schema";
import { tenant, authorize, required, WorkspaceError, type Tx } from "./tenant";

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
  "buyerId",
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

function summarize(rows: ReportRecord[], previous: ReportRecord[] | null) {
  const channels = new Map<ReportRecord["channel"], ReportRecord[]>();
  const rivals = new Set<string>();
  const analysisVersions = new Set<number>();
  let freshness: string | null = null;
  const eligibleIds: string[] = [];
  const excluded: Record<string, number> = {};
  for (const row of rows) {
    const group = channels.get(row.channel) ?? [];
    group.push(row);
    channels.set(row.channel, group);
    if (row.observed) freshness = row.createdAt;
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
    freshness,
    channels: [...channels].map(([channel, group]) => ({
      channel,
      metrics: calculateMetrics(group),
      trend: previous
        ? comparePeriods(
            previous.filter((row) => row.channel === channel),
            group,
          )
        : null,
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

export async function reportSnapshot(
  tx: Tx,
  scope: ProviderScope,
  zone: string,
  query: ReportQuery,
) {
  const inProject = matches(scope, reportSnapshots);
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
  const { previousTo } = filters;
  const days = await reportDays(tx, scope, filters, source !== "raw");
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
    ...summarize(current, previousTo ? previous : null),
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
}

export function reportService(
  database: Database,
  actor: CurrentUser,
  workspaceId: string,
  projectId: string,
) {
  const library = libraryService(database, actor, workspaceId, projectId);
  const scope: ProviderScope = { workspaceId, projectId };
  const { scoped } = tenant(database, actor);
  const inProject = matches(scope, reportSnapshots);

  async function access<T>(
    capability: "reports.read" | "reports.rebuild" | "prompts.manage",
    action: (
      tx: Tx,
      profile: { timeZone: string; reviewed: boolean; company: string | null },
    ) => Promise<T>,
  ) {
    return scoped(
      workspaceId,
      projectId,
      capability === "prompts.manage" ? "write" : "read",
      async (tx, role) => {
        authorize(role, capability);
        const [project] = await tx
          .select({
            zone: siteProfiles.timeZone,
            reviewed: siteProfiles.reviewed,
            company: siteProfiles.company,
          })
          .from(projects)
          .leftJoin(siteProfiles, matches(scope, siteProfiles))
          .where(
            and(
              eq(projects.workspaceId, workspaceId),
              eq(projects.id, projectId),
            ),
          );
        const { zone, reviewed, company } = required(project);
        return action(tx, {
          timeZone: zone || "UTC",
          reviewed: reviewed ?? false,
          company: company || null,
        });
      },
    );
  }
  async function saved(tx: Tx, id: string) {
    const [row] = await tx
      .select({ report: reportSnapshots.report })
      .from(reportSnapshots)
      .where(and(inProject, eq(reportSnapshots.id, id)));
    return required(row).report;
  }
  function get(id: string) {
    return access("reports.read", (tx) => saved(tx, id));
  }
  function report(query: ReportQuery) {
    return access("reports.read", (tx, { timeZone }) =>
      reportSnapshot(tx, scope, timeZone, query),
    );
  }
  function evidence(id: string, page: Page) {
    return access("reports.read", async (tx) => {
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
    return access("reports.rebuild", async (tx) => {
      const cache = [
        workspaceId,
        projectId,
        metricVersion,
        period.timeZone,
      ].join(":");
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${cache},1))`,
      );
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
  function status() {
    return access("reports.read", async (tx, profile) => {
      const choices = (field: ReturnType<typeof sql>) =>
        sql<
          string[]
        >`coalesce(jsonb_agg(distinct ${field} order by ${field}) filter (where ${field} is not null),'[]'::jsonb)`;
      const [row] = await tx
        .select({
          latest: sql<Date | null>`max(${checks.createdAt})`.mapWith(
            checks.createdAt,
          ),
          running: sql<number>`count(*) filter (where ${checks.status} in ('queued','submitting','waiting','analyzing'))::int`,
          markets: choices(sql`${checks.input}->>'market'`),
          languages: choices(sql`${checks.input}->>'language'`),
          assistants: choices(sql`${checks.input}->'route'->>'assistant'`),
        })
        .from(checks)
        .where(
          and(
            matches(scope, checks),
            sql`${checks.input}->>'purpose'='measurement'`,
          ),
        );
      return dashboardStatus.parse({
        ...profile,
        ...row,
        latest: row?.latest?.toISOString() ?? null,
      });
    });
  }
  function groups(id: string, query: ReportGroupsQuery) {
    return access("reports.read", async (tx, profile) => {
      const [snapshot] = await tx
        .select()
        .from(reportSnapshots)
        .where(and(inProject, eq(reportSnapshots.id, id)));
      const { current, previous, report } = required(snapshot);
      const page = await groupsPage(
        tx,
        scope,
        id,
        current,
        previous,
        report.filters,
        query,
      );
      if (profile.reviewed && query.by === "promptId" && page.rows.length) {
        const questions = await library.reportQuestions(
          tx,
          page.rows.map((r) => r.value),
        );
        const lookup = new Map(questions.map((q) => [q.id, q]));
        for (const row of page.rows) row.question = lookup.get(row.value);
      }
      return page;
    });
  }
  function records(id: string, query: DashboardRecordsQuery) {
    return access("reports.read", async (tx) => {
      const records =
        query.period === "previous"
          ? reportSnapshots.previous
          : reportSnapshots.current;
      const [snapshot] = await tx
        .select({ records })
        .from(reportSnapshots)
        .where(and(inProject, eq(reportSnapshots.id, id)));
      return recordsPage(id, required(snapshot).records, query);
    });
  }
  function unmeasured(id: string, query: UnmeasuredPromptsQuery) {
    return access("reports.read", async (tx, profile) => {
      const [snapshot] = await tx
        .select({
          current: reportSnapshots.current,
          report: reportSnapshots.report,
        })
        .from(reportSnapshots)
        .where(and(inProject, eq(reportSnapshots.id, id)));
      const { current, report } = required(snapshot);
      return unmeasuredPage(
        id,
        profile.reviewed ? await library.reportQuestions(tx, undefined) : [],
        current,
        report.filters,
        query,
      );
    });
  }
  const reportViews = and(
    matches(scope, savedViews),
    sql`${savedViews.data}->'report' is not null`,
  );
  function views() {
    return access("reports.read", async (tx) => {
      const rows = await tx
        .select({
          id: savedViews.id,
          name: savedViews.name,
          report: sql<
            Omit<DashboardViewInput, "name">
          >`${savedViews.data}->'report'`,
        })
        .from(savedViews)
        .where(reportViews)
        .orderBy(savedViews.name);
      return dashboardViews.parse(
        rows.map(({ id, name, report }) => ({ id, name, ...report })),
      );
    });
  }
  function saveView({ name, ...report }: DashboardViewInput) {
    return access("prompts.manage", async (tx, { reviewed }) => {
      if (!reviewed) throw new WorkspaceError(409, "PROFILE_REQUIRED");
      const { filters } = report;
      for (const [table, id] of [
        [buyers, filters.buyerId],
        [topics, filters.topicId],
        [products, filters.productId],
        [prompts, filters.promptId],
      ] as const) {
        if (!id) continue;
        const [row] = await tx
          .select({ id: table.id })
          .from(table)
          .where(and(matches(scope, table), eq(table.id, id)));
        required(row);
      }
      const [view] = await tx
        .insert(savedViews)
        .values({ ...scope, name, data: { report } })
        .onConflictDoNothing()
        .returning({ id: savedViews.id });
      if (!view) throw new WorkspaceError(409, "DUPLICATE_NAME");
      return { id: view.id, name, ...report };
    });
  }
  function deleteView(id: string) {
    return access("prompts.manage", async (tx) => {
      const [view] = await tx
        .delete(savedViews)
        .where(and(reportViews, eq(savedViews.id, id)))
        .returning({ id: savedViews.id });
      required(view);
    });
  }
  return {
    report,
    get,
    evidence,
    rebuild,
    status,
    groups,
    records,
    unmeasured,
    views,
    saveView,
    deleteView,
  };
}
