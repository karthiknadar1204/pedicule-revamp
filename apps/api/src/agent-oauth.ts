import { randomBytes } from "node:crypto";
import OAuth from "@node-oauth/oauth2-server";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { agentStore, type Database } from "@repo/db";

export const agentScopes = [
  "read",
  "prompts",
  "checks",
  "keywords",
  "research",
  "suggestions",
  "writer",
  "editorial",
] as const;
const grants = ["authorization_code", "refresh_token"];
type Store = ReturnType<typeof agentStore>;
const uuid = z.uuid();
const redirect = z
  .string()
  .max(1000)
  .refine((value) => {
    const url = URL.parse(value);
    return (
      !!url &&
      url.href === value &&
      url.protocol === "http:" &&
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
      !!url.port &&
      !url.username &&
      !url.password &&
      !url.hash &&
      !url.search
    );
  });
const registration = z.object({
  client_name: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u)
    .default("Local MCP client"),
  redirect_uris: z.array(redirect).min(1).max(8),
  token_endpoint_auth_method: z.literal("none").optional(),
  grant_types: z
    .array(z.enum(["authorization_code", "refresh_token"]))
    .optional(),
  response_types: z.array(z.literal("code")).optional(),
});
const authorization = z.object({
  client_id: uuid,
  redirect_uri: redirect,
  response_type: z.literal("code"),
  state: z.string().max(1024).default(""),
  resource: z.string().optional(),
  scope: z.string().max(128).optional(),
  code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  code_challenge_method: z.literal("S256"),
});
function secret() {
  return randomBytes(32).toString("base64url");
}

