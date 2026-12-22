import { expect, test } from "bun:test";
import {
  readDatabaseConfig,
  readWorkerDatabaseConfig,
  readMigrationConfig,
} from "@repo/config";
import { sql } from "drizzle-orm";
import {
  authSchema,
  openDatabase,
  taskRunner,
  taskService,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";

test("one request survives competing submissions, expired claims and late deliveries", async () => {
  const config = readDatabaseConfig(process.env);
  const workerConfig = readWorkerDatabaseConfig(process.env);
  const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
  for (const url of [
    config.DATABASE_URL,
    workerConfig.DATABASE_URL,
    DATABASE_URL_UNPOOLED,
  ]) {
    if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
      throw new Error("Task fixtures require local PostgreSQL");
  }
  const owner = connect(DATABASE_URL_UNPOOLED, 1);
  const api = openDatabase(config);
  const worker = openDatabase(workerConfig);
  const runner = taskRunner(worker);
  const id = crypto.randomUUID();
  const actor = {
    id,
    name: "Tester",
    email: id + "@example.org",
    emailVerified: true,
    createdAt: new Date(),
  };
  const agency = workspaceService(api, actor);
  const summaries = taskService(api, actor);
  const makeDue = async (taskId: string) => {
    await owner`update tasks set next_attempt_at=now() where id=${taskId}`;
    await owner`update outbox set next_attempt_at=now() where task_id=${taskId}`;
  };
  try {
    await api.db.insert(authSchema.user).values(actor);
    const { id: w } = await agency.createWorkspace("Studio");
    const { id: p } = await agency.createProject(w, "One");
    const other = await agency.createProject(w, "Two");
    await owner`update audit_events set created_at=now()-interval '31 days' where project_id=${p}`;
    await agency.updateProject(w, p, { name: "Updated" });
    const input = { requestKey: crypto.randomUUID(), period: "30d" as const };
    const [a, b] = await Promise.all([
      summaries.submit(w, p, input),
      summaries.submit(w, p, input),
    ]);
    expect(a).toEqual(b);
    await expect(summaries.submit(w, other.id, input)).rejects.toMatchObject({
      status: 409,
    });
    expect(
      await owner`select task_id from outbox where task_id=${a.id}`,
    ).toHaveLength(1);
    expect((await api.db.execute(sql`select id from tasks`)).rows).toHaveLength(
      0,
    );
    await expect(taskRunner(api).claim(a.id, "analysis")).rejects.toMatchObject(
      {
        cause: { code: "42501" },
      },
    );
    await expect(
      Promise.resolve(worker.db.execute(sql`select result from tasks`)),
    ).rejects.toMatchObject({ cause: { code: "42501" } });
    expect(await runner.leaseDeliveries()).toEqual([
      { taskId: a.id, version: 1, queue: "analysis" },
    ]);
    expect(await runner.leaseDeliveries()).toEqual([]);
    await owner`update outbox set lease_until=now() where task_id=${a.id}`;
    expect(await runner.leaseDeliveries()).toEqual([
      { taskId: a.id, version: 2, queue: "analysis" },
    ]);
    await runner.trackDelivery(a.id, 1, true);
    expect(
      await owner`select task_id from outbox where task_id=${a.id} and sent_at is null`,
    ).toHaveLength(1);
    await runner.trackDelivery(a.id, 2, true);
    expect(await runner.claim(a.id, "website")).toBeNull();
    const claims = await Promise.all([
      runner.claim(a.id, "analysis"),
      runner.claim(a.id, "analysis"),
    ]);
    expect(claims).toContain(1);
    expect(claims).toContain(null);
    await owner`update tasks set lease_until=now() where id=${a.id}`;
    expect(await runner.completeSummary(a.id, 1)).toBe(false);
    expect(await runner.leaseDeliveries()).toEqual([]);
    expect(await summaries.get(a.id)).toMatchObject({
      status: "queued",
      lastError: "lease_expired",
    });
    expect(await runner.claim(a.id, "analysis")).toBeNull();
    await makeDue(a.id);
    expect(await runner.claim(a.id, "analysis")).toBe(2);
    expect(await runner.completeSummary(a.id, 1)).toBe(false);
    await runner.failAttempt(a.id, 1);
    await agency.updateProject(w, p, { name: "After request" });
    expect(await runner.completeSummary(a.id, 2)).toBe(true);
    expect(await runner.completeSummary(a.id, 2)).toBe(false);
    expect(await summaries.latest(w, p)).toMatchObject({
      id: a.id,
      attempts: 2,
      result: { events: 1, renames: 1, scheduleChanges: 0 },
    });
    expect((await summaries.cancel(a.id)).status).toBe("completed");
    const cancelled = await summaries.submit(w, p, {
      requestKey: crypto.randomUUID(),
      period: "all",
    });
    expect(await runner.claim(cancelled.id, "analysis")).toBe(1);
    expect((await summaries.cancel(cancelled.id)).status).toBe("cancelled");
    expect(await runner.completeSummary(cancelled.id, 1)).toBe(false);
    const failed = await summaries.submit(w, p, {
      requestKey: crypto.randomUUID(),
      period: "all",
    });
    for (const version of [1, 2, 3]) {
      await makeDue(failed.id);
      expect(await runner.claim(failed.id, "analysis")).toBe(version);
      await runner.failAttempt(failed.id, version);
      expect(await runner.claim(failed.id, "analysis")).toBeNull();
    }
    expect(await summaries.get(failed.id)).toMatchObject({
      status: "review",
      attempts: 3,
      lastError: "summary_failed",
      result: null,
    });
    expect(
      await owner`select task_id from outbox join tasks on tasks.id=task_id where requester_id=${id}`,
    ).toHaveLength(0);
    expect(
      await owner`select task_id from task_attempts where task_id=${failed.id} and finished_at is not null`,
    ).toHaveLength(3);
  } finally {
    await owner`delete from "user" where id=${id}`;
    await Promise.all([owner.close(), api.close(), worker.close()]);
  }
}, 30000);
