import { afterAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { defaultNotifications } from "@repo/contracts";
import { authSchema, openDatabase } from "../src";
import { connect } from "../src/connection";
import { notificationService } from "../src/notifications";
import type { ProviderScope } from "../src/provider-targets";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Notification tests require isolated PostgreSQL");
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

test("22B groups two declines once, resolves after recovery and respects the seven-day cooldown", async () => {
  await api.db.insert(authSchema.user).values(actor);
  const result = Bun.spawnSync([
    process.execPath,
    "--no-env-file",
    import.meta.dir + "/report-data.ts",
    id,
    "stage22",
    "delivery",
  ]);
  if (result.exitCode) throw new Error(result.stderr.toString());
  const { workspaceId, projectId } = JSON.parse(
    result.stdout.toString(),
  ) as ProviderScope;
  await db`update checks set comparison_id=quote_id,created_at=
    case when created_at >= '2026-02-06T00:00:00Z' then now()+interval '3 days'
    else created_at + ((now() at time zone 'UTC')::date - date '2026-02-08') * interval '1 day' end
    where project_id=${projectId}`;
  const swapWeeks = () => db`update checks set created_at = created_at +
    case when created_at > now() - interval '7 days' then interval '-7 days' else interval '7 days' end
    where project_id=${projectId} and created_at between now() - interval '14 days' and now() - interval '1 day'`;
  const service = notificationService(api, actor, workspaceId, projectId, {
    email: true,
    slack: false,
  });
  await service.save({
    scope: "project",
    settings: { ...defaultNotifications, email: true, alerts: true },
  });
  const first = await service.refresh();
  expect(first.alerts.map((a) => a.kind).sort()).toEqual([
    "citations",
    "visibility",
  ]);
  expect(first.alerts.every((a) => a.drop === 20 && !a.resolvedAt)).toBe(true);
  expect(first.deliveries).toHaveLength(1);
  expect(first.deliveries[0]).toMatchObject({
    channel: "email",
    status: "pending",
    reportId: null,
  });
  const [delivery] =
    await db`select to_jsonb(alert_ids) as alert_ids from deliveries where project_id=${projectId}`;
  expect(delivery.alert_ids.sort()).toEqual(
    first.alerts.map((a) => a.id).sort(),
  );

  const repeated = await service.refresh();
  expect(repeated.deliveries).toEqual(first.deliveries);
  expect(repeated.alerts.map((a) => a.id).sort()).toEqual(
    first.alerts.map((a) => a.id).sort(),
  );

  await swapWeeks();
  const recovered = await service.refresh();
  expect(recovered.alerts).toHaveLength(2);
  expect(recovered.alerts.every((a) => a.resolvedAt)).toBe(true);
  await swapWeeks();
  const cooled = await service.refresh();
  expect(cooled.deliveries).toHaveLength(1);
  expect(cooled.alerts).toHaveLength(2);

  await db`update alert_events set created_at=now()-interval '8 days', resolved_at=now()-interval '7 days'
    where project_id=${projectId}`;
  const next = await service.refresh();
  expect(next.alerts.filter((a) => !a.resolvedAt)).toHaveLength(2);
  expect(next.deliveries).toHaveLength(2);
  expect(next.deliveries[0]).toMatchObject({
    channel: "email",
    status: "pending",
  });

  await db`update checks set created_at=now()
    where project_id=${projectId} and input#>>'{route,id}'='nano-search'
      and capture->>'citationsComplete'='false' and created_at>now()-interval '1 day'`;
  const operational = await service.refresh();
  const capture = operational.alerts.find((a) => a.kind === "capture");
  expect(capture).toMatchObject({ drop: null, resolvedAt: null });
  expect(operational.deliveries).toHaveLength(3);
  const [collection] =
    await db`select to_jsonb(alert_ids) as alert_ids from deliveries
    where project_id=${projectId} and ${capture!.id}::uuid=any(alert_ids)`;
  expect(collection.alert_ids).toEqual([capture!.id]);
}, 30000);
