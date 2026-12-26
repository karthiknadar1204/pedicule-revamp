import { randomBytes } from "node:crypto";
import {
  googleDiscovery,
  searchFilters,
  noteIndexRequest,
  googlePropertySetup,
  googleSitemapSubmission,
  setupProperty,
  hasSearchSetupAccess,
  searchSetupScopes,
  googleIntent,
  googleLinkAction,
  googleRevocation,
  googleSelection,
  googleStart,
  googleWindow,
  resourceId,
  type CurrentUser,
} from "@repo/contracts";
import {
  googleService,
  googleReport,
  searchService,
  articleSince,
  articleSeries,
  siteService,
  setupService,
  WorkspaceError,
  type Database,
} from "@repo/db";
import {
  beginGoogle,
  rolling24,
  freshSearch,
  articleStats,
  exchangeGoogle,
  revokeGoogle,
  GoogleError,
  type GoogleConfig,
} from "@repo/google";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import { id, json } from "./validation";
import { discover, verifySearch, googleAccess } from "./setup-google";
import { setupSearchProperty } from "./setup-verification";
import { sitemapForProject } from "./google-sitemap";

type Store = ReturnType<typeof googleService>;
export type Identity = { actor: CurrentUser; sessionId: string };
export type Reporting = Pick<GoogleConfig, "clientId" | "clientSecret"> | null;
const cookiePrefix = "pedicule_google_intent_";
const setupEnabled = () => process.env.GOOGLE_SETUP_SCOPES === "1";
const path = "/api/integrations/google/callback";

export function googleConsent(
  database: Database,
  vaultKey: string | undefined,
  credentials: Reporting,
  origin: string,
) {
  const app = new Hono<{ Variables: Identity }>();
  const config =
    credentials && vaultKey
      ? { ...credentials, redirectUri: origin + path }
      : null;
  const cookie = {
    path,
    httpOnly: true,
    sameSite: "Lax",
    secure: origin.startsWith("https:"),
  } as const;
  app.onError((error, c) => {
    if (error instanceof WorkspaceError)
      return c.json({ code: error.code }, error.status);
    throw error;
  });
  app.post(
    "/authorize",
    bodyLimit({ maxSize: 4096 }),
    json(googleStart),
    async (c) => {
      const input = c.req.valid("json");
      const { actor, sessionId } = c.var;
      await googleService(
        database,
        actor,
        input.workspaceId,
        input.projectId,
        vaultKey,
      ).requireManager();
      if (!config) return c.json({ code: "GOOGLE_UNAVAILABLE" }, 503);
      if (
        input.setupAccess &&
        (!setupEnabled() || !input.services.includes("search"))
      )
        return c.json({ code: "GOOGLE_FORBIDDEN" }, 403);
      if (input.setupAccess) {
        const { verified } = await setupService(
          database,
          actor,
          input,
        ).current();
        if (!verified) return c.json({ code: "GOOGLE_FORBIDDEN" }, 403);
      }
      const state = randomBytes(32).toString("base64url");
      const { url, verifier } = await beginGoogle(
        config,
        input.services,
        state,
        input.setupAccess,
      );
      const intent = {
        ...input,
        state,
        verifier,
        actorId: actor.id,
        sessionId,
        expires: Date.now() + 600_000,
      };
      await setSignedCookie(
        c,
        cookiePrefix + state,
        Buffer.from(JSON.stringify(intent)).toString("base64url"),
        config.clientSecret,
        { ...cookie, maxAge: 600 },
      );
      return c.json({ url });
    },
  );
  app.get("/callback", async (c) => {
    c.header("Referrer-Policy", "no-referrer");
    const state = c.req.query("state");
    if (!state || !/^[\w-]{43}$/.test(state))
      return c.json({ code: "GOOGLE_INVALID" }, 400);
    const cookieName = cookiePrefix + state;
    const signed =
      config && (await getSignedCookie(c, config.clientSecret, cookieName));
    if (!config || !signed) return c.json({ code: "GOOGLE_EXPIRED" }, 400);
    const intent = googleIntent.parse(
      JSON.parse(Buffer.from(signed, "base64url").toString()),
    );
    const { actor, sessionId } = c.var;
    if (
      intent.state !== c.req.query("state") ||
      intent.actorId !== actor.id ||
      intent.sessionId !== sessionId
    )
      return c.json({ code: "GOOGLE_INVALID" }, 400);
    deleteCookie(c, cookieName, cookie);
    const back = (google: string) =>
      c.redirect(
        origin +
          (intent.setup ? "/start?" : "/dashboard?") +
          new URLSearchParams({
            workspace: intent.workspaceId,
            project: intent.projectId,
            ...(intent.setup
              ? google === "connected"
                ? {}
                : { step: "google" }
              : { view: "google" }),
            google,
          }),
        303,
      );
    if (intent.expires <= Date.now()) return back("expired");
    if (c.req.query("error") === "access_denied") return back("denied");
    const code = c.req.query("code");
    if (!code || c.req.query("error")) return back("failed");
    try {
      const service = googleService(
        database,
        actor,
        intent.workspaceId,
        intent.projectId,
        vaultKey,
      );
      await service.requireManager();
      if (intent.setupAccess) {
        const { verified } = await setupService(database, actor, {
          workspaceId: intent.workspaceId,
          projectId: intent.projectId,
        }).current();
        if (!verified || !setupEnabled()) return back("denied");
      }
      const tokens = await exchangeGoogle(config, code, intent.verifier);
      if (!intent.services.some((s) => tokens.services.includes(s)))
        return back("denied");
      const setupApproved =
        intent.setupAccess &&
        setupEnabled() &&
        hasSearchSetupAccess(tokens.scopes);
      if (!setupApproved)
        tokens.scopes = tokens.scopes.filter((s) => s !== searchSetupScopes[1]);
      const grantId = await service.connect(tokens, intent.services);
      if (
        intent.setup &&
        intent.services.includes("search") &&
        tokens.services.includes("search")
      ) {
        const setup = setupService(database, actor, {
          workspaceId: intent.workspaceId,
          projectId: intent.projectId,
        });
        try {
          const { site } = await setup.current();
          await verifySearch(service, setup, config, site, true, grantId);
        } catch {
          return back("partial");
        }
      }
      return back(
        (!intent.setupAccess || setupApproved) &&
          intent.services.every((s) => tokens.services.includes(s))
          ? "connected"
          : "partial",
      );
    } catch (error) {
      console.warn(
        JSON.stringify({
          event: "google_connect_failed",
          reason:
            error instanceof GoogleError
              ? error.kind
              : error instanceof WorkspaceError
                ? error.code
                : "internal",
        }),
      );
      return back("failed");
    }
  });
  return app;
}

