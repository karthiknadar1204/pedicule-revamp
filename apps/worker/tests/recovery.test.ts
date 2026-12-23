import { SQL } from "bun";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { once } from "node:events";
import {
  readDatabaseConfig,
  readMigrationConfig,
  readWorkerDatabaseConfig,
} from "@repo/config";
import {
  authSchema,
  checkRunner,
  insightService,
  openDatabase,
  taskRunner,
  taskService,
  workspaceService,
} from "@repo/db";
import { Queue, QueueEvents, Worker } from "bullmq";
import { Redis } from "ioredis";
import {
  startCheckConsumer,
  startConsumer,
  startDispatcher,
  summaryProcessor,
} from "../src/queue";
import { isolatedRedis, until } from "./redis";

const apiConfig = readDatabaseConfig(process.env);
const workerConfig = readWorkerDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [
  apiConfig.DATABASE_URL,
  workerConfig.DATABASE_URL,
  DATABASE_URL_UNPOOLED,
]) {
  if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname))
    throw new Error("Recovery tests require local PostgreSQL");
}

const sql = new SQL(DATABASE_URL_UNPOOLED, {
  max: 1,
  prepare: false,
  tls: { rejectUnauthorized: false },
});
const api = openDatabase(apiConfig);
const worker = openDatabase(workerConfig);
const runner = taskRunner(worker);

function user(name: string) {
  const id = crypto.randomUUID();
  return {
    id,
    name,
    email: id + "@example.org",
    emailVerified: true,
    createdAt: new Date(),
  };
}

const owner = user("Owner");
const editor = user("Editor");
const agency = workspaceService(api, owner);
const tasks = taskService(api, owner);
const submissions = taskService(api, editor);

beforeAll(async () => {
  await api.db.insert(authSchema.user).values([owner, editor]);
});

afterAll(async () => {
  try {
    await sql`delete from "user" where id in (${owner.id}, ${editor.id})`;
  } finally {
    await Promise.all([sql.close(), api.close(), worker.close()]);
  }
});

async function project() {
  const { id: workspaceId } = await agency.createWorkspace("Recovery");
  const { id: projectId } = await agency.createProject(workspaceId, "Studio");
  return { workspaceId, projectId };
}

function request() {
  return { requestKey: crypto.randomUUID(), period: "all" as const };
}

async function expectPendingDelivery(taskId: string) {
  await until(
    "failed delivery",
    async () =>
      (
        await sql`select 1 from outbox where task_id=${taskId}
        and sent_at is null and last_error='delivery_failed' and failures>0`
      ).length === 1,
  );
  expect(await tasks.get(taskId)).toMatchObject({
    status: "queued",
    attempts: 0,
  });
}

test("a Redis outage and a worker crash after commit produce one summary", async () => {
  const redis = await isolatedRedis();
  const options = {
    connection: redis.connection,
    prefix: redis.config.QUEUE_PREFIX,
  };
  let dispatcher: ReturnType<typeof startDispatcher> | undefined;
  try {
    await redis.start();
    const { workspaceId, projectId } = await project();
    const task = await tasks.submit(workspaceId, projectId, request());
    await redis.stop();
    dispatcher = startDispatcher(runner, redis.config);
    await expectPendingDelivery(task.id);
    await redis.start();
    await until(
      "redelivery",
      async () =>
        (
          await sql`select 1 from outbox where task_id=${task.id} and sent_at is not null`
        ).length === 1,
    );

    const processJob = summaryProcessor(runner);
    const first = new Worker("analysis", undefined, {
      ...options,
      autorun: false,
      lockDuration: 250,
    });
    let jobId: string | undefined;
    try {
      const job = await first.getNextJob(crypto.randomUUID(), { block: false });
      if (!job) throw new Error("No summary delivered");
      jobId = job.id;
      expect(jobId).not.toContain(":");
      expect(job.name).toBe("project-summary-v1");
      expect(job.data).toEqual({ version: 1, taskId: task.id });
      await processJob(job);
    } finally {
      await first.close(true);
    }
    const saved = await tasks.get(task.id);
    expect(saved).toMatchObject({
      status: "completed",
      attempts: 1,
      result: { events: 1 },
    });

    const replacement = new Worker("analysis", processJob, {
      ...options,
      stalledInterval: 100,
    });
    try {
      const [redelivered] = await once(replacement, "completed", {
        signal: AbortSignal.timeout(6000),
      });
      expect(redelivered.id).toBe(jobId);
      expect(redelivered.attemptsStarted).toBe(2);
      expect(await tasks.get(task.id)).toEqual(saved);
      expect(
        await sql`select claim_version from task_attempts where task_id=${task.id}`,
      ).toHaveLength(1);
    } finally {
      await replacement.close();
    }
  } finally {
    await dispatcher?.close();
    await redis.close();
  }
}, 30_000);

