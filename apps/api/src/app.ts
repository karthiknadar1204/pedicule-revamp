import { Hono } from "hono";
import { requestId } from "hono/request-id";
import { temporaryDatabaseError, type Database } from "@repo/db";
import type { dispatchLoop } from "./dispatch";
import {
  healthPath,
  readyPath,
  type ApiHealth,
  type ApiReadiness,
} from "@repo/contracts";

export function createLiveApp(revision: string) {
  const health: ApiHealth = { service: "api", status: "ok", revision };
  const app = new Hono();
  app.use(requestId());
  app.notFound((c) => c.json({ code: "NOT_FOUND" }, 404));
  app.onError((error, c) => {
    console.error(
      JSON.stringify({ requestId: c.get("requestId"), error: error.name }),
    );
    if (temporaryDatabaseError(error))
      return c.json({ code: "DATABASE_UNAVAILABLE" }, 503);
    return c.json({ code: "INTERNAL_ERROR" }, 500);
  });
  return app.get(healthPath, (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(health);
  });
}

export function createApp(
  revision: string,
  database: Database,
  ...dispatchers: ReturnType<typeof dispatchLoop>[]
) {
  return createLiveApp(revision).get(readyPath, async (c) => {
    c.header("Cache-Control", "no-store");
    try {
      await database.registerBuild(revision);
    } catch {
      console.warn(
        JSON.stringify({
          event: "database_unavailable",
          requestId: c.get("requestId"),
        }),
      );
      return c.json(
        {
          service: "api",
          status: "unavailable",
          dependency: "database",
        } satisfies ApiReadiness,
        503,
      );
    }
    const stalled = dispatchers.find((loop) => loop.stale());
    if (stalled)
      return c.json(
        {
          service: "api",
          status: "unavailable",
          dependency: stalled.dependency,
        } satisfies ApiReadiness,
        503,
      );
    return c.json({ service: "api", status: "ready" } satisfies ApiReadiness);
  });
}
