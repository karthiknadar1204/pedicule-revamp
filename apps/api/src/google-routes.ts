import { randomBytes } from "node:crypto";
import {
  googleDiscovery,
  googleIntent,
  googleLinkAction,
  googleRevocation,
  googleSelection,
  googleStart,
  googleWindow,
  searchFilters,
  resourceId,
  type CurrentUser,
  type GoogleService,
} from "@repo/contracts";
import {
  googleService,
  googleReport,
  searchReport,
  siteService,
  WorkspaceError,
  type Database,
} from "@repo/db";
import {
  beginGoogle,
  exchangeGoogle,
  googleProperties,
  withGoogleAccess,
  revokeGoogle,
  GoogleError,
  type GoogleConfig,
} from "@repo/google";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import { id, json } from "./validation";

type Store = ReturnType<typeof googleService>;
export type Identity = { actor: CurrentUser; sessionId: string };
export type Reporting = Pick<GoogleConfig, "clientId" | "clientSecret"> | null;
const cookieName = "pedicule_google_intent";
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
      const state = randomBytes(32).toString("base64url");
      const { url, verifier } = await beginGoogle(
        config,
        input.services,
        state,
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
        cookieName,
        Buffer.from(JSON.stringify(intent)).toString("base64url"),
        config.clientSecret,
        { ...cookie, maxAge: 600 },
      );
      return c.json({ url });
    },
  );
  app.get("/callback", async (c) => {
    c.header("Referrer-Policy", "no-referrer");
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
          "/dashboard?" +
          new URLSearchParams({
            workspace: intent.workspaceId,
            project: intent.projectId,
            view: "google",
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
      const tokens = await exchangeGoogle(config, code, intent.verifier);
      if (!intent.services.some((s) => tokens.services.includes(s)))
        return back("denied");
      await service.connect(tokens, intent.services);
      return back(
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

async function discover(
  store: Store,
  config: Reporting,
  grantId: string,
  service: GoogleService,
  renew: boolean,
) {
  const grant = await store.credential(grantId);
  if (!config || !grant.services.includes(service) || !grant.refreshToken)
    throw new WorkspaceError(409, "GOOGLE_RECONNECT");
  try {
    return await withGoogleAccess(
      config,
      grant,
      renew,
      (updated) => store.refresh(grantId, updated),
      (token) => googleProperties(token, service),
    );
  } catch (error) {
    if (error instanceof GoogleError && error.kind === "reconnect")
      await store.invalidate(grantId);
    throw error;
  }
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
    });
  });
  api.get("/google/search", async (c) => {
    const filters = searchFilters.safeParse(c.req.query());
    if (!filters.success) return c.json({ code: "INVALID_INPUT" }, 400);
    const { actor, workspaceId, projectId } = c.var;
    return c.json(
      await searchReport(database, actor, workspaceId, projectId, filters.data),
    );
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
    await c.var.google.link(grantId, selected);
    return c.json({ ok: true });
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
    await c.var.google.revoke(grantId, confirmedLinkIds, revokeGoogle);
    return c.json({ ok: true });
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
