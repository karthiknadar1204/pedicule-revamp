import {
  agentStore,
  spendingService,
  workspaceService,
  WorkspaceError,
  type Database,
} from "@repo/db";
import { type CurrentUser } from "@repo/contracts";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { agentScopes } from "./agent-oauth";
import type { Identity } from "./google-routes";
import { json } from "./validation";

const project = z.strictObject({ workspaceId: z.uuid(), projectId: z.uuid() });
const decision = z.strictObject({
  request: z.uuid(),
  allow: z.boolean(),
  workspaceId: z.uuid().nullable(),
  projectId: z.uuid().nullable(),
  scopes: z.array(z.enum(agentScopes)).max(agentScopes.length),
});
async function ownedProjects(database: Database, actor: CurrentUser) {
  const service = workspaceService(database, actor);
  const owned = (await service.listWorkspaces()).filter(
    (w) => w.role === "owner",
  );
  return (
    await Promise.all(
      owned.map(async (w) =>
        (await service.listProjects(w.id)).map((p) => ({
          workspaceId: w.id,
          workspaceName: w.name,
          projectId: p.id,
          projectName: p.name,
        })),
      ),
    )
  ).flat();
}
export function agentConsent(database: Database, vaultKey: string | undefined) {
  const routes = new Hono<{ Variables: Identity }>();
  const store = agentStore(database);
  routes.use(
    bodyLimit({
      maxSize: 4096,
      onError: (c) => c.json({ code: "PAYLOAD_TOO_LARGE" }, 413),
    }),
  );
  routes.onError((error, c) => {
    if (error instanceof WorkspaceError)
      return c.json({ code: error.code }, error.status);
    if (error instanceof z.ZodError)
      return c.json({ code: "INVALID_INPUT" }, 400);
    throw error;
  });
  routes.get("/", async (c) =>
    c.json(await store.settings(c.var.actor, project.parse(c.req.query()))),
  );
  routes.post("/revoke", json(project.extend({ id: z.uuid() })), async (c) => {
    const data = c.req.valid("json");
    return c.json(await store.revoke(c.var.actor, data, data.id));
  });
  routes.get("/consent", async (c) => {
    const id = z.uuid().parse(c.req.query("request"));
    const actor = c.var.actor;
    const pending = await store.consent(id);
    const projects = await ownedProjects(database, actor);
    if (pending) {
      const { resource, scopes, redirectUri } = pending.request;
      return c.json({
        kind: "access",
        clientName: pending.clientName,
        resource,
        scopes,
        redirectUri,
        projects,
      });
    }
    const { clientName, input, workspaceId, projectId } =
      await store.pendingCheck(actor, id);
    const current = projects.find(
      (p) => p.projectId === projectId && p.workspaceId === workspaceId,
    );
    if (!current) throw new WorkspaceError(403, "FORBIDDEN");
    const quote = await spendingService(
      database,
      actor,
      workspaceId,
      projectId,
      vaultKey,
    ).quote(input.quoteId);
    return c.json({ kind: "check", clientName, ...current, quote });
  });
  routes.post("/consent", json(decision), async (c) => {
    const actor = c.var.actor;
    const { request, workspaceId, projectId, scopes, allow } =
      c.req.valid("json");
    if (await store.consent(request)) {
      const selection = allow
        ? { ...project.parse({ workspaceId, projectId }), scopes }
        : null;
      return c.json(await store.decide(actor, request, selection));
    }
    const pending = await store.pendingCheck(actor, request);
    if (
      allow &&
      (pending.workspaceId !== workspaceId || pending.projectId !== projectId)
    )
      throw new WorkspaceError(403, "FORBIDDEN");
    return c.json(await store.decideCheck(actor, request, allow));
  });
  return routes;
}
