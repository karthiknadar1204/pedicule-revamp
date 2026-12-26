import { Hono } from "hono";
import { z } from "zod/mini";
import {
  inventoryAction,
  inventoryEdit,
  reconcileWorkflow,
  resourceId,
  type CurrentUser,
} from "@repo/contracts";
import { inventoryService, type Database } from "@repo/db";
import { id, json } from "./validation";
import type { WorkflowControl } from "./workflows";
import { captureSite } from "./site-preview";

const generate = z.strictObject({
  id: resourceId,
  responseId: z.optional(reconcileWorkflow.shape.responseId),
});
export function inventoryRoutes(
  database: Database,
  control: WorkflowControl | undefined,
) {
  type Variables = {
    actor: CurrentUser;
    workspaceId: string;
    projectId: string;
    inventory: ReturnType<typeof inventoryService>;
  };
  const api = new Hono<{ Variables: Variables }>();
  api.use(async (c, next) => {
    const projectId = id(c.req.param("projectId") ?? "", resourceId);
    c.set("projectId", projectId);
    c.set(
      "inventory",
      inventoryService(database, c.var.actor, {
        projectId,
        workspaceId: c.var.workspaceId,
      }),
    );
    return next();
  });
  const health = () => control?.inventory?.health() ?? control?.health();
  const deferred = () =>
    console.warn(JSON.stringify({ event: "inventory_delivery_deferred" }));
  function dispatch({ workspaceId, projectId }: Variables) {
    void control?.inventory?.start(workspaceId, projectId).catch(deferred);
  }
  api.get("/", async (c) => {
    const inventory = await c.var.inventory.get();
    return c.json({
      inventory,
      service: (await health()) ?? "disabled",
    });
  });
  api.post("/", json(z.strictObject({})), async (c) => {
    if ((await health()) !== "ready")
      return c.json({ code: "WORKFLOW_UNAVAILABLE" }, 503);
    const queued = await c.var.inventory.start();
    dispatch(c.var);
    return c.json(queued, 202);
  });
  api.post("/cancel", json(inventoryAction), async (c) => {
    const result = await c.var.inventory.cancel(c.req.valid("json").id);
    void control?.inventory?.cancel(result.id).catch(deferred);
    return c.json(result);
  });
  api.post("/profile", json(generate), async (c) => {
    if ((await health()) !== "ready")
      return c.json({ code: "WORKFLOW_UNAVAILABLE" }, 503);
    const { id, responseId } = c.req.valid("json");
    const queued = await c.var.inventory.generate(id, responseId);
    dispatch(c.var);
    return c.json(queued, 202);
  });
  api.patch("/profile", json(inventoryEdit), async (c) => {
    const { id, profile } = c.req.valid("json");
    return c.json(await c.var.inventory.edit(id, profile));
  });
  api.get("/preview", async (c) => {
    const data = await c.var.inventory.preview(
      id(c.req.query("id") ?? "", resourceId),
      c.req.query("url") ?? "",
    );
    const image =
      data.image ??
      (await captureSite(data.site, data.url, data.exclusions))?.image;
    if (!image) return c.json({ code: "PREVIEW_UNAVAILABLE" }, 503);
    return new Response(Buffer.from(image, "base64"), {
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
  return api;
}
