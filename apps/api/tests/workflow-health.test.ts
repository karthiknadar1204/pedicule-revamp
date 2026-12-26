import { afterAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readDatabaseConfig } from "@repo/config";
import { openDatabase, workflowProvider } from "@repo/db";
import { createWorkflows } from "../src/workflows";

const api = openDatabase(readDatabaseConfig(process.env));
const vault = randomBytes(32).toString("base64");
const revision = { BUILD_REVISION: randomUUID() };
const dev = { ...revision, INNGEST_DEV: "1" };
const endpoint = "http://127.0.0.1/api/inngest";

afterAll(() => api.close());

test("missing and inconsistent credentials keep workflows disabled", async () => {
  const off = createWorkflows(api, vault, revision, workflowProvider);
  expect(await off.health()).toBe("disabled");
  expect((await off.handle(new Request(endpoint))).status).toBe(503);
  await expect(off.dispatch()).rejects.toThrow("Inngest unavailable");
  const noVault = createWorkflows(api, undefined, dev, workflowProvider);
  expect(await noVault.health()).toBe("misconfigured");
  for (const env of [
    { ...revision, INNGEST_EVENT_KEY: randomUUID() },
    { ...dev, INNGEST_SIGNING_KEY: randomUUID() },
    { ...dev, INNGEST_BASE_URL: "https://example.org" },
    { ...dev, INNGEST_BASE_URL: "file://localhost/" },
    { ...dev, INNGEST_BASE_URL: "http://user@localhost/" },
  ]) {
    const invalid = createWorkflows(api, vault, env, workflowProvider);
    expect(await invalid.health()).toBe("misconfigured");
    expect((await invalid.handle(new Request(endpoint))).status).toBe(503);
  }
});

test("local development refuses browser calls, foreign hosts and offline delivery", async () => {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: createWorkflows(api, vault, dev, workflowProvider).handle,
  });
  const url = server.url.origin;
  await server.stop(true);
  const local = createWorkflows(
    api,
    vault,
    { ...dev, INNGEST_BASE_URL: url },
    workflowProvider,
  );
  expect(await local.health()).toBe("offline");
  for (const req of [
    new Request(endpoint, { headers: { origin: "https://example.org" } }),
    new Request("https://example.org/api/inngest"),
    new Request(endpoint + "/other"),
  ])
    expect((await local.handle(req)).status).toBe(404);
});

test("the production SDK rejects unsigned function execution", async () => {
  const cloud = createWorkflows(
    api,
    vault,
    {
      ...revision,
      INNGEST_SIGNING_KEY: "signkey-prod-" + randomBytes(32).toString("hex"),
      INNGEST_EVENT_KEY: randomUUID(),
    },
    workflowProvider,
  );
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: cloud.handle,
  });
  try {
    const res = await fetch(
      new URL(
        "/api/inngest?fnId=pedicule-workflows-project-workflow",
        server.url,
      ),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      },
    );
    expect([401, 403]).toContain(res.status);
  } finally {
    await server.stop(true);
  }
});
