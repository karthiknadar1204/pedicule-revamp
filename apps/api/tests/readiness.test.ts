import { expect, test } from "bun:test";
import { once } from "node:events";
import { connect, createServer, type Socket } from "node:net";
import { readDatabaseConfig } from "@repo/config";
import { openDatabase } from "@repo/db";
import { createApp } from "../src/app";

async function startRelay(target: URL) {
  const sockets = new Set<Socket>();
  let available = true;
  let peak = 0;
  const server = createServer((client) => {
    if (!available) return client.destroy();

    const upstream = connect(Number(target.port || 5432), target.hostname);
    sockets.add(client);
    peak = Math.max(peak, sockets.size);
    const disconnect = () => {
      sockets.delete(client);
      client.destroy();
      upstream.destroy();
    };
    client.once("error", disconnect).once("close", disconnect);
    upstream.once("error", disconnect).once("close", disconnect);
    client.pipe(upstream).pipe(client);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No TCP port");

  return {
    endpoint: { hostname: address.address, port: address.port },
    peak: () => peak,
    stall() {
      for (const socket of sockets) socket.pause();
    },
    interrupt() {
      available = false;
      for (const socket of sockets) socket.destroy();
    },
    resume() {
      available = true;
    },
    close() {
      this.interrupt();
      server.close();
    },
  };
}

test("a disconnect between transaction statements releases the slot and the next operation succeeds", async () => {
  const config = readDatabaseConfig({ ...process.env, DATABASE_POOL_MAX: "1" });
  const relay = await startRelay(new URL(config.DATABASE_URL));
  const database = openDatabase(config, relay.endpoint);
  try {
    const interrupted = database.db.transaction(async (tx) => {
      await tx.execute("select 1");
      relay.interrupt();
      await Bun.sleep(50);
      return tx.execute("select 2");
    });
    await expect(interrupted).rejects.toThrow();
    relay.resume();
    await database.registerBuild("after-interruption");
  } finally {
    relay.close();
    await database.close();
  }
}, 15_000);

test("an unresponsive connection during BEGIN cannot stall later database work", async () => {
  const config = readDatabaseConfig({ ...process.env, DATABASE_POOL_MAX: "1" });
  const relay = await startRelay(new URL(config.DATABASE_URL));
  const database = openDatabase(config, relay.endpoint);
  try {
    await database.registerBuild("before-stall");
    relay.stall();
    const transaction = database.db.transaction((tx) => tx.execute("select 1"));
    const outcome = await Promise.race([
      transaction.then(
        () => "completed",
        () => "rejected",
      ),
      Bun.sleep(21_000).then(() => "hung"),
    ]);
    expect(outcome).toBe("rejected");
    await database.registerBuild("after-stall");
  } finally {
    relay.close();
    await database.close();
  }
}, 32_000);

test("database interruption affects only readiness and recovery respects the pool limit", async () => {
  const config = readDatabaseConfig({ ...process.env, DATABASE_POOL_MAX: "2" });
  const relay = await startRelay(new URL(config.DATABASE_URL));
  const database = openDatabase(config, relay.endpoint);
  const app = createApp("outage-check", database);
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: app.fetch,
  });
  const probe = (path: string) => fetch(new URL(path, server.url));
  const ready = () => probe("/api/health/ready");

  try {
    expect((await ready()).status).toBe(200);
    relay.interrupt();
    const [failed, live] = await Promise.all([
      ready(),
      probe("/api/health/live"),
    ]);
    expect(failed.status).toBe(503);
    expect(await failed.json()).toEqual({
      service: "api",
      status: "unavailable",
      dependency: "database",
    });
    expect(live.status).toBe(200);

    relay.resume();
    const responses = await Promise.all(Array.from({ length: 12 }, ready));
    for (const response of responses) expect(response.status).toBe(200);
    expect(relay.peak()).toBeGreaterThan(0);
    expect(relay.peak()).toBeLessThanOrEqual(config.DATABASE_POOL_MAX);
  } finally {
    relay.close();
    await server.stop(true);
    await database.close();
  }
}, 30_000);
