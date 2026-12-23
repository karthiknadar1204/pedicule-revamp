import {
  acceptInput,
  activitySearch,
  challengeInput,
  keywordCountry,
  queueUpdate,
  analysisUpdate,
  writingUpdate,
  keywordRequest,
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
  keywordResearchService,
  discoverOpportunities,
  contentQueueService,
  analysisService,
  writingService,
  siteService,
  crawlService,
  taskService,
  workspaceService,
  type Database,
} from "@repo/db";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { id, json } from "./validation";
import { batchBytes, siteEventRoutes } from "./site-event-routes";
import { googleRoutes, type Reporting } from "./google-routes";
import { reportRoutes } from "./report-routes";
import { providerRoutes } from "./provider-routes";
import { libraryRoutes } from "./library-routes";

type Variables = {
  actor: CurrentUser;
  summaries: ReturnType<typeof taskService>;
  service: ReturnType<typeof workspaceService>;
  workspaceId: string;
};

export function workspaceRoutes(
  database: Database,
  vaultKey: string | undefined,
  suppliers: readonly string[],
  credentials: Reporting,
  channels: { email: boolean; slack: boolean },
) {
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
  const limit = (maxSize: number) =>
    bodyLimit({
      maxSize,
      onError: (c) => c.json({ code: "BODY_TOO_LARGE" }, 413),
    });
  const ordinary = limit(32 * 1024);
  const csv = limit(3 * 1024 * 1024);
  const events = limit(batchBytes);
  api.use((c, next) => {
    if (c.req.path.endsWith("/prompts/import")) return csv(c, next);
    if (c.req.path.endsWith("/site-events/import")) return events(c, next);
    return ordinary(c, next);
  });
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

  const reports = reportRoutes(database, channels);
  api.route("/projects/:projectId/reports", reports);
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
  const crawlPath = "/projects/:projectId/site/crawl";
  workspace.get(crawlPath, async (c) =>
    c.json(
      await crawlService(
        database,
        c.var.actor,
        c.var.workspaceId,
        id(c.req.param("projectId"), resourceId),
      ).get(),
    ),
  );
  workspace.post(crawlPath, async (c) =>
    c.json(
      await crawlService(
        database,
        c.var.actor,
        c.var.workspaceId,
        id(c.req.param("projectId"), resourceId),
      ).start(),
      202,
    ),
  );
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
  workspace.get("/activity/search", async (c) => {
    const filters = activitySearch.safeParse(c.req.query());
    if (!filters.success) return c.json({ code: "INVALID_INPUT" }, 400);
    return c.json(
      await c.var.service.searchActivity(c.var.workspaceId, filters.data),
    );
  });
  workspace.get("/activity", async (c) =>
    c.json(await c.var.service.activity(c.var.workspaceId)),
  );

  function research({ actor, workspaceId }: Variables, projectId: string) {
    return keywordResearchService(
      database,
      actor,
      { workspaceId, projectId: id(projectId, resourceId) },
      vaultKey,
    );
  }
  function queue({ actor, workspaceId }: Variables, projectId: string) {
    return contentQueueService(
      database,
      actor,
      workspaceId,
      id(projectId, resourceId),
    );
  }
  workspace.get("/projects/:projectId/content/queue", async (c) =>
    c.json(await queue(c.var, c.req.param("projectId")).report()),
  );
  workspace.get("/projects/:projectId/content/queue/:briefId", async (c) =>
    c.json(
      await queue(c.var, c.req.param("projectId")).brief(
        id(c.req.param("briefId"), resourceId),
      ),
    ),
  );
  workspace.post(
    "/projects/:projectId/content/queue",
    json(queueUpdate),
    async (c) =>
      c.json(
        await queue(c.var, c.req.param("projectId")).update(
          c.req.valid("json"),
        ),
      ),
  );
  function analysis({ actor, workspaceId }: Variables, projectId: string) {
    return analysisService(
      database,
      actor,
      workspaceId,
      id(projectId, resourceId),
      suppliers.includes("openai"),
    );
  }
  workspace.get("/projects/:projectId/content/intelligence", async (c) =>
    c.json(await analysis(c.var, c.req.param("projectId")).get()),
  );
  workspace.post(
    "/projects/:projectId/content/intelligence",
    json(analysisUpdate),
    async (c) =>
      c.json(
        await analysis(c.var, c.req.param("projectId")).update(
          c.req.valid("json"),
        ),
      ),
  );
  function writing({ actor, workspaceId }: Variables, projectId: string) {
    return writingService(
      database,
      actor,
      workspaceId,
      id(projectId, resourceId),
      suppliers.includes("openai"),
    );
  }
  workspace.get("/projects/:projectId/content/writing", async (c) =>
    c.json(await writing(c.var, c.req.param("projectId")).report()),
  );
  workspace.post(
    "/projects/:projectId/content/writing",
    json(writingUpdate),
    async (c) =>
      c.json(
        await writing(c.var, c.req.param("projectId")).update(
          c.req.valid("json"),
        ),
      ),
  );
  workspace.get("/projects/:projectId/opportunities", async (c) => {
    const country = keywordCountry.safeParse(c.req.query("country") ?? "US");
    if (!country.success) return c.json({ code: "INVALID_INPUT" }, 400);
    return c.json(
      await discoverOpportunities(database, c.var.actor, {
        workspaceId: c.var.workspaceId,
        projectId: id(c.req.param("projectId"), resourceId),
        country: country.data,
      }),
    );
  });
  workspace.get("/projects/:projectId/keywords", async (c) => {
    const country = keywordCountry.safeParse(c.req.query("country") ?? "US");
    if (!country.success) return c.json({ code: "INVALID_INPUT" }, 400);
    return c.json(
      await research(c.var, c.req.param("projectId")).report(country.data),
    );
  });
  workspace.post(
    "/projects/:projectId/keywords",
    json(keywordRequest),
    async (c) => {
      const request = c.req.valid("json");
      return c.json(
        await research(c.var, c.req.param("projectId")).report(
          request.country,
          request,
        ),
      );
    },
  );

  workspace.route(
    "/projects/:projectId",
    googleRoutes(database, vaultKey, credentials),
  );
  workspace.route(
    "/projects/:projectId/site-events",
    siteEventRoutes(database),
  );
  workspace.route("/projects/:projectId/reports", reports);
  workspace.route("/projects/:projectId", libraryRoutes(database));
  workspace.route(
    "/projects/:projectId",
    providerRoutes(database, vaultKey, suppliers),
  );
  return api;
}
