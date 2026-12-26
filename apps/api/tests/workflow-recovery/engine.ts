import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { env } from "node:process";

const host = "127.0.0.1";

export async function until(label: string, check: () => Promise<boolean>) {
  const deadline = Date.now() + 85_000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await Bun.sleep(75);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function port() {
  const socket = createServer().listen(0, host);
  await once(socket, "listening");
  const address = socket.address();
  socket.close();
  if (!address || typeof address === "string")
    throw new Error("Port unavailable");
  return String(address.port);
}

export async function environment(table: string, vault: string) {
  const [api, gateway, grpc, executor, handler] = await Promise.all([
    port(),
    port(),
    port(),
    port(),
    port(),
  ]);
  const baseUrl = "http://" + host + ":" + api;
  const route = "http://" + host + ":" + handler + "/api/inngest";
  const home = await mkdtemp(join(tmpdir(), "pedicule-workflows-"));
  const settings = {
    INNGEST_DEV: "1",
    INNGEST_BASE_URL: baseUrl,
    BUILD_REVISION: "recovery-" + crypto.randomUUID(),
  };
  const sandbox =
    process.platform === "darwin"
      ? [
          "/usr/bin/sandbox-exec",
          "-p",
          '(version 1)(allow default)(deny network-inbound)(allow network-bind)(allow network-inbound (local ip "localhost:*"))',
        ]
      : [];
  function launch() {
    return Bun.spawn(
      [
        ...sandbox,
        join(import.meta.dir, "../../../../node_modules/.bin/inngest"),
        "--log-level",
        "error",
        "dev",
        "--persist",
        "--host",
        host,
        "--no-discovery",
        "--no-poll",
        "--retry-interval",
        "1",
        "--port",
        api,
        "--connect-gateway-port",
        gateway,
        "--connect-gateway-grpc-port",
        grpc,
        "--connect-executor-grpc-port",
        executor,
      ],
      { cwd: home, env: { HOME: home }, stdout: "ignore", stderr: "inherit" },
    );
  }
  let engine = launch();
  let worker: Bun.Subprocess | undefined;
  async function restart() {
    engine.kill("SIGTERM");
    await engine.exited;
    engine = launch();
    await until("restore persisted Inngest state", async () => {
      if (engine.exitCode !== null)
        throw new Error("Inngest failed to restart");
      return !!(await fetch(baseUrl + "/health").catch(() => null))?.ok;
    });
  }

  async function stop() {
    if (!worker) return;
    worker.kill("SIGKILL");
    await worker.exited;
    const signal = worker.signalCode;
    worker = undefined;
    if (signal !== "SIGKILL")
      throw new Error("Worker exited before interruption");
  }
  async function start(stopAfterAcceptance?: string) {
    worker = Bun.spawn(
      [
        process.execPath,
        "--no-env-file",
        join(import.meta.dir, "worker.ts"),
        handler,
        table,
        stopAfterAcceptance ?? "",
      ],
      {
        env: {
          ...settings,
          PROVIDER_VAULT_KEY: vault,
          DATABASE_URL: env.DATABASE_URL,
          DATABASE_URL_UNPOOLED: env.DATABASE_URL_UNPOOLED,
        },
        stdout: "ignore",
        stderr: "inherit",
      },
    );
    await until("local workflow registration", async () => {
      if (engine.exitCode !== null || worker?.exitCode !== null)
        throw new Error("Inngest or worker failed to start");
      const healthy = await fetch(baseUrl + "/health").catch(() => null);
      if (!healthy?.ok) return false;
      const response = await fetch(route, { method: "PUT" }).catch(() => null);
      return !!response?.ok;
    });
  }
  async function close() {
    await stop();
    engine.kill("SIGTERM");
    await engine.exited;
    await rm(home, { recursive: true, force: true });
  }
  return { baseUrl, settings, start, stop, restart, close };
}
