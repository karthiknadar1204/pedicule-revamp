import { Hono } from "hono";
import {
  articleCommand,
  contentCommand,
  resourceId,
  type CurrentUser,
} from "@repo/contracts";
import {
  articleService,
  contentService,
  WorkspaceError,
  type Database,
} from "@repo/db";
import { id, json } from "./validation";
import type { WorkflowControl } from "./workflows";

export function contentRoutes(
  database: Database,
  vault: string | undefined,
  control: WorkflowControl | undefined,
) {
  const api = new Hono<{
    Variables: {
      actor: CurrentUser;
      workspaceId: string;
      projectId: string;
      articles: ReturnType<typeof articleService>;
      content: ReturnType<typeof contentService>;
    };
  }>();
  api.use("*", async (c, next) => {
    const projectId = id(c.req.param("projectId") ?? "", resourceId);
    c.set("projectId", projectId);
    c.set(
      "content",
      contentService(
        database,
        c.var.actor,
        { workspaceId: c.var.workspaceId, projectId },
        vault,
      ),
    );
    c.set(
      "articles",
      articleService(
        database,
        c.var.actor,
        { workspaceId: c.var.workspaceId, projectId },
        vault,
      ),
    );
    return next();
  });
  api.get("/articles", async (c) => c.json(await c.var.articles.dashboard()));
  api.get("/articles/:id", async (c) =>
    c.json(await c.var.articles.detail(id(c.req.param("id"), resourceId))),
  );
  api.post("/articles", json(articleCommand), async (c) => {
    const input = c.req.valid("json");
    if (
      ["start", "resume", "verify"].includes(input.action) &&
      (!control?.article || (await control.health()) !== "ready")
    )
      throw new WorkspaceError(409, "WORKFLOW_UNAVAILABLE");
    const state = await c.var.articles.change(input);
    if (["start", "resume", "verify"].includes(input.action))
      await control?.article?.(c.var.projectId).catch(() => undefined);
    return c.json(state);
  });
  api.get("/", async (c) => c.json(await c.var.content.dashboard()));
  api.post("/", json(contentCommand), async (c) => {
    const input = c.req.valid("json");
    const needsWorker =
      ["suggest", "check", "retry"].includes(input.action) ||
      (input.action === "settings" && (input.enabled || input.refill));
    if (
      needsWorker &&
      (!control?.content || (await control.health()) !== "ready")
    )
      throw new WorkspaceError(409, "WORKFLOW_UNAVAILABLE");
    const state = await c.var.content.change(input);
    if (state.schedule.nextCheck)
      await control?.content?.(c.var.projectId).catch(() => undefined);
    return c.json(state);
  });
  return api;
}