test("two dispatchers restore a lost queue and honor revoked project access", async () => {
  const redis = await isolatedRedis();
  const dispatchers: ReturnType<typeof startDispatcher>[] = [];
  let consumer: Worker | undefined;
  try {
    await redis.start();
    const { workspaceId, projectId } = await project();
    const invite = await agency.invite(workspaceId, {
      email: editor.email,
      role: "editor",
      projectIds: [projectId],
    });
    await workspaceService(api, editor).accept(invite.token);
    const allowed = await tasks.submit(workspaceId, projectId, request());
    const revoked = await submissions.submit(workspaceId, projectId, request());
    dispatchers.push(
      startDispatcher(runner, redis.config),
      startDispatcher(runner, redis.config),
    );
    await until(
      "both outbox deliveries",
      async () =>
        (
          await sql`select 1 from outbox where task_id in (${allowed.id},${revoked.id}) and sent_at is not null`
        ).length === 2,
    );

    const options = {
      connection: redis.connection,
      prefix: redis.config.QUEUE_PREFIX,
    };
    const queue = new Queue("analysis", options);
    try {
      expect(await queue.getWaitingCount()).toBe(2);
    } finally {
      await queue.close();
    }
    await agency.removeMember(workspaceId, editor.id);
    await redis.restartEmpty();
    const restored = new Queue("analysis", options);
    try {
      expect(await restored.getWaitingCount()).toBe(0);
      await sql`update outbox set next_attempt_at=now()-interval '1 second'
        where task_id in (${allowed.id},${revoked.id})`;
      await until(
        "recovered deliveries",
        async () => (await restored.getWaitingCount()) === 2,
      );
    } finally {
      await restored.close();
    }

    consumer = startConsumer(summaryProcessor(runner), redis.config);
    await until(
      "authorized summary",
      async () => (await tasks.get(allowed.id)).status === "completed",
    );
    expect(await tasks.get(allowed.id)).toMatchObject({
      attempts: 1,
      result: { events: 1 },
    });
    await until(
      "access revocation",
      async () =>
        (
          await sql`select 1 from tasks where id=${revoked.id} and status='cancelled'
        and last_error='access_revoked' and result is null`
        ).length === 1,
    );
    await expect(submissions.get(revoked.id)).rejects.toMatchObject({
      status: 404,
    });
  } finally {
    await Promise.all(dispatchers.map((d) => d.close()));
    await consumer?.close();
    await redis.close();
  }
}, 30_000);

