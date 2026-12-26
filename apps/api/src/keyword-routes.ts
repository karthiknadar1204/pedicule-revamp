import { Hono } from "hono";
import { z } from "zod/mini";
import {
  keywordMarket,
  keywordQuote,
  keywordRequest,
  keywordResolve,
  keywordSchedule,
  keywordSuggest,
  keywordTrack,
  resourceId,
  type CurrentUser,
} from "@repo/contracts";
import { keywordService, WorkspaceError, type Database } from "@repo/db";
import * as provider from "worker/keywords";
import { id, json } from "./validation";
import type { WorkflowControl } from "./workflows";

export function keywordRoutes(
  database: Database,
  vault: string | undefined,
  control: WorkflowControl | undefined,
) {
  const api = new Hono<{
    Variables: {
      actor: CurrentUser;
      workspaceId: string;
      projectId: string;
      keywords: ReturnType<typeof keywordService>;
    };
  }>();
  api.use("*", async (c, next) => {
    const projectId = id(c.req.param("projectId") ?? "", resourceId);
    c.set("projectId", projectId);
    c.set(
      "keywords",
      keywordService(
        database,
        c.var.actor,
        { workspaceId: c.var.workspaceId, projectId },
        vault,
        provider,
      ),
    );
    return next();
  });
  const requireWorker = async () => {
    if (!control?.keywords || (await control.health()) !== "ready")
      throw new WorkspaceError(409, "WORKFLOW_UNAVAILABLE");
  };
  const notify = (projectId: string, receiptId?: string) =>
    control?.keywords?.(projectId, receiptId).catch(() => undefined);
  api.get("/", async (c) => {
    const query = c.req.query();
    if (!Object.keys(query).length)
      return c.json(await c.var.keywords.dashboard(null));
    const market = keywordMarket.safeParse(query);
    if (!market.success) return c.json({ code: "INVALID_INPUT" }, 400);
    return c.json(await c.var.keywords.dashboard(market.data));
  });
  api.post("/quote", json(keywordRequest), async (c) =>
    c.json(await c.var.keywords.quote(c.req.valid("json"))),
  );
  api.post("/run", json(z.strictObject({ quote: keywordQuote })), async (c) => {
    const { quote } = c.req.valid("json");
    if (!quote.cached) await requireWorker();
    await c.var.keywords.run(quote);
    if (!quote.cached) await notify(c.var.projectId);
    return c.json({ ok: true });
  });
  api.post("/schedule", json(keywordSchedule), async (c) => {
    const input = c.req.valid("json");
    if (input.enabled) await requireWorker();
    await c.var.keywords.schedule(input);
    return c.json({ ok: true });
  });
  api.post("/track", json(keywordTrack), async (c) => {
    await c.var.keywords.track(c.req.valid("json"));
    return c.json({ ok: true });
  });
  api.post("/collect", json(z.strictObject({ id: resourceId })), async (c) => {
    await requireWorker();
    const { id } = c.req.valid("json");
    await c.var.keywords.collect(id);
    await notify(c.var.projectId, id);
    return c.json({ ok: true });
  });
  api.post("/resolve", json(keywordResolve), async (c) => {
    const { id, providerId } = c.req.valid("json");
    await c.var.keywords.resolve(id, providerId);
    if (providerId) await notify(c.var.projectId);
    return c.json({ ok: true });
  });
  api.post("/suggest", json(keywordSuggest), async (c) =>
    c.json(await c.var.keywords.suggest(c.req.valid("json"))),
  );
  api.post("/balance", json(z.strictObject({})), async (c) => {
    await c.var.keywords.balance();
    return c.json({ ok: true });
  });
  return api;
}
