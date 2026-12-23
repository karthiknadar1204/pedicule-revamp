import {
  subscriptionInput,
  candidateAction,
  acceptAction,
  actionUpdate,
  claimInput,
  claimReviewInput,
  factInput,
  competitorMode,
  dashboardRecordsQuery,
  dashboardViewInput,
  evidenceQuery,
  reportGroupsQuery,
  unmeasuredPromptsQuery,
  rebuildInput,
  reportQuery,
  resourceId,
  insightReview,
  inspectSource,
  reviewSource,
  type CurrentUser,
} from "@repo/contracts";
import {
  notificationService,
  competitorService,
  actionService,
  insightService,
  investigationService,
  reportService,
  reportWorkspace,
  type Database,
} from "@repo/db";
import { Hono } from "hono";
import { id, json } from "./validation";

export function reportRoutes(
  database: Database,
  channels: { email: boolean; slack: boolean },
) {
  type Variables = {
    actor: CurrentUser;
    notifications: ReturnType<typeof notificationService>;
    actions: ReturnType<typeof actionService>;
    competitors: ReturnType<typeof competitorService>;
    insights: ReturnType<typeof insightService>;
    sources: ReturnType<typeof investigationService>;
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
    c.set(
      "competitors",
      competitorService(database, c.var.actor, workspaceId, projectId),
    );
    c.set(
      "sources",
      investigationService(database, c.var.actor, workspaceId, projectId),
    );
    c.set(
      "insights",
      insightService(database, c.var.actor, workspaceId, projectId),
    );
    c.set(
      "actions",
      actionService(database, c.var.actor, workspaceId, projectId),
    );
    c.set(
      "notifications",
      notificationService(
        database,
        c.var.actor,
        workspaceId,
        projectId,
        channels,
      ),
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
  function optional(value: string | undefined) {
    return value === undefined ? undefined : id(value, resourceId);
  }
  api.get("/notifications", async (c) =>
    c.json(
      await c.var.notifications.get(
        optional(c.req.query("report")),
        optional(c.req.query("delivery")),
      ),
    ),
  );
  api.post("/notifications/settings", json(subscriptionInput), async (c) =>
    c.json(await c.var.notifications.save(c.req.valid("json"))),
  );
  api.post("/notifications/refresh", async (c) =>
    c.json(await c.var.notifications.refresh()),
  );
  api.post("/notifications/:id/send", async (c) =>
    c.json(await c.var.notifications.send(id(c.req.param("id"), resourceId))),
  );
  api.get("/notifications/:id/csv", async (c) => {
    const key = id(c.req.param("id"), resourceId);
    const file = await c.var.notifications.csv(
      key,
      optional(c.req.query("delivery")),
    );
    c.header(
      "Content-Disposition",
      'attachment; filename="pedicule-' + key + '.csv"',
    );
    c.header("Content-Type", "text/csv; charset=utf-8");
    c.header("X-Content-Type-Options", "nosniff");
    return c.body(file);
  });
  api.get("/actions", async (c) => c.json(await c.var.actions.report()));
  api.post("/actions/:id/accept", json(acceptAction), async (c) =>
    c.json(
      await c.var.actions.accept(
        id(c.req.param("id"), resourceId),
        c.req.valid("json"),
      ),
      201,
    ),
  );
  api.post("/actions/:id", json(actionUpdate), async (c) =>
    c.json(
      await c.var.actions.update(
        id(c.req.param("id"), resourceId),
        c.req.valid("json"),
      ),
    ),
  );
  api.get("/insights", async (c) => c.json(await c.var.insights.report()));
  api.post("/insights/refresh", async (c) =>
    c.json(await c.var.insights.refresh()),
  );
  api.post("/insights/:id/review", json(insightReview), async (c) =>
    c.json(
      await c.var.insights.review(
        id(c.req.param("id"), resourceId),
        c.req.valid("json"),
      ),
    ),
  );
  api.get("/status", async (c) => c.json(await c.var.reports.status()));
  api.get("/views", async (c) => c.json(await c.var.reports.views()));
  api.post("/views", json(dashboardViewInput), async (c) =>
    c.json(await c.var.reports.saveView(c.req.valid("json")), 201),
  );
  api.delete("/views/:id", async (c) => {
    await c.var.reports.deleteView(id(c.req.param("id"), resourceId));
    return c.body(null, 204);
  });
  api.get("/:id/sources", async (c) =>
    c.json(await c.var.sources.get(id(c.req.param("id"), resourceId))),
  );
  api.post("/:id/sources/inspect", json(inspectSource), async (c) =>
    c.json(
      await c.var.sources.inspect(
        id(c.req.param("id"), resourceId),
        c.req.valid("json"),
      ),
      202,
    ),
  );
  api.post("/:id/sources/review", json(reviewSource), async (c) =>
    c.json(
      await c.var.sources.review(
        id(c.req.param("id"), resourceId),
        c.req.valid("json"),
      ),
      201,
    ),
  );
  api.get("/:id/competitors", async (c) => {
    const mode = competitorMode.safeParse(c.req.query("mode") ?? "original");
    if (!mode.success) return c.json({ code: "INVALID_INPUT" }, 400);
    return c.json(
      await c.var.competitors.report(
        id(c.req.param("id"), resourceId),
        mode.data,
      ),
    );
  });
  api.post("/:id/competitors/candidates", json(candidateAction), async (c) => {
    await c.var.competitors.candidates(
      id(c.req.param("id"), resourceId),
      c.req.valid("json"),
    );
    return c.json({ ok: true });
  });
  api.post("/:id/competitors/claims", json(claimInput), async (c) => {
    await c.var.competitors.claims(
      id(c.req.param("id"), resourceId),
      c.req.valid("json"),
    );
    return c.json({ ok: true });
  });
  api.post("/:id/competitors/facts", json(factInput), async (c) => {
    await c.var.competitors.facts(
      id(c.req.param("id"), resourceId),
      c.req.valid("json"),
    );
    return c.json({ ok: true });
  });
  api.post("/:id/competitors/reviews", json(claimReviewInput), async (c) => {
    await c.var.competitors.reviews(
      id(c.req.param("id"), resourceId),
      c.req.valid("json"),
    );
    return c.json({ ok: true });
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