test("a full noeviction store defers delivery until capacity returns", async () => {
  const redis = await isolatedRedis();
  const client = new Redis(redis.config.REDIS_URL, { lazyConnect: true });
  let dispatcher: ReturnType<typeof startDispatcher> | undefined;
  let consumer: Worker | undefined;
  try {
    await redis.start();
    dispatcher = startDispatcher(runner, redis.config);
    const { workspaceId, projectId } = await project();
    await client.config("SET", "maxmemory", "1");
    const task = await tasks.submit(workspaceId, projectId, request());
    await until("Redis memory rejection", async () =>
      (await client.info("errorstats")).includes("errorstat_OOM"),
    );
    await expectPendingDelivery(task.id);
    await client.config("SET", "maxmemory", "0");
    consumer = startConsumer(summaryProcessor(runner), redis.config);
    await until(
      "deferred summary",
      async () => (await tasks.get(task.id)).status === "completed",
    );
    expect((await tasks.get(task.id)).attempts).toBe(1);
  } finally {
    client.disconnect();
    await dispatcher?.close();
    await consumer?.close();
    await redis.close();
  }
}, 30_000);

test("two dispatchers share one schedule trigger and restore it after Redis loss", async () => {
  const redis = await isolatedRedis();
  const dispatchers: ReturnType<typeof startDispatcher>[] = [];
  const options = {
    connection: redis.connection,
    prefix: redis.config.QUEUE_PREFIX,
  };
  async function verifyScan() {
    const events = new QueueEvents("schedules", {
      ...options,
      lastEventId: "0-0",
    });
    const queue = new Queue("schedules", options);
    try {
      const [event] = await once(events, "completed", {
        signal: AbortSignal.timeout(10_000),
      });
      expect(event.jobId).toStartWith("repeat:scan-schedules-v1:");
      expect(await queue.getJobSchedulersCount()).toBe(1);
      expect(await queue.getJobScheduler("scan-schedules-v1")).toMatchObject({
        name: "scan-schedules-v1",
        every: 15_000,
      });
    } finally {
      await Promise.all([events.close(), queue.close()]);
    }
  }
  try {
    await redis.start();
    dispatchers.push(
      startDispatcher(runner, redis.config, checkRunner(worker)),
      startDispatcher(runner, redis.config, checkRunner(worker)),
    );
    await verifyScan();
    await redis.restartEmpty();
    await verifyScan();
  } finally {
    await Promise.all(dispatchers.map((dispatcher) => dispatcher.close()));
    await redis.close();
  }
}, 30_000);

test("an interrupted insight delivery is recovered from the saved pass without running another provider check", async () => {
  const redis = await isolatedRedis();
  const checks = checkRunner(worker);
  let dispatcher: ReturnType<typeof startDispatcher> | undefined;
  let consumer: Worker | undefined;
  let queue: Queue | undefined;
  try {
    const { workspaceId, projectId } = await project();
    const service = insightService(api, owner, workspaceId, projectId);
    await sql`insert into site_profiles(workspace_id,project_id,hostname,url,time_zone,reviewed)
      values (${workspaceId},${projectId},'example.org','https://example.org/','UTC',true)`;
    await sql`update site_profiles set company='Example' where project_id=${projectId}`;
    const [pass] =
      await sql`update detection_passes set due_at=now() where project_id=${projectId} returning id`;
    await redis.start();
    queue = new Queue("checks", {
      connection: redis.connection,
      prefix: redis.config.QUEUE_PREFIX,
    });
    dispatcher = startDispatcher(runner, redis.config, checks);
    await until(
      "waiting detection",
      async () => !!(await queue!.getJob("detection-" + pass.id)),
    );
    await queue.close();
    queue = undefined;
    await dispatcher.close();
    dispatcher = undefined;
    await redis.restartEmpty();
    consumer = startCheckConsumer(checks, redis.config);
    dispatcher = startDispatcher(runner, redis.config, checks);
    await until(
      "recovered detection",
      async () => (await service.report()).state === "ready",
    );
    expect(
      await sql<
        { attempts: number }[]
      >`select attempts from detection_passes where project_id=${projectId}`,
    ).toEqual([{ attempts: 1 }]);
    expect(
      await sql`select id from checks where project_id=${projectId}`,
    ).toHaveLength(0);
  } finally {
    await queue?.close();
    await dispatcher?.close();
    await consumer?.close();
    await redis.close();
  }
}, 30000);
