import { modelSettings } from "@repo/contracts";
import { projectModels } from "@repo/db";
import {
  checkInput,
  assessmentInput,
  assessmentApprovalInput,
  reanalysisInput,
  scheduleInput,
  scheduleAction,
  decision,
  connectionInput,
  marketInput,
  quoteInput,
  resourceId,
  rotateInput,
  verifyInput,
  versionInput,
  type CurrentUser,
} from "@repo/contracts";
import { checkService, spendingService, type Database } from "@repo/db";
import { Hono } from "hono";
import { id, json } from "./validation";

export function providerRoutes(
  database: Database,
  vaultKey: string | undefined,
) {
  type Variables = {
    actor: CurrentUser;
    workspaceId: string;
    checks: ReturnType<typeof checkService>;
    models: ReturnType<typeof projectModels>;
    spending: ReturnType<typeof spendingService>;
  };
  const api = new Hono<{ Variables: Variables }>();
  api.use(async (c, next) => {
    const projectId = id(c.req.param("projectId") ?? "", resourceId);
    c.set(
      "models",
      projectModels(database, c.var.actor, {
        workspaceId: c.var.workspaceId,
        projectId,
      }),
    );
    c.set(
      "spending",
      spendingService(
        database,
        c.var.actor,
        c.var.workspaceId,
        projectId,
        vaultKey,
      ),
    );
    c.set(
      "checks",
      checkService(
        database,
        c.var.actor,
        c.var.workspaceId,
        projectId,
        vaultKey,
      ),
    );
    return next();
  });
  api.get("/models", async (c) => c.json(await c.var.models.get()));
  api.patch("/models", json(modelSettings), async (c) =>
    c.json(await c.var.models.save(c.req.valid("json"))),
  );
  api.get("/providers", async (c) => c.json(await c.var.spending.get()));
  api.get("/targets", async (c) => c.json(await c.var.spending.targets()));
  api.patch("/targets/:id", json(marketInput), async (c) =>
    c.json(await c.var.spending.market(c.req.param("id"), c.req.valid("json"))),
  );
  api.get("/connections", async (c) =>
    c.json(await c.var.spending.credentials.list()),
  );
  api.post("/connections", json(connectionInput), async (c) =>
    c.json(await c.var.spending.credentials.add(c.req.valid("json")), 201),
  );
  api.patch("/connections/:id", json(rotateInput), async (c) =>
    c.json(
      await c.var.spending.credentials.rotate(
        id(c.req.param("id"), resourceId),
        c.req.valid("json"),
      ),
    ),
  );
  api.post("/connections/:id/verify", json(verifyInput), async (c) =>
    c.json(
      await c.var.spending.credentials.verify(
        id(c.req.param("id"), resourceId),
        c.req.valid("json"),
      ),
    ),
  );
  api.post("/connections/:id/revoke", json(versionInput), async (c) =>
    c.json(
      await c.var.spending.credentials.revoke(
        id(c.req.param("id"), resourceId),
        c.req.valid("json"),
      ),
    ),
  );
  api.post("/quotes", json(quoteInput), async (c) =>
    c.json(await c.var.spending.preview(c.req.valid("json")), 201),
  );
  api.get("/quotes/:id", async (c) =>
    c.json(await c.var.spending.quote(id(c.req.param("id"), resourceId))),
  );
  api.get("/check-settings", async (c) =>
    c.json(await c.var.checks.settings()),
  );
  api.get("/schedules", async (c) => c.json(await c.var.checks.schedules()));
  api.post("/schedules", json(scheduleInput), async (c) =>
    c.json(await c.var.checks.createSchedule(c.req.valid("json")), 201),
  );
  api.patch("/schedules/:id", json(scheduleAction), async (c) =>
    c.json(
      await c.var.checks.updateSchedule(
        id(c.req.param("id"), resourceId),
        c.req.valid("json"),
      ),
    ),
  );
  api.get("/checks/:id/progress", async (c) =>
    c.json(await c.var.checks.progress(id(c.req.param("id"), resourceId))),
  );
  api.post("/checks/:id/cancel", async (c) => {
    const scope = c.req.query("scope");
    if (scope !== undefined && scope !== "slot")
      return c.json({ code: "INVALID_INPUT" }, 400);
    return c.json(
      await c.var.checks.cancel(
        id(c.req.param("id"), resourceId),
        scope === "slot",
      ),
    );
  });
  api.post("/checks", json(checkInput), async (c) =>
    c.json(await c.var.checks.start(c.req.valid("json")), 202),
  );
  api.get("/checks", async (c) => c.json(await c.var.checks.list()));
  api.get("/checks/:id", async (c) =>
    c.json(await c.var.checks.detail(id(c.req.param("id"), resourceId))),
  );
  api.get("/checks/:id/comparison", async (c) =>
    c.json(await c.var.checks.comparison(id(c.req.param("id"), resourceId))),
  );
  api.get("/checks/:id/receipt", async (c) =>
    c.body(await c.var.checks.receipt(id(c.req.param("id"), resourceId)), 200, {
      "Content-Type": "application/json; charset=UTF-8",
      "X-Content-Type-Options": "nosniff",
    }),
  );
  api.post("/checks/:id/review", json(decision), async (c) =>
    c.json(
      await c.var.checks.review(
        id(c.req.param("id"), resourceId),
        c.req.valid("json"),
      ),
    ),
  );
  api.get("/answers/:id/analysis", async (c) =>
    c.json(
      await c.var.checks.analysis.history(id(c.req.param("id"), resourceId)),
    ),
  );
  api.post("/answers/:id/reanalyze", json(reanalysisInput), async (c) =>
    c.json(
      await c.var.checks.analysis.reanalyze(
        id(c.req.param("id"), resourceId),
        c.req.valid("json"),
      ),
      202,
    ),
  );
  api.get("/assessments", async (c) =>
    c.json(await c.var.checks.analysis.automation.overview()),
  );
  api.post("/assessments", json(assessmentApprovalInput), async (c) =>
    c.json(
      await c.var.checks.analysis.automation.approve(c.req.valid("json")),
      202,
    ),
  );
  api.post("/assessments/:id/stop", async (c) =>
    c.json(
      await c.var.checks.analysis.automation.stop(
        id(c.req.param("id"), resourceId),
      ),
    ),
  );
  api.post("/answers/:id/assess", json(assessmentInput), async (c) =>
    c.json(
      await c.var.checks.analysis.assess(
        id(c.req.param("id"), resourceId),
        c.req.valid("json"),
      ),
      202,
    ),
  );
  api.get("/answers/:id", async (c) =>
    c.json(await c.var.checks.answer(id(c.req.param("id"), resourceId))),
  );
  return api;
}
