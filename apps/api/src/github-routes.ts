import { createHash, randomBytes } from "node:crypto";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod/mini";
import { repositoryOption, resourceId } from "@repo/contracts";
import {
  type Database,
  invalidateGithub,
  WorkspaceError,
  contentService,
} from "@repo/db";
import {
  githubConfig,
  authorizedRepositories,
  validWebhook,
} from "@repo/github";
import type { Identity } from "./google-routes";

const intent = z.strictObject({
  workspaceId: resourceId,
  projectId: resourceId,
  verifier: z.string(),
  installation: z.nullable(z.int()),
});
const selection = z.strictObject({
  login: z.string(),
  options: z.array(repositoryOption),
});
const nonce = () => randomBytes(32).toString("base64url");
const digest = (value: string) =>
  createHash("sha256").update(value).digest("base64url");
const callback = "/api/v1/github/callback";
type Context = { Variables: Identity };

export function githubFlow(
  database: Database,
  origin: string,
  env: Record<string, string | undefined>,
) {
  const routes = new Hono<Context>();
  const config = githubConfig(env);
  const cache =
    config && env.REDIS_URL
      ? new Bun.RedisClient(env.REDIS_URL, {
          maxRetries: 1,
          connectionTimeout: 2000,
        })
      : null;
  const supplied = () => {
    if (!config || !cache) throw new WorkspaceError(409, "GITHUB_UNAVAILABLE");
    return { config, cache };
  };
  const key = (s: string, w: string, p: string) =>
    "pedicule:repos:" + digest([s, w, p].join(":"));
  const authKey = (s: string, state: string) =>
    "pedicule:github:" + digest(s + ":" + state);
  async function begin(
    s: string,
    w: string,
    p: string,
    install: boolean,
    installation: number | null,
  ) {
    const { cache, config } = supplied();
    const state = nonce();
    const verifier = nonce();
    await cache.send("SET", [
      authKey(s, state),
      JSON.stringify({ workspaceId: w, projectId: p, verifier, installation }),
      "EX",
      "600",
    ]);
    if (install)
      return (
        "https://github.com/apps/" +
        config.slug +
        "/installations/new?state=" +
        state
      );
    return (
      "https://github.com/login/oauth/authorize?" +
      new URLSearchParams({
        client_id: config.clientId,
        redirect_uri: origin + callback,
        state,
        code_challenge: digest(verifier),
        code_challenge_method: "S256",
      })
    );
  }
  async function consume(s: string, state: string | undefined) {
    if (!state || !cache || !/^[\w-]{43}$/.test(state)) return null;
    const value = await cache.send("GETDEL", [authKey(s, state)]);
    return value ? intent.parse(JSON.parse(value)) : null;
  }
  async function options(s: string, w: string, p: string) {
    const value = await cache?.get(key(s, w, p));
    return value ? selection.parse(JSON.parse(value)) : null;
  }

  routes.get("/github/installed", async (c) => {
    const s = c.var.sessionId;
    const info = await consume(s, c.req.query("state"));
    if (!info) return c.redirect("/dashboard");
    const i = Number(c.req.query("installation_id"));
    if (!Number.isSafeInteger(i) || i <= 0)
      return c.redirect(
        "/content?workspace=" +
          info.workspaceId +
          "&project=" +
          info.projectId +
          "&github=error",
      );
    return c.redirect(
      await begin(s, info.workspaceId, info.projectId, false, i),
    );
  });
  routes.get("/github/callback", async (c) => {
    const s = c.var.sessionId;
    const info = await consume(s, c.req.query("state"));
    if (!info || !cache || !config) return c.redirect("/dashboard");
    const { workspaceId: w, projectId: p } = info;
    const to = "/content?workspace=" + w + "&project=" + p + "&github=";
    const code = c.req.query("code");
    if (!code || code.length > 256) return c.redirect(to + "error");
    try {
      await contentService(database, c.var.actor, w, p).get();
      const result = await authorizedRepositories(
        config,
        code,
        info.verifier,
        origin + callback,
        info.installation,
      );
      await cache.send("SET", [
        key(s, w, p),
        JSON.stringify(result),
        "EX",
        "900",
      ]);
      return c.redirect(to + (result.options.length ? "connected" : "empty"));
    } catch {
      return c.redirect(to + "error");
    }
  });
  return {
    routes,
    begin,
    options,
    config: cache ? config : null,
    clear: (s: string, w: string, p: string) => cache?.del(key(s, w, p)),
  };
}
export type GithubFlow = ReturnType<typeof githubFlow>;

export function githubHooks(database: Database, secret: string | undefined) {
  const app = new Hono();
  const event = z.object({
    action: z.string(),
    installation: z.object({ id: z.int().check(z.positive()) }),
    repositories_removed: z.optional(
      z.array(z.object({ id: z.int().check(z.positive()) })),
    ),
  });
  return app.post("/", bodyLimit({ maxSize: 2_000_000 }), async (c) => {
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (
      !secret ||
      !validWebhook(secret, bytes, c.req.header("X-Hub-Signature-256"))
    )
      return c.body(null, 401);
    const kind = c.req.header("X-GitHub-Event");
    if (kind !== "installation" && kind !== "installation_repositories")
      return c.body(null, 204);
    let body: unknown;
    try {
      body = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      return c.body(null, 400);
    }
    const parsed = event.safeParse(body);
    if (!parsed.success) return c.body(null, 400);
    const { action, installation, repositories_removed: removed } = parsed.data;
    if (
      kind === "installation" &&
      (action === "deleted" || action === "suspend")
    )
      await invalidateGithub(database, installation.id, null);
    if (
      kind === "installation_repositories" &&
      action === "removed" &&
      removed?.length
    )
      await invalidateGithub(
        database,
        installation.id,
        removed.map((r) => r.id),
      );
    return c.body(null, 204);
  });
}
