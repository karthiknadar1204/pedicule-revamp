import { createHash } from "node:crypto";
import { recordCallback, type Database } from "@repo/db";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { Webhook } from "standardwebhooks";

const terminal = new Set([
  "response.completed",
  "response.failed",
  "response.cancelled",
  "response.incomplete",
]);

export function providerWebhooks(
  database: Database,
  secret: string | undefined,
) {
  const api = new Hono();
  const verifier = secret ? new Webhook(secret) : null;
  api.post("/openai", bodyLimit({ maxSize: 65536 }), async (c) => {
    if (!verifier) return c.notFound();
    const raw = await c.req.text();
    const headers = c.req.header();
    const id = headers["webhook-id"];
    if (!id || id.length > 256) return c.body(null, 401);
    let event: unknown;
    try {
      event = verifier.verify(raw, headers);
    } catch {
      return c.body(null, 401);
    }
    if (
      !event ||
      typeof event !== "object" ||
      !("type" in event) ||
      typeof event.type !== "string"
    )
      return c.body(null, 400);
    if (!terminal.has(event.type)) return c.body(null, 204);
    if (
      !("data" in event) ||
      !event.data ||
      typeof event.data !== "object" ||
      !("id" in event.data) ||
      typeof event.data.id !== "string" ||
      !/^resp_[a-zA-Z0-9_-]{1,200}$/.test(event.data.id)
    )
      return c.body(null, 400);
    const digest = createHash("sha256").update(raw).digest("hex");
    await recordCallback(database, id, event.data.id, event.type, digest);
    return c.body(null, 204);
  });
  return api;
}
