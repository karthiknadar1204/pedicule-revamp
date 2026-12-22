import { afterAll, expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { readDatabaseConfig } from "@repo/config";
import { openDatabase, recordCallback } from "@repo/db";
import { Webhook } from "standardwebhooks";
import { createApp } from "../src/app";
import { providerWebhooks } from "../src/provider-webhooks";

const config = readDatabaseConfig(process.env);
if (!["localhost", "127.0.0.1"].includes(new URL(config.DATABASE_URL).hostname))
  throw new Error("Webhook tests require isolated PostgreSQL");
const database = openDatabase(config);
const key = "whsec_" + randomBytes(32).toString("base64");
const signer = new Webhook(key);
const app = createApp("webhook-test", database).route(
  "/api/webhooks",
  providerWebhooks(database, key),
);
const path = "/api/webhooks/openai";
afterAll(async () => {
  await database.close();
});

test("only authenticated events can wake a task and delivery IDs cannot be retargeted", async () => {
  const id = crypto.randomUUID();
  const externalId = "resp_" + crypto.randomUUID();
  const kind = "response.completed";
  const body = JSON.stringify({
    type: kind,
    data: { id: externalId },
    workspaceId: crypto.randomUUID(),
  });
  const send = (payload: string, timestamp: Date) => {
    const headers = {
      "webhook-id": id,
      "webhook-timestamp": String(Math.floor(timestamp.getTime() / 1000)),
      "webhook-signature": signer.sign(id, timestamp, body),
    };
    return app.request(path, { method: "POST", headers, body: payload });
  };
  expect(
    (
      await app.request(path, {
        method: "POST",
        headers: { cookie: "session=" + crypto.randomUUID() },
        body,
      })
    ).status,
  ).toBe(401);
  expect((await send(body + " ", new Date())).status).toBe(401);
  expect((await send(body, new Date(Date.now() - 600000))).status).toBe(401);
  expect((await send(body, new Date())).status).toBe(204);
  expect((await send(body, new Date())).status).toBe(204);
  const digest = createHash("sha256").update(body).digest("hex");
  expect(await recordCallback(database, id, externalId, kind, digest)).toBe(
    "duplicate",
  );
  expect(
    await recordCallback(
      database,
      id,
      "resp_" + crypto.randomUUID(),
      kind,
      digest,
    ),
  ).toBe("quarantined");
});
