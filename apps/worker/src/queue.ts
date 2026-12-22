import { resourceId } from "@repo/contracts";
import type { taskRunner } from "@repo/db";
import { Queue, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";

type Runner = ReturnType<typeof taskRunner>;
type Config = {
  REDIS_URL: string;
  QUEUE_PREFIX: string;
  DISPATCH_INTERVAL_MS: number;
};

const queueName = "analysis";
const jobName = "project-summary-v1";

function warn(event: string) {
  console.warn(JSON.stringify({ event }));
}

async function checkRedis(redis: Redis) {
  const info = await redis.info("memory", "persistence");
  const stats = Object.fromEntries(
    info.split(/\r?\n/).map((line) => line.split(":")),
  );
  if (stats.maxmemory_policy !== "noeviction") warn("redis_eviction_enabled");
  if (stats.aof_enabled !== "1" || stats.aof_last_write_status !== "ok")
    warn("redis_persistence_unhealthy");
  const limit = Number(stats.maxmemory);
  if (limit > 0 && Number(stats.used_memory) >= limit * 0.9)
    warn("redis_capacity_low");
}

export function startDispatcher(runner: Runner, config: Config) {
  const redis = new Redis(config.REDIS_URL, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 3000,
    commandTimeout: 3000,
  });
  const queue = new Queue(queueName, {
    prefix: config.QUEUE_PREFIX,
    connection: redis,
    defaultJobOptions: { removeOnComplete: true, removeOnFail: true },
    skipWaitingForReady: true,
    skipVersionCheck: true,
  });
  queue.on("error", () => warn("queue_unavailable"));

  function monitor() {
    if (redis.status === "ready")
      void checkRedis(redis).catch(() => warn("redis_probe_failed"));
  }
  redis.on("ready", monitor);
  const health = setInterval(monitor, 60_000);

  async function deliver(taskId: string, version: number) {
    let sent = false;
    try {
      await queue.add(
        jobName,
        { version: 1, taskId },
        {
          jobId: `summary-v1-${taskId}-${version}`,
        },
      );
      sent = true;
    } catch {
      warn("task_delivery_failed");
    }
    await runner.trackDelivery(taskId, version, sent);
  }

  async function dispatch() {
    const leases = await runner.leaseDeliveries();
    await Promise.all(
      leases.map(({ taskId, version }) =>
        deliver(taskId, version).catch(() => warn("delivery_record_failed")),
      ),
    );
  }

  let pending: Promise<void> | undefined;
  function scan() {
    if (pending) return;
    pending = dispatch()
      .catch(() => warn("dispatch_scan_failed"))
      .finally(() => {
        pending = undefined;
      });
  }

  scan();
  const timer = setInterval(scan, config.DISPATCH_INTERVAL_MS);
  return {
    async close() {
      clearInterval(timer);
      clearInterval(health);
      await pending;
      await queue.close();
      redis.disconnect();
    },
  };
}

export function summaryProcessor(runner: Runner) {
  return async (job: Job) => {
    const id = resourceId.safeParse(job.data?.taskId);
    if (
      job.name !== jobName ||
      job.data?.version !== 1 ||
      !id.success ||
      Object.keys(job.data).length !== 2
    ) {
      throw new Error("Invalid summary message");
    }
    let version: number | null = null;
    try {
      version = await runner.claim(id.data);
      if (version === null) return;
      await runner.completeSummary(id.data, version);
    } catch {
      if (version !== null) {
        await runner
          .failAttempt(id.data, version)
          .catch(() => warn("attempt_record_failed"));
      }
      throw new Error("Summary attempt failed");
    }
  };
}

export function startConsumer(
  processor: ReturnType<typeof summaryProcessor>,
  config: Config,
) {
  const consumer = new Worker(queueName, processor, {
    prefix: config.QUEUE_PREFIX,
    connection: {
      url: config.REDIS_URL,
      maxRetriesPerRequest: null,
      connectTimeout: 3000,
    },
  });
  consumer.on("error", () => warn("consumer_unavailable"));
  consumer.on("failed", () => warn("task_processing_failed"));
  return consumer;
}
