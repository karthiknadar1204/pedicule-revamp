import {
  acceptInput,
  challengeInput,
  domainInput,
  profileInput,
  invitationInput,
  memberAccess,
  memberId,
  namedResource,
  projectUpdate,
  resourceId,
  summaryInput,
  transferInput,
  type CurrentUser,
} from "@repo/contracts";
import {
  WorkspaceError,
  DuplicateDomain,
  siteService,
  taskService,
  workspaceService,
  type Database,
} from "@repo/db";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { validator } from "hono/validator";

type Variables = {
  actor: CurrentUser;
  summaries: ReturnType<typeof taskService>;
  service: ReturnType<typeof workspaceService>;
  workspaceId: string;
};

function json<T>(schema: {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}) {
  return validator("json", (value, c) => {
    const result = schema.safeParse(value);
    return result.success
      ? result.data
      : c.json({ code: "INVALID_INPUT" }, 400);
  });
}

function id(value: string, schema: typeof resourceId | typeof memberId) {
  const result = schema.safeParse(value);
  if (!result.success) throw new HTTPException(404);
  return result.data;
}

export function workspaceRoutes(database: Database) {
  const api = new Hono<{ Variables: Variables }>();

  api.onError((error, c) => {
    if (error instanceof DuplicateDomain)
      return c.json({ code: error.code, projectId: error.projectId }, 409);
    if (error instanceof WorkspaceError)
      return c.json({ code: error.code }, error.status);
    if (error instanceof HTTPException && error.status === 404)
      return c.notFound();
    if (error instanceof HTTPException && error.status === 400)
      return c.json({ code: "INVALID_INPUT" }, 400);
    throw error;
  });
  api.use(
    bodyLimit({
      maxSize: 32 * 1024,
      onError: (c) => c.json({ code: "BODY_TOO_LARGE" }, 413),
    }),
  );
  api.use(async (c, next) => {
    c.set("summaries", taskService(database, c.var.actor));
    c.set("service", workspaceService(database, c.var.actor));
    return next();
  });

  api.get("/workspaces", async (c) =>
    c.json(await c.var.service.listWorkspaces()),
  );
  api.post("/workspaces", json(namedResource), async (c) =>
    c.json(await c.var.service.createWorkspace(c.req.valid("json").name), 201),
  );
  api.post("/invitations/accept", json(acceptInput), async (c) =>
    c.json(await c.var.service.accept(c.req.valid("json").token)),
  );

  api.get("/tasks/:id", async (c) =>
    c.json(await c.var.summaries.get(id(c.req.param("id"), resourceId))),
  );
  api.delete("/tasks/:id", async (c) =>
    c.json(await c.var.summaries.cancel(id(c.req.param("id"), resourceId))),
  );

  const workspace = api.basePath("/workspaces/:workspaceId");
  workspace.use(async (c, next) => {
    c.set("workspaceId", id(c.req.param("workspaceId"), resourceId));
    return next();
  });
  workspace.get("/projects", async (c) =>
    c.json(await c.var.service.listProjects(c.var.workspaceId)),
  );
  workspace.post("/projects", json(namedResource), async (c) =>
    c.json(
      await c.var.service.createProject(
        c.var.workspaceId,
        c.req.valid("json").name,
      ),
      201,
    ),
  );
  workspace.get("/projects/:projectId", async (c) =>
    c.json(
      await c.var.service.getProject(
        c.var.workspaceId,
        id(c.req.param("projectId"), resourceId),
      ),
    ),
  );
  workspace.patch("/projects/:projectId", json(projectUpdate), async (c) =>
    c.json(
      await c.var.service.updateProject(
        c.var.workspaceId,
        id(c.req.param("projectId"), resourceId),
        c.req.valid("json"),
      ),
    ),
  );

  const summaries = "/projects/:projectId/summaries";
  workspace.get(summaries, async (c) =>
    c.json(
      await c.var.summaries.latest(
        c.var.workspaceId,
        id(c.req.param("projectId"), resourceId),
      ),
    ),
  );
  workspace.post(summaries, json(summaryInput), async (c) =>
    c.json(
      await c.var.summaries.submit(
        c.var.workspaceId,
        id(c.req.param("projectId"), resourceId),
        c.req.valid("json"),
      ),
      202,
    ),
  );

  function sites(variables: Variables, projectId: string) {
    return siteService(
      database,
      variables.actor,
      variables.workspaceId,
      id(projectId, resourceId),
    );
  }
  workspace.get("/projects/:projectId/site-profile", async (c) =>
    c.json(await sites(c.var, c.req.param("projectId")).get()),
  );
  workspace.get("/projects/:projectId/domains", async (c) =>
    c.json((await sites(c.var, c.req.param("projectId")).get())?.domains ?? []),
  );
  workspace.post("/projects/:projectId/domains", json(domainInput), async (c) =>
    c.json(
      await sites(c.var, c.req.param("projectId")).add(c.req.valid("json")),
      202,
    ),
  );
  workspace.patch(
    "/projects/:projectId/site-profile",
    json(profileInput),
    async (c) =>
      c.json(
        await sites(c.var, c.req.param("projectId")).save(c.req.valid("json")),
      ),
  );
  workspace.post("/projects/:projectId/site-reads", async (c) =>
    c.json(await sites(c.var, c.req.param("projectId")).request(null), 202),
  );
  workspace.post(
    "/projects/:projectId/verification-challenges",
    json(challengeInput),
    async (c) =>
      c.json(
        await sites(c.var, c.req.param("projectId")).issue(c.req.valid("json")),
        201,
      ),
  );
  workspace.post(
    "/projects/:projectId/verification-challenges/:id/check",
    async (c) =>
      c.json(
        await sites(c.var, c.req.param("projectId")).request(
          id(c.req.param("id"), resourceId),
        ),
        202,
      ),
  );

  workspace.get("/members", async (c) =>
    c.json(await c.var.service.listMembers(c.var.workspaceId)),
  );
  workspace.patch("/members/:userId", json(memberAccess), async (c) =>
    c.json(
      await c.var.service.updateMember(
        c.var.workspaceId,
        id(c.req.param("userId"), memberId),
        c.req.valid("json"),
      ),
    ),
  );
  workspace.delete("/members/:userId", async (c) =>
    c.json(
      await c.var.service.removeMember(
        c.var.workspaceId,
        id(c.req.param("userId"), memberId),
      ),
    ),
  );
  workspace.post("/transfer", json(transferInput), async (c) =>
    c.json(
      await c.var.service.transfer(
        c.var.workspaceId,
        c.req.valid("json").userId,
      ),
    ),
  );

  workspace.get("/invitations", async (c) =>
    c.json(await c.var.service.listInvitations(c.var.workspaceId)),
  );
  workspace.post("/invitations", json(invitationInput), async (c) =>
    c.json(
      await c.var.service.invite(c.var.workspaceId, c.req.valid("json")),
      201,
    ),
  );
  workspace.delete("/invitations/:invitationId", async (c) =>
    c.json(
      await c.var.service.revokeInvitation(
        c.var.workspaceId,
        id(c.req.param("invitationId"), resourceId),
      ),
    ),
  );
  workspace.get("/activity", async (c) =>
    c.json(await c.var.service.activity(c.var.workspaceId)),
  );

  return api;
}
