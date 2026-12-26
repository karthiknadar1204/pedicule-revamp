import { setupRoutes } from "./setup-routes";
import { setupGithub, type SetupGithub } from "./setup-github";
import { qualificationRoutes } from "./qualification-routes";
import type { WorkflowControl } from "./workflows";
import { agentConsent } from "./agent-consent";
import { agentOAuth } from "./agent-oauth";
import { agentAPI } from "./agent-api";
import { mePath, operationWindow } from "@repo/contracts";
import {
  setupService,
  operatorService,
  WorkspaceError,
  type Database,
  type SlackConfig,
} from "@repo/db";
import { Hono, type MiddlewareHandler } from "hono";
import { googleConsent, type Identity, type Reporting } from "./google-routes";
import type { createAuth } from "./auth";
import { slackConsent } from "./slack-routes";
import { workspaceRoutes } from "./workspace-routes";

export function authRoutes(
  auth: ReturnType<typeof createAuth>,
  database: Database,
  vaultKey?: string,
  credentials?: Reporting,
  slack?: SlackConfig | null,
  channels?: { email: boolean; slack: boolean },
  workflows?: WorkflowControl,
  githubAdapter?: SetupGithub,
) {
  const routes = new Hono<{ Variables: Identity }>();

  routes.use(async (c, next) => {
    await next();
    c.header("Cache-Control", "private, no-store");
    c.header("Vary", "Cookie", { append: true });
  });

  routes.all("/api/auth/*", (c) => {
    const { method, path, raw } = c.req;
    if (method === "GET" && path === "/api/auth/callback/google") {
      return auth.handler(raw);
    }
    if (
      method !== "POST" ||
      !["/api/auth/sign-in/social", "/api/auth/sign-out"].includes(path)
    ) {
      return c.notFound();
    }
    if (c.req.header("Origin") !== auth.options.baseURL) {
      return c.json({ code: "INVALID_ORIGIN" }, 403);
    }
    return auth.handler(raw);
  });

  const protect: MiddlewareHandler<{ Variables: Identity }> = async (
    c,
    next,
  ) => {
    const session = await auth.api.getSession({
      headers: c.req.raw.headers,
      query: { disableRefresh: true },
    });
    if (
      !session &&
      c.req.method === "GET" &&
      ["/api/v1/github/callback", "/api/v1/github/installed"].includes(
        c.req.path,
      )
    ) {
      c.header("Referrer-Policy", "no-referrer");
      return c.redirect(auth.options.baseURL + "/start?github=error", 303);
    }
    if (!session) return c.json({ code: "UNAUTHORIZED" }, 401);
    if (!session.user.emailVerified)
      return c.json({ code: "UNVERIFIED_EMAIL" }, 403);
    const { method } = c.req;
    const write = method !== "GET" && method !== "HEAD";
    if (write && c.req.header("Origin") !== auth.options.baseURL) {
      return c.json({ code: "INVALID_ORIGIN" }, 403);
    }
    const mediaType = c.req
      .header("Content-Type")
      ?.split(";", 1)[0]
      ?.trim()
      .toLowerCase();
    if (write && method !== "DELETE" && mediaType !== "application/json") {
      return c.json({ code: "JSON_REQUIRED" }, 415);
    }
    const { id, name, email } = session.user;
    c.set("actor", { id, name, email });
    c.set("sessionId", session.session.id);
    return next();
  };
  routes.route("/", agentOAuth(database, auth.options.baseURL));
  routes.route(
    "/",
    agentAPI(database, auth.options.baseURL, vaultKey, workflows),
  );
  const github =
    githubAdapter ??
    setupGithub(
      auth.options.baseURL,
      process.env,
      async (actor, scope, installations) => {
        const service = setupService(database, actor, scope);
        const { setup } = await service.current();
        const repository = setup.repository;
        if (!repository || !installations.has(repository.installationId))
          return;
        const queued = await service.githubEvent(
          repository.installationId,
          { action: "added", removed: [] },
          repository,
        );
        if (queued)
          await workflows
            ?.setup?.(scope.projectId)
            .catch(() =>
              console.warn(JSON.stringify({ event: "setup_dispatch_pending" })),
            );
      },
    );
  routes.route(
    "/api/v1/qualification",
    qualificationRoutes(auth.options.secret, auth.options.baseURL),
  );
  routes.use("/api/v1/*", protect);
  routes.route("/api/v1", github.routes);
  routes.route(
    "/api/v1",
    setupRoutes(
      database,
      auth.options.secret,
      vaultKey,
      credentials ?? null,
      github,
      workflows,
    ),
  );
  routes.route("/api/v1/agents", agentConsent(database));
  routes.use("/api/integrations/google/*", protect);
  routes.use("/api/integrations/slack/*", protect);
  routes.route(
    "/api/integrations/slack",
    slackConsent(database, vaultKey, slack ?? null, auth.options.baseURL),
  );
  routes.route(
    "/api/integrations/google",
    googleConsent(
      database,
      vaultKey,
      credentials ?? null,
      auth.options.baseURL,
    ),
  );

  routes.get(mePath, async (c) => {
    const operator = await operatorService(database, c.var.actor).allowed();
    return c.json(operator ? { ...c.var.actor, operator: true } : c.var.actor);
  });
  routes.get("/api/v1/operations", async (c) => {
    const days = operationWindow.safeParse(c.req.query("days") ?? "7");
    if (!days.success) return c.json({ code: "INVALID_INPUT" }, 400);
    try {
      return c.json(
        await operatorService(database, c.var.actor).overview(
          Number(days.data),
        ),
      );
    } catch (error) {
      if (error instanceof WorkspaceError)
        return c.json({ code: error.code }, error.status);
      throw error;
    }
  });
  return routes.route(
    "/api/v1",
    workspaceRoutes(
      database,
      vaultKey,
      credentials ?? null,
      channels ?? { email: false, slack: false },
      workflows,
    ),
  );
}
