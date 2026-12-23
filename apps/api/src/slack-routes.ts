import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { slackStart } from "@repo/contracts";
import {
  dismissSlackInsight,
  slackService,
  WorkspaceError,
  type Database,
  type SlackConfig,
} from "@repo/db";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import type { Identity } from "./google-routes";
import { json } from "./validation";

const path = "/api/integrations/slack/callback";
const cookieName = "pedicule_slack_intent";
const scopes = ["chat:write", "users:read", "users:read.email"];

type Intent = {
  workspaceId: string;
  projectId: string;
  state: string;
  actorId: string;
  sessionId: string;
  expires: number;
};

async function exchange(config: SlackConfig, code: string, redirect: string) {
  const basic = Buffer.from(
    config.clientId + ":" + config.clientSecret,
  ).toString("base64");
  const response = await fetch("https://slack.com/api/oauth.v2.access", {
    method: "POST",
    headers: { Authorization: "Basic " + basic },
    body: new URLSearchParams({ code, redirect_uri: redirect }),
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return null;
  const result: {
    ok: boolean;
    team?: { name: string; id: string };
    token_type?: string;
    access_token?: string;
    expires_in?: number;
    scope?: string;
  } = await response.json();
  if (
    !result.ok ||
    !result.team?.id ||
    !result.team.name ||
    !result.access_token ||
    result.expires_in ||
    result.token_type !== "bot" ||
    !scopes.every((scope) => result.scope?.split(",").includes(scope))
  )
    return null;
  return { team: result.team, token: result.access_token };
}

export function slackConsent(
  database: Database,
  vaultKey: string | undefined,
  config: SlackConfig | null,
  origin: string,
) {
  const app = new Hono<{ Variables: Identity }>();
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
    json(slackStart),
    async (c) => {
      const { actor, sessionId } = c.var;
      const input = c.req.valid("json");
      await slackService(database, actor, input, vaultKey).requireManager();
      if (!config || !vaultKey)
        return c.json({ code: "SLACK_UNAVAILABLE" }, 503);
      const state = randomBytes(32).toString("base64url");
      const intent: Intent = {
        ...input,
        state,
        actorId: actor.id,
        sessionId,
        expires: Date.now() + 600000,
      };
      await setSignedCookie(
        c,
        cookieName,
        Buffer.from(JSON.stringify(intent)).toString("base64url"),
        config.clientSecret,
        { ...cookie, maxAge: 600 },
      );
      const url = new URL("https://slack.com/oauth/v2/authorize");
      url.search = new URLSearchParams({
        client_id: config.clientId,
        scope: scopes.join(","),
        redirect_uri: origin + path,
        state,
      }).toString();
      return c.json({ url: url.href });
    },
  );
  app.get("/callback", async (c) => {
    c.header("Referrer-Policy", "no-referrer");
    const signed =
      config && (await getSignedCookie(c, config.clientSecret, cookieName));
    if (!config || !vaultKey || !signed)
      return c.json({ code: "SLACK_EXPIRED" }, 400);
    const intent: Intent = JSON.parse(
      Buffer.from(signed, "base64url").toString(),
    );
    const { actor, sessionId } = c.var;
    if (
      intent.state !== c.req.query("state") ||
      intent.actorId !== actor.id ||
      intent.sessionId !== sessionId
    )
      return c.json({ code: "SLACK_INVALID" }, 400);
    deleteCookie(c, cookieName, cookie);
    const back = (slack: string) =>
      c.redirect(
        origin +
          "/reports?" +
          new URLSearchParams({
            workspace: intent.workspaceId,
            project: intent.projectId,
            tab: "preferences",
            slack,
          }),
        303,
      );
    if (intent.expires <= Date.now()) return back("expired");
    if (c.req.query("error") === "access_denied") return back("denied");
    const code = c.req.query("code");
    if (!code || c.req.query("error")) return back("failed");
    try {
      const service = slackService(database, actor, intent, vaultKey);
      await service.requireManager();
      const grant = await exchange(config, code, origin + path);
      if (!grant) return back("failed");
      await service.connect(grant.team.id, grant.team.name, grant.token);
      return back("connected");
    } catch {
      return back("failed");
    }
  });
  app.post(
    "/disconnect",
    bodyLimit({ maxSize: 4096 }),
    json(slackStart),
    async (c) => {
      await slackService(
        database,
        c.var.actor,
        c.req.valid("json"),
        vaultKey,
      ).disconnect();
      return c.json({ ok: true });
    },
  );
  return app;
}

function verified(
  secret: string,
  body: Buffer,
  timestamp: string,
  signature: string,
) {
  if (
    !/^\d+$/.test(timestamp) ||
    Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 ||
    !/^v0=[0-9a-f]{64}$/.test(signature)
  )
    return false;
  const expected = createHmac("sha256", secret)
    .update("v0:" + timestamp + ":")
    .update(body)
    .digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(3), "hex"));
}

type Interaction = {
  type?: string;
  team?: { id?: string };
  user?: { id?: string; team_id?: string };
  actions?: { action_id?: string; value?: string }[];
};

export function slackInteractions(
  database: Database,
  config: SlackConfig | null,
  vaultKey: string | undefined,
) {
  const app = new Hono();
  app.post("/", bodyLimit({ maxSize: 65536 }), async (c) => {
    if (!config || !vaultKey) return c.notFound();
    const raw = Buffer.from(await c.req.arrayBuffer());
    if (
      !verified(
        config.signingSecret,
        raw,
        c.req.header("X-Slack-Request-Timestamp") ?? "",
        c.req.header("X-Slack-Signature") ?? "",
      )
    )
      return c.body(null, 401);
    let payload: Interaction;
    try {
      payload = JSON.parse(
        new URLSearchParams(raw.toString()).get("payload") ?? "",
      );
    } catch {
      return c.body(null, 400);
    }
    const team = payload?.team?.id;
    const actor = payload?.user?.id;
    const action = payload?.actions?.[0];
    if (
      payload?.type !== "block_actions" ||
      !team ||
      !actor ||
      (payload.user?.team_id && payload.user.team_id !== team) ||
      !Array.isArray(payload.actions) ||
      payload.actions.length !== 1 ||
      action?.action_id !== "dismiss_insight" ||
      typeof action.value !== "string"
    )
      return c.body(null, 400);
    try {
      await dismissSlackInsight(database, vaultKey, team, actor, action.value);
    } catch (error) {
      if (!(error instanceof WorkspaceError)) throw error;
    }
    return c.body(null, 200);
  });
  return app;
}
