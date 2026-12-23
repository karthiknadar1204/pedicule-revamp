import {
  resourceId,
  siteBatch,
  siteIssue,
  siteReportWindow,
  siteRevoke,
  type CurrentUser,
  type SiteBatch,
} from "@repo/contracts";
import {
  ingestSiteEvents,
  siteEventService,
  WorkspaceError,
  type Database,
} from "@repo/db";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { cleanPath, rangeUrls, sourcesByKind } from "../collector/worker.js";
import { id, json } from "./validation";

export const batchBytes = 96 * 1024;

function validBatch(batch: SiteBatch) {
  return batch.events.every(({ kind, confidence, path, source }) => {
    if (!sourcesByKind[kind].includes(source)) return false;
    try {
      if (path !== cleanPath(path)) return false;
    } catch {
      return false;
    }
    if (kind === "referral") return confidence === "observed";
    if (confidence === "claimed") return true;
    return (
      confidence === "verified" &&
      batch.collection === "worker" &&
      Object.hasOwn(rangeUrls, source)
    );
  });
}

export function siteIngest(database: Database) {
  const api = new Hono<{ Variables: { siteKey: string } }>();
  api.onError((error, c) => {
    if (error instanceof WorkspaceError)
      return c.json({ code: error.code }, error.status);
    if (error instanceof HTTPException && error.status === 400)
      return c.json({ code: "INVALID_INPUT" }, 400);
    throw error;
  });
  api.get("/worker.js", (c) => {
    c.header("Content-Disposition", 'attachment; filename="worker.js"');
    c.header("X-Content-Type-Options", "nosniff");
    return c.body(
      Bun.file(new URL("../collector/worker.js", import.meta.url)),
      200,
      {
        "Content-Type": "text/javascript; charset=utf-8",
      },
    );
  });
  api.post(
    "/site-events",
    async (c, next) => {
      c.header("Cache-Control", "no-store");
      const key = /^Bearer (ped_site_[a-zA-Z0-9_-]{43})$/.exec(
        c.req.header("Authorization") ?? "",
      )?.[1];
      if (!key) return c.json({ code: "SITE_KEY_INVALID" }, 401);
      c.set("siteKey", key);
      return next();
    },
    bodyLimit({
      maxSize: batchBytes,
      onError: (c) => c.json({ code: "BODY_TOO_LARGE" }, 413),
    }),
    json(siteBatch),
    async (c) => {
      const batch = c.req.valid("json");
      if (!validBatch(batch)) return c.json({ code: "INVALID_INPUT" }, 400);
      return c.json(await ingestSiteEvents(database, c.var.siteKey, batch));
    },
  );
  return api;
}

export function siteEventRoutes(database: Database) {
  const api = new Hono<{
    Variables: {
      workspaceId: string;
      actor: CurrentUser;
      traffic: ReturnType<typeof siteEventService>;
    };
  }>();
  api.use(async (c, next) => {
    const projectId = id(c.req.param("projectId") ?? "", resourceId);
    c.set(
      "traffic",
      siteEventService(database, c.var.actor, c.var.workspaceId, projectId),
    );
    return next();
  });
  api.get("/", async (c) => c.json(await c.var.traffic.collectors()));
  api.post("/issue", json(siteIssue), async (c) => {
    const { hostname, collection, rotate } = c.req.valid("json");
    return c.json(await c.var.traffic.issue(hostname, collection, rotate));
  });
  api.post("/revoke", json(siteRevoke), async (c) => {
    await c.var.traffic.revoke(c.req.valid("json").hostname);
    return c.json({ ok: true });
  });
  api.post("/import", json(siteBatch), async (c) => {
    const batch = c.req.valid("json");
    if (!validBatch(batch)) return c.json({ code: "INVALID_INPUT" }, 400);
    return c.json(await c.var.traffic.importLogs(batch));
  });
  api.get("/report", async (c) => {
    const window = siteReportWindow.safeParse(c.req.query());
    if (!window.success) return c.json({ code: "INVALID_INPUT" }, 400);
    return c.json(await c.var.traffic.report(window.data));
  });
  return api;
}