async function token(
  store: Store,
  body: Record<string, string>,
  resource: string,
) {
  const clientId = body.client_id!;
  const kind = body.grant_type === "authorization_code" ? "code" : "refresh";
  const value = kind === "code" ? body.code : body.refresh_token;
  if (!value) throw new OAuth.InvalidRequestError("Missing grant");
  const row = await store.exchange(kind, value, clientId, resource);
  if (!row) throw new OAuth.InvalidGrantError("Unknown grant");
  const client = { id: clientId, grants },
    user = { id: row.ownerId };
  const common = { user, client, scope: row.scopes };
  const model: OAuth.RefreshTokenModel &
    Pick<
      OAuth.AuthorizationCodeModel,
      "getAuthorizationCode" | "revokeAuthorizationCode"
    > = {
    async getClient(id) {
      return id === clientId ? client : false;
    },
    async getAuthorizationCode(code) {
      if (kind !== "code" || code !== value) return false;
      return {
        ...common,
        authorizationCode: code,
        redirectUri: row.redirectUri,
        codeChallenge: row.challenge,
        codeChallengeMethod: "S256",
        expiresAt: new Date(row.createdAt.getTime() + 120_000),
      };
    },
    async getRefreshToken(refreshToken) {
      if (kind !== "refresh" || refreshToken !== value) return false;
      return { ...common, refreshToken, refreshTokenExpiresAt: row.expiresAt };
    },
    async getAccessToken(accessToken) {
      const match = await store.authenticate(accessToken, resource);
      return match?.id === row.id ? { ...common, accessToken } : false;
    },
    async generateAccessToken() {
      return secret();
    },
    async generateRefreshToken() {
      return secret();
    },
    // Consume the old credential atomically with its replacement in saveToken.
    async revokeAuthorizationCode(code) {
      return kind === "code" && code.authorizationCode === value;
    },
    async revokeToken(token) {
      return kind === "refresh" && token.refreshToken === value;
    },
    async saveToken(next) {
      const { accessToken, refreshToken, scope, accessTokenExpiresAt } = next;
      if (
        !refreshToken ||
        !scope?.includes("read") ||
        !accessTokenExpiresAt ||
        !(await store.rotate(
          row,
          kind,
          accessToken,
          refreshToken,
          scope,
          accessTokenExpiresAt,
        ))
      )
        throw new OAuth.InvalidGrantError("Grant no longer active");
      return { ...common, ...next, accessToken };
    },
  };
  const oauth = new OAuth({
    model,
    requirePKCE: true,
    requireClientAuthentication: {
      authorization_code: false,
      refresh_token: false,
    },
    accessTokenLifetime: 3600,
    refreshTokenLifetime: 30 * 86400,
  });
  const request = new OAuth.Request({
    method: "POST",
    body,
    query: {},
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "content-length": String(new URLSearchParams(body).toString().length),
    },
  });
  const issued = await oauth.token(request, new OAuth.Response());
  return {
    token_type: "Bearer",
    access_token: issued.accessToken,
    expires_in: Math.max(
      0,
      Math.min(3600, Math.floor((row.expiresAt.getTime() - Date.now()) / 1000)),
    ),
    refresh_token: issued.refreshToken,
    scope: issued.scope?.join(" "),
  };
}
export function agentOAuth(database: Database, origin: string) {
  const api = new Hono();
  const store = agentStore(database);
  const resources = [origin + "/api/mcp", origin + "/api/v1"];
  const issuer = {
    issuer: origin,
    authorization_endpoint: origin + "/api/oauth/authorize",
    token_endpoint: origin + "/api/oauth/token",
    registration_endpoint: origin + "/api/oauth/register",
    revocation_endpoint: origin + "/api/oauth/revoke",
    grant_types_supported: grants,
    response_types_supported: ["code"],
    token_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: agentScopes,
  };
  api.get("/.well-known/oauth-authorization-server", (c) => c.json(issuer));
  for (const path of ["", "/api/mcp", "/api/v1"]) {
    api.get("/.well-known/oauth-protected-resource" + path, (c) =>
      c.json({
        resource: origin + (path || "/api/mcp"),
        authorization_servers: [origin],
        scopes_supported: agentScopes,
        bearer_methods_supported: ["header"],
      }),
    );
  }
  let minute = 0,
    count = 0;
  api.use(
    "/api/oauth/*",
    bodyLimit({
      maxSize: 16384,
      onError: (c) => c.json({ error: "invalid_request" }, 413),
    }),
    async (c, next) => {
      const now = Math.floor(Date.now() / 60000);
      if (now !== minute) {
        minute = now;
        count = 0;
      }
      if (++count > 300)
        return c.json({ error: "temporarily_unavailable" }, 429);
      c.header("Cache-Control", "no-store");
      c.header("Referrer-Policy", "no-referrer");
      if (c.req.header("Origin") && c.req.header("Origin") !== origin)
        return c.json({ error: "invalid_request" }, 403);
      return next();
    },
  );
  api.post("/api/oauth/register", async (c) => {
    const parsed = registration.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json({ error: "invalid_client_metadata" }, 400);
    const { client_name, redirect_uris } = parsed.data;
    const saved = await store.register(client_name, redirect_uris);
    return c.json(
      {
        client_id: saved.id,
        client_name,
        redirect_uris,
        token_endpoint_auth_method: "none",
        grant_types: grants,
        response_types: ["code"],
      },
      201,
    );
  });
  api.get("/api/oauth/authorize", async (c) => {
    const parsed = authorization.safeParse(c.req.query());
    if (
      !parsed.success ||
      Object.values(c.req.queries()).some((parts) => parts?.length !== 1)
    )
      return c.json({ error: "invalid_request" }, 400);
    const {
      client_id: clientId,
      redirect_uri: redirectUri,
      state,
      code_challenge: challenge,
      resource = origin + "/api/mcp",
      scope,
    } = parsed.data;
    if (!resources.includes(resource))
      return c.json({ error: "invalid_target" }, 400);
    const client = await store.client(clientId);
    if (!client?.redirects.includes(redirectUri))
      return c.json({ error: "invalid_redirect_uri" }, 400);
    const scopes = [
      ...new Set([
        "read",
        ...(scope?.trim().split(/\s+/).filter(Boolean) ?? []),
      ]),
    ];
    if (scopes.some((s) => !agentScopes.some((allowed) => s === allowed)))
      return c.json({ error: "invalid_scope" }, 400);
    const id = await store.request({
      clientId,
      redirectUri,
      resource,
      challenge,
      state,
      scopes,
    });
    return c.redirect(origin + "/agents/consent?request=" + id);
  });
  api.post("/api/oauth/:action", async (c) => {
    if (
      !c.req
        .header("Content-Type")
        ?.startsWith("application/x-www-form-urlencoded")
    )
      return c.json({ error: "invalid_request" }, 400);
    const params = new URLSearchParams(await c.req.text());
    const data = Object.fromEntries(params);
    if (params.size !== Object.keys(data).length)
      return c.json({ error: "invalid_request" }, 400);
    if (c.req.param("action") === "revoke") {
      if (data.token) await store.revokeToken(data.token);
      return c.body(null, 200);
    }
    if (c.req.param("action") !== "token") return c.notFound();
    if (
      !uuid.safeParse(data.client_id).success ||
      data.client_secret ||
      !grants.includes(data.grant_type ?? "")
    )
      return c.json({ error: "invalid_request" }, 400);
    const resource = data.resource ?? origin + "/api/mcp";
    if (!resources.includes(resource))
      return c.json({ error: "invalid_target" }, 400);
    try {
      return c.json(await token(store, data, resource));
    } catch (error) {
      if (error instanceof OAuth.OAuthError && error.code < 500)
        return c.json({ error: error.name }, 400);
      throw error;
    }
  });
  return api;
}
