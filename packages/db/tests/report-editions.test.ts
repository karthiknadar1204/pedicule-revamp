import { afterAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  defaultNotifications,
  notificationDashboard,
  type ReportEdition,
} from "@repo/contracts";
import { authSchema, openDatabase, reportService } from "../src";
import { connect } from "../src/connection";
import { notificationService } from "../src/notifications";
import type { ProviderScope } from "../src/provider-targets";
import { reportDays } from "../src/report-records";
import { tenant } from "../src/tenant";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Report tests require isolated PostgreSQL");
const api = openDatabase(config);
const db = connect(DATABASE_URL_UNPOOLED, 1);
const id = randomUUID();
const actor = {
  id,
  name: "Report owner",
  email: id + "@example.org",
  createdAt: new Date(),
  emailVerified: true,
};

afterAll(async () => {
  await db`delete from "user" where id=${id}`;
  await Promise.all([api.close(), db.close()]);
});

function checkCsv(report: ReportEdition, csv: string) {
  const [header, ...rows] = csv.trimEnd().split("\r\n");
  expect(header).toContain('"Report ID","Group ID","Revision"');
  expect(rows).toHaveLength(report.total);
  for (const [index, target] of report.targets.entries()) {
    const values = [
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
      target.checkId,
      index === 0 ? `'=SUM(""amount"",1)` : target.question,
      target.assistant,
      target.model,
      target.search,
      target.outcome,
      target.mentioned,
      target.cited,
    ];
    expect(rows[index]).toBe(
      values.map((value) => '"' + (value ?? "") + '"').join(","),
    );
  }
}

test("22A · A group finalizes once, preserves its partial CSV after correction and waits for outstanding checks until the deadline", async () => {
  await api.db.insert(authSchema.user).values(actor);
  const result = Bun.spawnSync([
    process.execPath,
    "--no-env-file",
    import.meta.dir + "/report-data.ts",
    id,
    "single-miss",
    "2026-01-05",
  ]);
  if (result.exitCode) throw new Error(result.stderr.toString());
  const { workspaceId, projectId } = JSON.parse(
    result.stdout.toString(),
  ) as ProviderScope;
  const reports = reportService(api, actor, workspaceId, projectId);
  const day = { from: "2026-01-05", to: "2026-01-05", timeZone: "UTC" };
  await db.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtextextended(${workspaceId},0))`;
    const rebuilt = await Promise.all([
      reports.rebuild(day),
      reports.rebuild(day),
    ]);
    expect(rebuilt[0]).toEqual(rebuilt[1]);
    expect(rebuilt[0]!.observations).toBeGreaterThan(0);
  });
  const service = notificationService(api, actor, workspaceId, projectId, {
    email: true,
    slack: false,
  });
  await service.save({
    scope: "project",
    settings: { ...defaultNotifications, email: true, frequency: "immediate" },
  });
  await db`update checks set comparison_id=quote_id, created_at=now(),finished_at=now(),
    input=case when ordinal=0 then jsonb_set(input,'{question}',to_jsonb('=SUM("amount",1)'::text))
               when ordinal=3 then jsonb_set(input,'{purpose}','"onboarding"') else input end,
    outcome=case when ordinal=2 then 'skipped' else 'answered' end
    where project_id=${projectId}`;
  const first = notificationDashboard.parse(await service.refresh());
  expect(first.reports).toHaveLength(1);
  const original = first.reports[0]!;
  expect(original).toMatchObject({
    revision: 1,
    total: 3,
    answered: 2,
    mentioned: 0,
    cited: 0,
    partial: true,
  });
  expect(original.targets.map((row) => row.outcome)).toEqual([
    "answered",
    "answered",
    "skipped",
  ]);
  expect(original.targets[0]!.question).toBe('=SUM("amount",1)');
  expect(original.targets[2]).toMatchObject({ mentioned: null, cited: null });
  const csv = await service.csv(original.id);
  checkCsv(original, csv);
  expect(first.deliveries).toHaveLength(1);
  expect(first.deliveries[0]).toMatchObject({
    channel: "email",
    reportId: original.id,
    status: "pending",
  });
  const repeated = await service.refresh();
  expect(repeated.reports).toEqual(first.reports);
  expect(repeated.deliveries).toEqual(first.deliveries);

  await db`update checks set outcome='answered' where project_id=${projectId} and ordinal=2`;
  const corrected = notificationDashboard.parse(await service.refresh());
  expect(corrected.reports).toHaveLength(2);
  const latest = corrected.reports[0]!;
  expect(latest.id).not.toBe(original.id);
  expect(latest).toMatchObject({
    groupId: original.groupId,
    revision: 2,
    total: 3,
    answered: 3,
    mentioned: 1,
    cited: 1,
    partial: false,
  });
  expect(latest.targets[2]).toMatchObject({
    outcome: "answered",
    mentioned: true,
    cited: true,
  });
  checkCsv(latest, await service.csv(latest.id));
  expect(corrected.reports[1]).toEqual(original);
  expect(await service.csv(original.id)).toBe(csv);
  expect(corrected.deliveries).toHaveLength(2);
  expect(corrected.deliveries[0]).toMatchObject({
    reportId: latest.id,
    channel: "email",
  });
  expect((await service.refresh()).deliveries).toEqual(corrected.deliveries);

  const [waiting] =
    await db`update checks set comparison_id=id,created_at=now(),finished_at=null,
    input=jsonb_set(input,'{purpose}','"measurement"'),status='queued',outcome='pending'
    where project_id=${projectId} and ordinal=3 returning id`;
  const changed = await tenant(api, actor).scoped(
    workspaceId,
    projectId,
    "read",
    (tx) =>
      reportDays(
        tx,
        { workspaceId, projectId },
        { groupIds: [waiting.id], timeZone: "UTC" },
        false,
      ),
  );
  expect(changed.flatMap((d) => d.records.map((r) => r.checkId))).toEqual([
    waiting.id,
  ]);
  expect((await service.refresh()).reports).toEqual(corrected.reports);
  await db`update checks set created_at=now()-interval '61 minutes' where id=${waiting.id}`;
  const overdue = await service.refresh();
  expect(overdue.reports).toHaveLength(3);
  const late = overdue.reports.find((row) => row.groupId === waiting.id);
  expect(late).toMatchObject({
    revision: 1,
    total: 1,
    answered: 0,
    partial: true,
  });
  expect(late!.targets[0]).toMatchObject({
    outcome: "pending",
    mentioned: null,
    cited: null,
  });
  expect((await service.refresh()).reports).toEqual(overdue.reports);
}, 30000);
