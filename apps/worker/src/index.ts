import { resolveIntelligence } from "./intelligence";
import { readGoogleConfig, readWorkerConfig } from "@repo/config";
import {
  googleRunner,
  keywordRunner,
  researchRunner,
  intelligenceRunner,
  editorialRunner,
  writingRunner,
  checkRunner,
  openDatabase,
  purgeSiteEvents,
  queueCollectorDnsChecks,
  taskRunner,
} from "@repo/db";
import { shutdownTimeoutMs } from "./timeouts";
import {
  startCheckConsumer,
  startConsumer,
  startDispatcher,
  startGoogleConsumer,
  startKeywordConsumer,
  startResearchConsumer,
  startEditorialConsumer,
  startDiscoveryConsumer,
  startWritingConsumer,
  startWebsiteConsumer,
  summaryProcessor,
} from "./queue";

const config = readWorkerConfig(process.env);
const revision = config.BUILD_REVISION;
const database = openDatabase(config);
const runner = taskRunner(database);
const checks = checkRunner(database);
const credentials = readGoogleConfig(process.env);
const google =
  credentials && config.CHECK_VAULT_KEY
    ? { credentials, runner: googleRunner(database, config.CHECK_VAULT_KEY) }
    : undefined;
const keywords = config.CHECK_VAULT_KEY
  ? keywordRunner(database, config.CHECK_VAULT_KEY)
  : undefined;
const writer = config.CHECK_OPENAI_KEY
  ? { key: config.CHECK_OPENAI_KEY, runner: writingRunner(database) }
  : undefined;
const research = researchRunner(database);
const editorial = editorialRunner(database);
const analyst = writer
  ? { key: writer.key, runner: intelligenceRunner(database) }
  : undefined;
const ai = analyst && resolveIntelligence(analyst.runner, analyst.key);
const discoveryConsumer = analyst && startDiscoveryConsumer(analyst, config);
const dispatcher = startDispatcher(
  runner,
  config,
  checks,
  google,
  keywords,
  research,
  writer,
  editorial,
  analyst,
);
const editorialConsumer = startEditorialConsumer(editorial, config, ai);
const writingConsumer = writer && startWritingConsumer(writer, config);
const researchConsumer = startResearchConsumer(research, config, ai);
const keywordConsumer = keywords && startKeywordConsumer(keywords, config);
const googleConsumer = google && startGoogleConsumer(google, config);
const consumer = startConsumer(summaryProcessor(runner), config);
const websites = startWebsiteConsumer(runner, config);
const checkConsumer = startCheckConsumer(checks, config);
let stopping = false;
let retry: ReturnType<typeof setTimeout> | undefined;

function report(status: "ready" | "heartbeat" | "stopped") {
  console.log(JSON.stringify({ service: "worker", status, revision }));
}

async function observeBuild(attempt: number) {
  try {
    const build = await database.observeBuild(revision);
    if (build) {
      console.log(JSON.stringify({ event: "build_observed", ...build }));
      return;
    }
  } catch {
    if (!stopping)
      console.warn(JSON.stringify({ event: "database_unavailable" }));
  }
  if (stopping) return;
  const delay = Math.min(1000 * 2 ** attempt, 600_000);
  retry = setTimeout(() => observeBuild(attempt + 1), delay);
}

async function maintainTraffic() {
  try {
    const queued = await queueCollectorDnsChecks(database);
    if (queued)
      console.log(
        JSON.stringify({ event: "collector_dns_checks_queued", queued }),
      );
  } catch {
    console.warn(JSON.stringify({ event: "collector_dns_queue_failed" }));
  }
  try {
    await purgeSiteEvents(database);
  } catch {
    console.warn(JSON.stringify({ event: "site_traffic_cleanup_failed" }));
  }
}

void maintainTraffic();
const traffic = setInterval(maintainTraffic, 3_600_000);
const heartbeat = setInterval(() => report("heartbeat"), 60_000);

async function stop() {
  if (stopping) return;
  stopping = true;
  clearInterval(heartbeat);
  clearInterval(traffic);
  clearTimeout(retry);
  setTimeout(() => {
    console.error(JSON.stringify({ event: "worker_shutdown_timeout" }));
    process.exit(1);
  }, shutdownTimeoutMs);
  try {
    const drained = await Promise.allSettled([
      dispatcher.close(),
      consumer.close(),
      websites.close(),
      googleConsumer?.close(),
      keywordConsumer?.close(),
      discoveryConsumer?.close(),
      researchConsumer.close(),
      editorialConsumer.close(),
      writingConsumer?.close(),
      checkConsumer.close(),
    ]);
    await database.close();
    const failure = drained.find((result) => result.status === "rejected");
    if (failure) throw failure.reason;
    report("stopped");
    process.exit(0);
  } catch {
    console.error(JSON.stringify({ event: "worker_shutdown_failed" }));
    process.exit(1);
  }
}

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
report("ready");
void observeBuild(0);
