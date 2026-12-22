import { resourceId, siteRead } from "@repo/contracts";
import type { taskRunner } from "@repo/db";
import { Queue, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";
import {
  processCheck,
  type CheckKeys,
  type CheckRunner,
} from "./check-processor";
import { checkProof, readWebsite } from "./website";

type Runner = ReturnType<typeof taskRunner>;
type Config = {
  REDIS_URL: string;
  QUEUE_PREFIX: string;
  DISPATCH_INTERVAL_MS: number;
};

const jobNames = {
  analysis: "project-summary-v1",
  website: "website-v1",
  checks: "check-v1",
} as const;
type QueueName = keyof typeof jobNames;
type TaskQueue = Exclude<QueueName, "checks">;
type Delivery = Awaited<ReturnType<Runner["leaseDeliveries"]>>[number];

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

export function startDispatcher(
  runner: Runner,
  config: Config,
  checks?: CheckRunner,
) {
  const redis = new Redis(config.REDIS_URL, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 3000,
    commandTimeout: 3000,
  });
  function producer(name: QueueName) {
    const queue = new Queue(name, {
      prefix: config.QUEUE_PREFIX,
      connection: redis,
      defaultJobOptions: { removeOnComplete: true, removeOnFail: true },
      skipWaitingForReady: true,
      skipVersionCheck: true,
    });
    queue.on("error", () => warn("queue_unavailable"));
    return queue;
  }
  const queues = {
    analysis: producer("analysis"),
    website: producer("website"),
    checks: producer("checks"),
  };

  function monitor() {
    if (redis.status === "ready")
      void checkRedis(redis).catch(() => warn("redis_probe_failed"));
  }
  redis.on("ready", monitor);
  const health = setInterval(monitor, 60_000);

  async function deliver({ taskId, version, queue }: Delivery) {
    const target = queue ?? "analysis";
    let sent = false;
    try {
      await queues[target].add(
        jobNames[target],
        { version: 1, taskId },
        { jobId: `${jobNames[target]}-${taskId}-${version}` },
      );
      sent = true;
    } catch {
      warn("task_delivery_failed");
    }
    await runner.trackDelivery(taskId, version, sent);
  }

  async function dispatchTasks() {
    const leases = await runner.leaseDeliveries();
    await Promise.all(
      leases.map((lease) =>
        deliver(lease).catch(() => warn("delivery_record_failed")),
      ),
    );
  }

  async function dispatchChecks() {
    if (!checks) return;
    const ids = await checks.due();
    if (!ids.length) return;
    const bucket = Math.floor(Date.now() / 10_000);
    await queues.checks.addBulk(
      ids.map((checkId) => ({
        name: jobNames.checks,
        data: { checkId },
        opts: { jobId: `check-${checkId}-${bucket}` },
      })),
    );
  }

  let pending: Promise<void> | undefined;
  function scan() {
    if (pending) return;
    pending = Promise.all([
      dispatchTasks().catch(() => warn("dispatch_scan_failed")),
      dispatchChecks().catch(() => warn("check_dispatch_failed")),
    ]).then(() => {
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
      await Promise.all(Object.values(queues).map((queue) => queue.close()));
      redis.disconnect();
    },
  };
}

async function processWebsite(runner: Runner, id: string, version: number) {
  const input = await runner.siteInput(id, version);
  if (input === null) return runner.completeSite(id, version, null);
  if (input.kind === "verification") {
    const proof = await checkProof(input);
    return runner.completeSite(id, version, { proof });
  }
  const read = siteRead.parse(await readWebsite(input.url));
  return runner.completeSite(id, version, read);
}

function processorFor(runner: Runner, queue: TaskQueue) {
  return async (job: Job) => {
    const id = resourceId.safeParse(job.data?.taskId);
    if (
      job.name !== jobNames[queue] ||
      job.data?.version !== 1 ||
      !id.success ||
      Object.keys(job.data).length !== 2
    ) {
      throw new Error("Invalid task message");
    }
    let version: number | null = null;
    try {
      version = await runner.claim(id.data, queue);
      if (version === null) return;
      if (queue === "website") await processWebsite(runner, id.data, version);
      else await runner.completeSummary(id.data, version);
    } catch {
      if (version !== null) {
        await runner
          .failAttempt(id.data, version)
          .catch(() => warn("attempt_record_failed"));
      }
      throw new Error("Task attempt failed");
    }
  };
}

function consume(
  queueName: QueueName,
  processor: ReturnType<typeof processorFor>,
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

export function summaryProcessor(runner: Runner) {
  return processorFor(runner, "analysis");
}

export function startConsumer(
  processor: ReturnType<typeof processorFor>,
  config: Config,
) {
  return consume("analysis", processor, config);
}

export function startWebsiteConsumer(runner: Runner, config: Config) {
  return consume("website", processorFor(runner, "website"), config);
}

export function startCheckConsumer(
  runner: CheckRunner,
  config: Config & CheckKeys,
) {
  return consume(
    "checks",
    async (job) => {
      const id = resourceId.safeParse(job.data?.checkId);
      if (
        job.name !== jobNames.checks ||
        !id.success ||
        Object.keys(job.data).length !== 1
      )
        throw new Error("Invalid check message");
      try {
        await processCheck(runner, config, id.data);
      } catch {
        throw new Error("Check processing failed");
      }
    },
    config,
  );
}
