import { Hono } from "hono";
import { requestId } from "hono/request-id";
import { healthPath, type ApiHealth } from "@repo/contracts";

export function createApp(revision: string) {
  const health: ApiHealth = { service: "api", status: "ok", revision };
  const app = new Hono();
  app.use(requestId());
  app.notFound((c) => c.json({ code: "NOT_FOUND" }, 404));
  app.onError((error, c) => {
    console.error(
      JSON.stringify({ requestId: c.get("requestId"), error: error.name }),
    );
    return c.json({ code: "INTERNAL_ERROR" }, 500);
  });
  return app.get(healthPath, (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(health);
  });
}
