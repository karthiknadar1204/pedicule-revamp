import { readWorkerConfig } from "@repo/config";

const { BUILD_REVISION: revision } = readWorkerConfig(process.env);

function report(status: "ready" | "heartbeat" | "stopped") {
  console.log(JSON.stringify({ service: "worker", status, revision }));
}

const heartbeat = setInterval(() => report("heartbeat"), 60_000);

function stop() {
  clearInterval(heartbeat);
  report("stopped");
  process.exit(0);
}

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
report("ready");