export function googleRoutes(
  database: Database,
  vaultKey: string | undefined,
  config: Reporting,
) {
  const api = new Hono<{
    Variables: {
      actor: CurrentUser;
      workspaceId: string;
      google: Store;
      projectId: string;
    };
  }>();
  api.onError((error, c) => {
    if (error instanceof GoogleError)
      return c.json(
        { code: "GOOGLE_" + error.kind.toUpperCase() },
        error.kind === "quota" ? 429 : error.kind === "retry" ? 503 : 409,
      );
    if (error instanceof WorkspaceError)
      return c.json({ code: error.code }, error.status);
    throw error;
  });
  api.use("/google/*", async (c, next) => {
    const projectId = id(c.req.param("projectId") ?? "", resourceId);
    c.set("projectId", projectId);
    c.set(
      "google",
      googleService(
        database,
        c.var.actor,
        c.var.workspaceId,
        projectId,
        vaultKey,
      ),
    );
    return next();
  });
  api.get("/google", async (c) => {
    const { google, actor, workspaceId, projectId } = c.var;
    const [data, site] = await Promise.all([
      google.status(),
      siteService(database, actor, workspaceId, projectId).get(),
    ]);
    return c.json({
      ...data,
      siteUrl: site?.url ?? null,
      configured: Boolean(config && vaultKey),
      setupEnabled:
        setupEnabled() && !!site?.monitoringAllowed && (await google.isOwner()),
    });
  });
  api.get("/google/properties", async (c) => {
    const query = googleDiscovery.safeParse(c.req.query());
    if (!query.success) return c.json({ code: "INVALID_INPUT" }, 400);
    return c.json(
      await discover(
        c.var.google,
        config,
        query.data.grantId,
        query.data.service,
        false,
      ),
    );
  });
  api.post("/google/link", json(googleSelection), async (c) => {
    const { grantId, property } = c.req.valid("json");
    const available = await discover(
      c.var.google,
      config,
      grantId,
      property.service,
      true,
    );
    const selected = available.find(
      (p) =>
        p.id === property.id &&
        p.streamId === property.streamId &&
        p.siteUrl === property.siteUrl,
    );
    if (!selected) return c.json({ code: "GOOGLE_FORBIDDEN" }, 403);
    if (selected.service === "search") {
      const { actor, workspaceId, projectId } = c.var;
      const site = await siteService(
        database,
        actor,
        workspaceId,
        projectId,
      ).get();
      if (
        site &&
        new URL(site.url).pathname !== "/" &&
        !setupProperty(site.url, selected)
      )
        return c.json({ code: "GOOGLE_FORBIDDEN" }, 403);
    }
    await c.var.google.link(grantId, selected);
    return c.json({ ok: true });
  });
  api.post("/google/property", json(googlePropertySetup), async (c) => {
    const { actor, workspaceId, projectId, google } = c.var;
    const setup = setupService(database, actor, { workspaceId, projectId });
    return c.json(
      await setupSearchProperty(
        google,
        setup,
        config,
        actor.id,
        c.req.valid("json"),
        setupEnabled(),
      ),
    );
  });
  api.get("/google/search", async (c) => {
    const query = searchFilters.safeParse(c.req.query());
    if (!query.success) return c.json({ code: "INVALID_INPUT" }, 400);
    const { actor, workspaceId, projectId } = c.var;
    return c.json(
      await searchService(database, actor, {
        workspaceId,
        projectId,
      }).dashboard(query.data, rolling24),
    );
  });
  api.get("/google/search/live", async (c) => {
    const { page, ...params } = c.req.query();
    const query = searchFilters.safeParse(params);
    if (!query.success || (page !== undefined && (!page || page.length > 2048)))
      return c.json({ code: "INVALID_INPUT" }, 400);
    const { actor, workspaceId, projectId, google } = c.var;
    const service = searchService(database, actor, { workspaceId, projectId });
    const { link, published } = await service.active(page ?? null);
    const scope = [workspaceId, projectId, link.grantId, link.id].join(":");
    const result = await googleAccess(
      google,
      config,
      link.grantId,
      "search",
      false,
      async (token) => {
        if (!page) return freshSearch(token, link.property, scope, query.data);
        const from = articleSince(published, new Date().toISOString());
        const stats = await articleStats(
          token,
          link.property,
          scope,
          page,
          from,
          query.data,
        );
        return {
          ...stats,
          days: articleSeries([], stats.days, published, stats.checkedAt),
        };
      },
    );
    if ((await service.active(page ?? null)).link.id !== link.id)
      throw new WorkspaceError(409, "GOOGLE_RECONNECT");
    c.header("Cache-Control", "private, no-store");
    return c.json(result);
  });
  api.post("/google/search/requested", json(noteIndexRequest), async (c) => {
    const { actor, workspaceId, projectId } = c.var;
    const { linkId, page } = c.req.valid("json");
    await searchService(database, actor, { workspaceId, projectId }).mark(
      linkId,
      page,
    );
    return c.json({ ok: true });
  });
  api.get("/google/sitemap", async (c) => {
    const { actor, workspaceId, projectId, google } = c.var;
    const site = await siteService(
      database,
      actor,
      workspaceId,
      projectId,
    ).get();
    return c.json(
      await sitemapForProject(google, config, site, setupEnabled(), null),
    );
  });
  api.post("/google/sitemap", json(googleSitemapSubmission), async (c) => {
    if (!setupEnabled()) return c.json({ code: "GOOGLE_FORBIDDEN" }, 403);
    const { actor, workspaceId, projectId, google } = c.var;
    const { site, verified } = await setupService(database, actor, {
      workspaceId,
      projectId,
    }).current();
    return c.json(
      await sitemapForProject(
        google,
        config,
        { url: site, monitoringAllowed: verified },
        true,
        c.req.valid("json"),
      ),
    );
  });
  api.post("/google/unlink", json(googleLinkAction), async (c) => {
    await c.var.google.unlink(c.req.valid("json").linkId);
    return c.json({ ok: true });
  });
  api.post("/google/sync", json(googleLinkAction), async (c) => {
    await c.var.google.requestSync(c.req.valid("json").linkId);
    return c.json({ ok: true }, 202);
  });
  api.post("/google/revoke", json(googleRevocation), async (c) => {
    const { grantId, confirmedLinkIds } = c.req.valid("json");
    const revoked = await c.var.google.revoke(
      grantId,
      confirmedLinkIds,
      revokeGoogle,
    );
    return c.json({ ok: true, revoked });
  });
  api.get("/traffic", async (c) => {
    const query = googleWindow.safeParse(c.req.query());
    if (!query.success) return c.json({ code: "INVALID_INPUT" }, 400);
    const projectId = id(c.req.param("projectId") ?? "", resourceId);
    return c.json(
      await googleReport(
        database,
        c.var.actor,
        c.var.workspaceId,
        projectId,
        query.data,
      ),
    );
  });
  return api;
}
