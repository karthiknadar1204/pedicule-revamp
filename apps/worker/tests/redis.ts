import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

export async function until(label: string, check: () => Promise<boolean>) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await Bun.sleep(50);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

export async function isolatedRedis() {
  const host = "127.0.0.1";
  const socket = createServer().listen(0, host);
  await once(socket, "listening");
  const address = socket.address();
  socket.close();
  if (!address || typeof address === "string") throw new Error("No Redis port");
  const port = address.port;
  const password = crypto.randomUUID();
  const root = await mkdtemp(join(tmpdir(), "pedicule-redis-"));
  let directory = await mkdtemp(join(root, "store-"));
  let redis: Bun.Subprocess | undefined;

  async function start() {
    const binary = Bun.which("redis-server");
    if (!binary) throw new Error("Recovery tests require redis-server");
    const log = join(root, crypto.randomUUID());
    const child = Bun.spawn(
      [
        binary,
        "--bind",
        host,
        "--port",
        String(port),
        "--dir",
        directory,
        "--logfile",
        log,
        "--requirepass",
        password,
        "--appendonly",
        "yes",
        "--maxmemory-policy",
        "noeviction",
      ],
      { env: {}, stdout: "ignore", stderr: "ignore" },
    );
    redis = child;
    await until("isolated Redis startup", async () => {
      if (child.exitCode !== null) throw new Error("Redis failed to start");
      const file = Bun.file(log);
      return (
        (await file.exists()) &&
        (await file.text()).includes("Ready to accept connections")
      );
    });
  }

  async function stop() {
    if (!redis) return;
    redis.kill("SIGTERM");
    await redis.exited;
    redis = undefined;
  }

  return {
    config: {
      REDIS_URL: `redis://:${password}@${host}:${port}`,
      QUEUE_PREFIX: `test-${crypto.randomUUID()}`,
      DISPATCH_INTERVAL_MS: 100,
    },
    connection: { host, port, password, maxRetriesPerRequest: null },
    start,
    stop,
    async restartEmpty() {
      await stop();
      directory = await mkdtemp(join(root, "store-"));
      await start();
    },
    async close() {
      await stop();
      await rm(root, { recursive: true });
    },
  };
}
