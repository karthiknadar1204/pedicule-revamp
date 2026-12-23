import type { ReportEdition } from "@repo/contracts";
import { and, asc, inArray, sql } from "drizzle-orm";
import { checks } from "./check-schema";
import { reportEditions } from "./notification-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { reportDays } from "./report-records";
import type { Tx } from "./tenant";

export type Edition = typeof reportEditions.$inferSelect;
export function snapshot(row: Edition): ReportEdition {
  return {
    ...row.data,
    id: row.id,
    groupId: row.groupId,
    revision: row.revision,
    startedAt: row.startedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}
const day = (date: Date) => date.toISOString().slice(0, 10);

export async function finalizeReports(tx: Tx, scope: ProviderScope, now: Date) {
  const { workspaceId, projectId } = scope;
  const { rows: pending } = await tx.execute<{
    groupId: string;
    start: string;
    end: string;
    stamp: string;
    revision: number;
  }>(sql`
 with batches as (
 select c.comparison_id, min(c.created_at) as start,max(c.created_at) as finish,
 md5(string_agg(jsonb_build_array(c.id,c.status,c.outcome,c.capture,v.id,v.status)::text,',' order by c.ordinal)) as stamp
 from checks c left join lateral (select id from answers where (workspace_id,project_id,check_id)=(c.workspace_id,c.project_id,c.id) limit 1) a on true
 left join lateral (select id,status from analysis_versions
 where (workspace_id,project_id,answer_id)=(c.workspace_id,c.project_id,a.id) order by (status='ready') desc,revision desc limit 1) v on true
 where c.workspace_id=${workspaceId} and c.project_id=${projectId} and c.input->>'purpose'='measurement'
 group by c.comparison_id)
 select b.comparison_id as "groupId",b.start,b.finish as "end",b.stamp,coalesce(r.revision,0)+1 as revision
 from batches b left join lateral (select revision,stamp from report_editions
 where workspace_id=${workspaceId} and project_id=${projectId} and group_id=b.comparison_id order by revision desc limit 1) r on true
 where b.stamp is distinct from r.stamp order by b.start desc limit 200`);
  const changed = pending.map((row) => ({
    ...row,
    start: new Date(row.start),
    end: new Date(row.end),
  }));
  if (!changed.length) return null;
  const from = day(
    new Date(Math.min(...changed.map((c) => c.start.getTime()))),
  );
  const to = day(new Date(Math.max(...changed.map((c) => c.end.getTime()))));
  const records = new Map(
    (await reportDays(tx, scope, { from, to, timeZone: "UTC" }, true)).flatMap(
      (d) => d.records.map((r) => [r.checkId, r] as const),
    ),
  );
  const rows = await tx
    .select({
      checkId: checks.id,
      group: checks.comparisonId,
      outcome: checks.outcome,
      status: checks.status,
      input: checks.input,
    })
    .from(checks)
    .where(
      and(
        matches(scope, checks),
        inArray(
          checks.comparisonId,
          changed.map((r) => r.groupId),
        ),
        sql`${checks.input}->>'purpose'='measurement'`,
      ),
    )
    .orderBy(asc(checks.ordinal));
  const batches = new Map<string, typeof rows>();
  for (const row of rows) {
    const group = batches.get(row.group) ?? [];
    group.push(row);
    batches.set(row.group, group);
  }
  const entries: (typeof reportEditions.$inferInsert)[] = [];
  let wake = Infinity;
  for (const { groupId, start, revision, stamp } of changed) {
    const group = batches.get(groupId);
    if (!group) continue;
    const deadline = start.getTime() + 3600000;
    let waiting = false;
    const targets = group.map(({ checkId, input, status, outcome }) => {
      const row = records.get(checkId);
      const disposition =
        row?.excluded ??
        (outcome === "answered" && !row ? "missing_answer" : outcome);
      if (
        !["completed", "failed", "canceled", "unresolved"].includes(status) ||
        ["pending", "analysis_pending", "missing_answer"].includes(disposition)
      )
        waiting = true;
      return {
        checkId,
        question: input.question,
        assistant: input.route.assistant,
        model: row?.model ?? input.route.model,
        search: input.route.search,
        outcome: disposition,
        mentioned: row?.answered ? row.mentions > 0 : null,
        cited: row?.citations ? row.owned : null,
      };
    });
    if (waiting && now.getTime() < deadline) {
      wake = Math.min(wake, deadline);
      continue;
    }
    const answered = targets.filter((t) => t.mentioned !== null).length;
    entries.push({
      ...scope,
      groupId,
      revision,
      stamp,
      startedAt: start,
      createdAt: now,
      data: {
        total: targets.length,
        answered,
        partial: answered < targets.length,
        mentioned: targets.filter((t) => t.mentioned).length,
        cited: targets.filter((t) => t.cited).length,
        targets,
      },
    });
  }
  if (entries.length)
    await tx.insert(reportEditions).values(entries).onConflictDoNothing();
  if (changed.length === 200 && entries.length) return now;
  return Number.isFinite(wake) ? new Date(wake) : null;
}
function safeCell(value: string | number | boolean | null) {
  const text = String(value ?? "");
  const safe = /^[\s\uFEFF]*[=+@\-＝＋＠－]|^[\t\r\n]/u.test(text)
    ? "'" + text
    : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}
export function editionCsv(report: ReportEdition) {
  const header = [
    "Report ID",
    "Group ID",
    "Revision",
    "Started at",
    "Created at",
    "Partial",
    "Total",
    "Answered",
    "Mentions",
    "Owned citations",
    "Check ID",
    "Question",
    "Assistant",
    "Model",
    "Search",
    "Outcome",
    "Mentioned",
    "Owned citation",
  ];
  return (
    [
      header,
      ...report.targets.map((t) => [
        report.id,
        report.groupId,
        report.revision,
        report.startedAt,
        report.createdAt,
        report.partial,
        report.total,
        report.answered,
        report.mentioned,
        report.cited,
        t.checkId,
        t.question,
        t.assistant,
        t.model,
        t.search,
        t.outcome,
        t.mentioned,
        t.cited,
      ]),
    ]
      .map((row) => row.map(safeCell).join(","))
      .join("\r\n") + "\r\n"
  );
}
