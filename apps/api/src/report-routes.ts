import {
  dashboardRecordsQuery,
  dashboardViewInput,
  evidenceQuery,
  reportGroupsQuery,
  unmeasuredPromptsQuery,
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
  api.get("/status", async (c) => c.json(await c.var.reports.status()));
  api.get("/views", async (c) => c.json(await c.var.reports.views()));
  api.post("/views", json(dashboardViewInput), async (c) =>
    c.json(await c.var.reports.saveView(c.req.valid("json")), 201),
  );
  api.delete("/views/:id", async (c) => {
    await c.var.reports.deleteView(id(c.req.param("id"), resourceId));
    return c.body(null, 204);
  });
  api.get("/:id/groups", async (c) => {
    const query = reportGroupsQuery.safeParse(c.req.query());
    if (!query.success) return c.json({ code: "INVALID_INPUT" }, 400);
    return c.json(
      await c.var.reports.groups(id(c.req.param("id"), resourceId), query.data),
    );
  });
  api.get("/:id/records", async (c) => {
    const query = dashboardRecordsQuery.safeParse(c.req.query());
    if (!query.success) return c.json({ code: "INVALID_INPUT" }, 400);
    return c.json(
      await c.var.reports.records(
        id(c.req.param("id"), resourceId),
        query.data,
      ),
    );
  });
  api.get("/:id/unmeasured", async (c) => {
    const query = unmeasuredPromptsQuery.safeParse(c.req.query());
    if (!query.success) return c.json({ code: "INVALID_INPUT" }, 400);
    return c.json(
      await c.var.reports.unmeasured(
        id(c.req.param("id"), resourceId),
        query.data,
      ),
    );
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
