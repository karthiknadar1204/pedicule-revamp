import { Hono } from "hono";
import {
  researchRun,
  researchSchedule,
  resourceId,
  type CurrentUser,
} from "@repo/contracts";
import { researchService, WorkspaceError, type Database } from "@repo/db";
import { id, json } from "./validation";
import type { WorkflowControl } from "./workflows";

export function researchRoutes(
  database: Database,
  vault: string | undefined,
  control: WorkflowControl | undefined,
) {
  const api = new Hono<{
    Variables: {
      actor: CurrentUser;
      workspaceId: string;
      projectId: string;
      research: ReturnType<typeof researchService>;
    };
  }>();
  api.use("*", async (c, next) => {
    const projectId = id(c.req.param("projectId") ?? "", resourceId);
    c.set("projectId", projectId);
    c.set(
      "research",
      researchService(
        database,
        c.var.actor,
        { workspaceId: c.var.workspaceId, projectId },
        vault,
      ),
    );
    return next();
  });
  async function worker(service: ReturnType<typeof researchService>) {
    await service.requireOwner();
    if (!control?.research || (await control.health()) !== "ready")
      throw new WorkspaceError(409, "WORKFLOW_UNAVAILABLE");
    return control.research;
  }
  api.get("/", async (c) => {
    const selected = c.req.query("run");
    const runId = selected === undefined ? undefined : id(selected, resourceId);
    return c.json(await c.var.research.dashboard(runId));
  });
  api.post("/run", json(researchRun), async (c) => {
    const dispatch = await worker(c.var.research);
    await c.var.research.run(c.req.valid("json"));
    await dispatch(c.var.projectId).catch(() => undefined);
    return c.json({ ok: true });
  });
  api.post("/schedule", json(researchSchedule), async (c) => {
    const input = c.req.valid("json");
    if (input.enabled) await worker(c.var.research);
    await c.var.research.schedule(input);
    return c.json({ ok: true });
  });
  return api;
}
