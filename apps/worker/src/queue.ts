import { processDiscovery, type Analyst } from "./discover";
import type { IntelligenceFor } from "./intelligence";
import { appCredentials, checkRepository } from "@repo/github";
import {
  pageAudit,
  pageAuditInput,
  resourceId,
  siteRead,
} from "@repo/contracts";
import type { taskRunner } from "@repo/db";
import { Queue, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";
import {
  processCheck,
  type CheckKeys,
  type CheckRunner,
} from "./check-processor";
import { processWriting, type Writer } from "./writing";
import { processEditorial, type EditorialRunner } from "./editorial";
import { processResearch, type ResearchRunner } from "./brief-research";
import { processKeywords, type KeywordRunner } from "./keyword-processor";
import { importGoogle, type GoogleImport } from "./google";
import { auditPage, checkProof, readWebsite, crawlWebsite } from "./website";

type Runner = ReturnType<typeof taskRunner>;
type Config = {
  REDIS_URL: string;
  QUEUE_PREFIX: string;
  DISPATCH_INTERVAL_MS: number;
};

const analysisJob = "answer-analysis-v1";
const detectionJob = "insight-detection-v1";
const jobNames = {
  analysis: "project-summary-v1",
  website: "website-v1",
  checks: "check-v1",
  schedules: "scan-schedules-v1",
  google: "google-report-v1",
  keywords: "keyword-research-v1",
  discovery: "site-discovery-v1",
  research: "brief-research-v1",
  writing: "article-writing-v1",
  editorial: "article-editorial-v1",
} as const;
type QueueName = keyof typeof jobNames;
type Delivery = Awaited<ReturnType<Runner["leaseDeliveries"]>>[number];
type TaskQueue = Delivery["queue"];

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

function startSchedules(
  checks: CheckRunner,
  queue: Queue,
  redis: Redis,
  config: Config,
) {
  const scheduler = jobNames.schedules;
  let scanning: Promise<number> | undefined;
  function scan() {
    scanning ??= checks.scanSchedules().finally(() => {
      scanning = undefined;
    });
    return scanning;
  }

  const consumer = consume(
    "schedules",
    async (job) => {
      if (job.name !== scheduler || job.repeatJobKey !== scheduler)
        throw new Error("Invalid schedule trigger");
      await scan();
    },
    config,
  );

  function reconcile() {
    void scan().catch(() => warn("schedule_scan_failed"));
    if (redis.status === "ready")
      void queue
        .upsertJobScheduler(scheduler, { every: 15_000 })
        .catch(() => warn("schedule_registration_failed"));
  }

  redis.on("ready", reconcile);
  const timer = setInterval(reconcile, 60_000);
  reconcile();
  return {
    async close() {
      clearInterval(timer);
      redis.off("ready", reconcile);
      await consumer.close();
      await scanning?.catch(() => warn("schedule_scan_failed"));
      await queue.close();
    },
  };
}

export function startDispatcher(
  runner: Runner,
  config: Config,
  checks?: CheckRunner,
  google?: GoogleImport,
  keywords?: KeywordRunner,
  research?: ResearchRunner,
  writer?: Writer,
  editorial?: EditorialRunner,
  analyst?: Analyst,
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

  const discoverQueue = analyst ? producer("discovery") : null;
  const writingQueue = writer ? producer("writing") : null;
  const editorialQueue = editorial ? producer("editorial") : null;
  const researchQueue = research ? producer("research") : null;
  const keywordQueue = keywords ? producer("keywords") : null;
  const googleQueue = google ? producer("google") : null;
  const schedules = checks
    ? startSchedules(checks, producer("schedules"), redis, config)
    : null;

  function monitor() {
    if (redis.status === "ready")
      void checkRedis(redis).catch(() => warn("redis_probe_failed"));
  }
  redis.on("ready", monitor);
  const health = setInterval(monitor, 60_000);

  async function deliver({ taskId, version, queue }: Delivery) {
    let sent = false;
    try {
      await queues[queue].add(
        jobNames[queue],
        { version: 1, taskId },
        { jobId: `${jobNames[queue]}-${taskId}-${version}` },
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

  async function dispatchDetections() {
    if (!checks) return;
    const detections = await checks.dueDetections();
    if (detections.length)
      await queues.checks.addBulk(
        detections.map((passId) => ({
          name: detectionJob,
          data: { passId },
          opts: { jobId: "detection-" + passId },
        })),
      );
  }

  async function dispatchChecks() {
    if (!checks) return;
    const [ids, analyses] = await Promise.all([
      checks.due(),
      checks.dueAnalyses(),
    ]);
    if (analyses.length)
      await queues.checks.addBulk(
        analyses.map((analysisId) => ({
          name: analysisJob,
          data: { analysisId },
          opts: { jobId: "analysis-" + analysisId },
        })),
      );
    if (!ids.length) return;
    await queues.checks.addBulk(
      ids.map((checkId) => ({
        name: jobNames.checks,
        data: { checkId },
        opts: { jobId: `check-${checkId}` },
      })),
    );
  }

  async function dispatchKeywords() {
    if (!keywords || !keywordQueue) return;
    const ids = await keywords.due();
    if (ids.length)
      await keywordQueue.addBulk(
        ids.map((id) => ({
          name: jobNames.keywords,
          data: { id },
          opts: { jobId: "keywords-" + id },
        })),
      );
  }

  async function dispatchBriefs(
    name: "writing" | "research" | "editorial" | "discovery",
    runner: Pick<ResearchRunner, "due"> | undefined,
    queue: Queue | null,
  ) {
    if (!runner || !queue) return;
    const ids = await runner.due();
    if (ids.length)
      await queue.addBulk(
        ids.map((id) => ({
          name: jobNames[name],
          data: { id },
          opts: { jobId: name + "-" + id },
        })),
      );
  }

  async function dispatchGoogle() {
    if (!google || !googleQueue) return;
    const ids = await google.runner.due(20);
    if (ids.length)
      await googleQueue.addBulk(
        ids.map((linkId) => ({
          name: jobNames.google,
          data: { linkId },
          opts: { jobId: "google-" + linkId },
        })),
      );
  }

  let pending: Promise<void> | undefined;
  function scan() {
    if (pending) return;
    pending = Promise.all([
      dispatchBriefs("discovery", analyst?.runner, discoverQueue).catch(() =>
        warn("discovery_dispatch_failed"),
      ),
      dispatchBriefs("editorial", editorial, editorialQueue).catch(() =>
        warn("editorial_dispatch_failed"),
      ),
      dispatchBriefs("writing", writer?.runner, writingQueue).catch(() =>
        warn("writing_dispatch_failed"),
      ),
      dispatchBriefs("research", research, researchQueue).catch(() =>
        warn("research_dispatch_failed"),
      ),
      dispatchKeywords().catch(() => warn("keyword_dispatch_failed")),
      dispatchGoogle().catch(() => warn("google_dispatch_failed")),
      dispatchTasks().catch(() => warn("dispatch_scan_failed")),
      dispatchChecks().catch(() => warn("check_dispatch_failed")),
      dispatchDetections().catch(() => warn("insight_dispatch_failed")),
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
      await Promise.all([pending, schedules?.close()]);
      await Promise.all(
        [
          ...Object.values(queues),
          googleQueue,
          keywordQueue,
          researchQueue,
          writingQueue,
          editorialQueue,
          discoverQueue,
        ].map((queue) => queue?.close()),
      );
      redis.disconnect();
    },
  };
}

async function processWebsite(runner: Runner, id: string, version: number) {
  const input = await runner.siteInput(id, version);
  if (input === null) return runner.completeSite(id, version, null);
  if (input.kind === "content_launch") {
    const app = appCredentials(process.env);
    if (!app) throw new Error("GitHub App unavailable");
    const result = await checkRepository(app, input.repository);
    return runner.completeLaunch(id, version, result);
  }
  if (input.kind === "site_crawl") {
    let saved = input.state.pages.length;
    const state = await crawlWebsite(
      input.state,
      async (progress) => {
        if (!(await runner.saveCrawl(id, version, progress, saved, false)))
          throw new Error("Crawl lease ended");
        if (progress.initialized) saved = progress.pages.length;
      },
      input.previous,
    );
    return runner.saveCrawl(id, version, state, saved, true);
  }
  if (input.kind === "page_audit") {
    const audit = await auditPage(pageAuditInput.parse(input.page));
    return runner.completePage(id, version, pageAudit.parse(audit));
  }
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
    concurrency: queueName === "checks" ? 4 : 1,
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

export function startGoogleConsumer(google: GoogleImport, config: Config) {
  return consume(
    "google",
    async (job) => {
      const link = resourceId.safeParse(job.data?.linkId);
      if (
        job.name !== jobNames.google ||
        !link.success ||
        Object.keys(job.data).length !== 1
      )
        throw new Error("Invalid Google message");
      await importGoogle(google, link.data);
    },
    config,
  );
}

export function startCheckConsumer(
  runner: CheckRunner,
  config: Config & CheckKeys,
) {
  return consume(
    "checks",
    async (job) => {
      if (job.name === detectionJob) {
        const id = resourceId.safeParse(job.data?.passId);
        if (!id.success || Object.keys(job.data).length !== 1)
          throw new Error("Invalid detection message");
        await runner.detect(id.data);
        return;
      }
      if (job.name === analysisJob) {
        const id = resourceId.safeParse(job.data?.analysisId);
        if (!id.success || Object.keys(job.data).length !== 1)
          throw new Error("Invalid analysis message");
        await runner.analyze(id.data);
        return;
      }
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

export function startKeywordConsumer(runner: KeywordRunner, config: Config) {
  return consume(
    "keywords",
    async (job) => {
      const id = resourceId.safeParse(job.data?.id);
      if (
        job.name !== jobNames.keywords ||
        !id.success ||
        Object.keys(job.data).length !== 1
      )
        throw new Error("Invalid keyword message");
      await processKeywords(runner, id.data);
    },
    config,
  );
}

export function startEditorialConsumer(
  runner: EditorialRunner,
  config: Config,
  ai?: IntelligenceFor,
) {
  return consume(
    "editorial",
    async (job) => {
      const id = resourceId.safeParse(job.data?.id);
      if (
        job.name !== jobNames.editorial ||
        !id.success ||
        Object.keys(job.data).length !== 1
      )
        throw new Error("Invalid editorial message");
      await processEditorial(runner, id.data, ai);
    },
    config,
  );
}

export function startResearchConsumer(
  runner: ResearchRunner,
  config: Config,
  ai?: IntelligenceFor,
) {
  return consume(
    "research",
    async (job) => {
      const id = resourceId.safeParse(job.data?.id);
      if (
        job.name !== jobNames.research ||
        !id.success ||
        Object.keys(job.data).length !== 1
      )
        throw new Error("Invalid research message");
      await processResearch(runner, id.data, ai);
    },
    config,
  );
}

export function startWritingConsumer(writer: Writer, config: Config) {
  return consume(
    "writing",
    async (job) => {
      const id = resourceId.safeParse(job.data?.id);
      if (
        job.name !== jobNames.writing ||
        !id.success ||
        Object.keys(job.data).length !== 1
      )
        throw new Error("Invalid writing message");
      await processWriting(writer, id.data);
    },
    config,
  );
}

export function startDiscoveryConsumer(analyst: Analyst, config: Config) {
  return consume(
    "discovery",
    async (job) => {
      if (job.name !== jobNames.discovery || Object.keys(job.data).length !== 1)
        throw new Error("Invalid analysis message");
      await processDiscovery(analyst, resourceId.parse(job.data.id));
    },
    config,
  );
}
