import {
  evidenceQuery,
  rebuildInput,
  reportQuery,
  resourceId,
  type CurrentUser,
} from "@repo/contracts";
import { reportService, reportWorkspace, type Database } from "@repo/db";
import { Hono } from "hono";
import { id, json } from "./validation";

export function reportRoutes(database: Database) {
  type Variables = {
    actor: CurrentUser;
    reports: ReturnType<typeof reportService>;
  };
  const api = new Hono<{ Variables: Variables }>();
  api.use(async (c, next) => {
    const projectId = id(c.req.param("projectId") ?? "", resourceId);
    const workspace = c.req.param("workspaceId");
    const workspaceId = workspace
      ? id(workspace, resourceId)
      : await reportWorkspace(database, c.var.actor, projectId);
    c.set(
      "reports",
      reportService(database, c.var.actor, workspaceId, projectId),
    );
    c.header("Cache-Control", "private, no-store");
    await next();
  });
  api.get("/", async (c) => {
    const params = c.req.query();
    if (params.snapshotId && Object.keys(params).length === 1)
      return c.json(await c.var.reports.get(id(params.snapshotId, resourceId)));
    const result = reportQuery.safeParse(params);
    if (!result.success) return c.json({ code: "INVALID_INPUT" }, 400);
    return c.json(await c.var.reports.report(result.data));
  });
  api.get("/:id/evidence", async (c) => {
    const query = evidenceQuery.safeParse(c.req.query());
    if (!query.success) return c.json({ code: "INVALID_INPUT" }, 400);
    const { metric, period, offset = 0, limit = 50 } = query.data;
    return c.json(
      await c.var.reports.evidence(id(c.req.param("id"), resourceId), {
        metric,
        period,
        offset,
        limit,
      }),
    );
  });
  api.post("/rebuild", json(rebuildInput), async (c) =>
    c.json(await c.var.reports.rebuild(c.req.valid("json"))),
  );
  return api;
}
