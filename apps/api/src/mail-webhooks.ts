import { resourceId } from "@repo/contracts";
import { recordMailReceipt, type Database } from "@repo/db";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { Webhook } from "standardwebhooks";

type Receipt = Parameters<typeof recordMailReceipt>[3];
const events = new Map<string, Receipt>([
  ["email.sent", "sent"],
  ["email.delivered", "delivered"],
  ["email.bounced", "bounced"],
  ["email.complained", "bounced"],
  ["email.failed", "failed"],
  ["email.suppressed", "failed"],
]);

export function mailWebhooks(database: Database, secret: string | undefined) {
  const app = new Hono();
  const verifier = secret ? new Webhook(secret) : null;
  app.post("/", bodyLimit({ maxSize: 65536 }), async (c) => {
    if (!verifier) return c.notFound();
    const id = c.req.header("svix-id");
    if (!id || id.length > 256) return c.body(null, 401);
    let event: unknown;
    try {
      event = verifier.verify(new Uint8Array(await c.req.arrayBuffer()), {
        "webhook-id": id,
        "webhook-timestamp": c.req.header("svix-timestamp") ?? "",
        "webhook-signature": c.req.header("svix-signature") ?? "",
      });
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
    const result = events.get(event.type);
    if (!result) return c.body(null, 204);
    const data = "data" in event && event.data;
    if (!data || typeof data !== "object" || !("email_id" in data))
      return c.body(null, 400);
    const message = resourceId.safeParse(data.email_id);
    if (!message.success) return c.body(null, 400);
    const tags = "tags" in data && data.tags;
    const delivery =
      tags && typeof tags === "object" && "delivery" in tags
        ? resourceId.safeParse(tags.delivery)
        : null;
    if (delivery && !delivery.success) return c.body(null, 400);
    await recordMailReceipt(
      database,
      message.data,
      delivery?.data ?? null,
      result,
    );
    return c.body(null, 204);
  });
  return app;
}
