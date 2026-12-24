import { afterAll, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createServer } from "node:net";
import { join } from "node:path";
import { readWorkerDatabaseConfig } from "@repo/config";
import { openDatabase } from "@repo/db";
import { Inngest } from "inngest";
import { contentWorkflowServer } from "../src/content-workflows";
import { until } from "./redis";

const config = readWorkerDatabaseConfig(process.env);
if (!["localhost", "127.0.0.1"].includes(new URL(config.DATABASE_URL).hostname))
  throw new Error("Content workflow tests require local PostgreSQL");
const worker = openDatabase(config);
const host = "127.0.0.1";
afterAll(() => worker.close());

async function port() {
  const socket = createServer().listen(0, host);
  await once(socket, "listening");
  const address = socket.address();
  socket.close();
  if (!address || typeof address === "string") throw new Error("No test port");
  return String(address.port);
}

test("content workflows reject partial configuration and unsigned cloud events", async () => {
  const env = {
    INNGEST_EVENT_KEY: crypto.randomUUID(),
    INNGEST_WORKER_PORT: await port(),
    INNGEST_BASE_URL: "http://127.0.0.1:1",
  };
  expect(() => contentWorkflowServer(worker, undefined, env)).toThrow(
    "together",
  );
  const { server } = contentWorkflowServer(worker, undefined, {
    ...env,
    INNGEST_SIGNING_KEY: "signkey-prod-" + randomBytes(32).toString("hex"),
  })!;
  try {
    const route = new URL("/api/inngest", server.url);
    const unsigned = await fetch(route, { method: "POST", body: "{}" });
    expect(unsigned.status).toBe(401);
  } finally {
    await server.stop(true);
  }
});

test("Inngest delivers each content event once and rejects malformed IDs", async () => {
  const [api, gateway, grpc, executor, handler] = await Promise.all([
    port(),
    port(),
    port(),
    port(),
    port(),
  ]);
  const baseUrl = "http://" + host + ":" + api;
  const { server } = contentWorkflowServer(
    worker,
    randomBytes(32).toString("base64"),
    {
      INNGEST_DEV: "1",
      INNGEST_BASE_URL: baseUrl,
      INNGEST_WORKER_PORT: handler,
    },
  )!;
  const route = new URL("/api/inngest", server.url);
  const home = await mkdtemp(join(tmpdir(), "worker-inngest-"));
  const dev = Bun.spawn(
    [
      join(import.meta.dir, "../../../node_modules/.bin/inngest"),
      "dev",
      "--host",
      host,
      "--no-discovery",
      "--no-poll",
      "--port",
      api,
      "--connect-gateway-port",
      gateway,
      "--connect-gateway-grpc-port",
      grpc,
      "--connect-executor-grpc-port",
      executor,
    ],
    { env: { HOME: home }, stdout: "ignore", stderr: "ignore" },
  );
  try {
    const info = await fetch(route);
    expect(await info.json()).toMatchObject({ mode: "dev", function_count: 4 });
    const browser = await fetch(route, {
      headers: { Origin: "https://example.org" },
    });
    expect(browser.status).toBe(404);
    await until("Inngest registration", async () => {
      if (dev.exitCode !== null) throw new Error("Inngest failed to start");
      const ready = await fetch(baseUrl + "/health").catch(() => null);
      return !!ready?.ok && (await fetch(route, { method: "PUT" })).ok;
    });
    const client = new Inngest({ id: "test", baseUrl, isDev: true });
    const names = [
      "brief-research",
      "article-editorial",
      "site-discovery",
      "article-writing",
    ];
    const events = names.map((name) => ({
      id: crypto.randomUUID(),
      name: "pedicule/" + name + ".requested",
      data: { id: crypto.randomUUID() },
    }));
    const first = await client.send(events);
    const second = await client.send(events);
    const bad = await client.send({
      name: events[0]!.name,
      data: { id: "invalid" },
    });
    async function runs(id: string) {
      const result = await fetch(
        baseUrl + "/v1/events/" + id + "/runs?poll=" + Date.now(),
      );
      const { data } = (await result.json()) as {
        data: { status: string; output: unknown }[];
      };
      return data;
    }
    for (const [index, id] of first.ids.entries()) {
      const deliveries = async () => [
        ...(await runs(id)),
        ...(await runs(second.ids[index]!)),
      ];
      await until("content handler", async () =>
        (await deliveries()).some((run) => run.status === "Completed"),
      );
      const delivered = await deliveries();
      expect(delivered).toHaveLength(1);
      expect(delivered[0]).toMatchObject({ status: "Completed", output: null });
    }
    await until(
      "input validation",
      async () => (await runs(bad.ids[0]!))[0]?.status === "Failed",
    );
    expect((await runs(bad.ids[0]!))[0]?.output).toMatchObject({
      message: "Invalid content event",
      name: "NonRetriableError",
    });
  } finally {
    dev.kill("SIGTERM");
    await Promise.all([dev.exited, server.stop(true)]);
    await rm(home, { recursive: true, force: true });
  }
}, 30_000);
