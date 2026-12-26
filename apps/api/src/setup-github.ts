import { createHash, randomBytes } from "node:crypto";
import {
  resourceId,
  setupGithubChoices,
  setupRepository,
  setupRepositoryOption,
  type SetupGithubChoices,
  type SetupGithubStatus,
  type SetupRepository,
  type SetupRepositoryOption,
} from "@repo/contracts";
import { WorkspaceError } from "@repo/db";
import { Hono } from "hono";
import { z } from "zod/mini";
import type { Identity } from "./google-routes";
import {
  authorizedRepositories,
  githubApp,
  githubRequest,
  repositoryHead,
  reuseInstallation,
} from "./setup-github-client";

const intent = z.strictObject({
  workspace: resourceId,
  project: resourceId,
  install: z.boolean(),
  installation: z.nullable(setupRepositoryOption.shape.installationId),
  verifier: z.string(),
});
const access = z.strictObject({
  ...setupGithubChoices.shape,
  login: setupRepository.shape.login,
  githubUserId: setupRepository.shape.githubUserId,
});
const hash = (raw: string) =>
  createHash("sha256").update(raw).digest("base64url");
const nonce = () => randomBytes(32).toString("base64url");

export function setupGithub(
  origin: string,
  env: Record<string, string | undefined>,
) {
  const app = githubApp(env);
  const cache =
    app && env.REDIS_URL
      ? new Bun.RedisClient(env.REDIS_URL, {
          maxRetries: 1,
          connectionTimeout: 2000,
        })
      : null;
  const namespace =
    "pedicule:github-setup:" + hash(origin + ":" + app?.id) + ":";
  const stateKey = (session: string, state: string) =>
    namespace + "state:" + hash(session + ":" + state);
  const userKey = (session: string, owner: string) =>
    namespace + "selection:" + hash(session + ":" + owner);
  const redirectUri = origin + "/api/v1/github/callback";
  const routes = new Hono<{ Variables: Identity }>();

  async function start(
    session: string,
    workspace: string,
    project: string,
    install: boolean,
    installation: number | null,
  ) {
    if (!app || !cache) throw new WorkspaceError(409, "GITHUB_UNAVAILABLE");
    const state = nonce(),
      verifier = nonce();
    await cache.send("SET", [
      stateKey(session, state),
      JSON.stringify({ workspace, project, install, installation, verifier }),
      "EX",
      "600",
    ]);
    if (install)
      return (
        "https://github.com/apps/" +
        app.slug +
        "/installations/new?state=" +
        state
      );
    return (
      "https://github.com/login/oauth/authorize?" +
      new URLSearchParams({
        client_id: app.clientId,
        redirect_uri: redirectUri,
        state,
        code_challenge: hash(verifier),
        code_challenge_method: "S256",
      })
    );
  }

  routes.get("/github/:action", async (c) => {
    c.header("Referrer-Policy", "no-referrer");
    const action = c.req.param("action");
    if (action !== "callback" && action !== "installed") return c.notFound();
    const { sessionId, actor } = c.var;
    const state = c.req.query("state");
    let to = origin + "/start?github=";
    if (!app || !cache || !state || !/^[\w-]{43}$/.test(state))
      return c.redirect(to + "error", 303);
    try {
      const raw = await cache.send("GETDEL", [stateKey(sessionId, state)]);
      if (!raw) return c.redirect(to + "error", 303);
      const info = intent.parse(JSON.parse(raw));
      const { workspace, project } = info;
      to =
        origin +
        "/start?" +
        new URLSearchParams({ workspace, project, step: "github" }) +
        "&github=";
      if (info.install !== (action === "installed") || c.req.query("error"))
        return c.redirect(to + "error", 303);
      if (info.install) {
        if (c.req.query("setup_action") === "request")
          return c.redirect(to + "pending", 303);
        const id = setupRepositoryOption.shape.installationId.safeParse(
          Number(c.req.query("installation_id")),
        );
        if (!id.success) return c.redirect(to + "error", 303);
        return c.redirect(
          await start(sessionId, workspace, project, false, id.data),
          303,
        );
      }
      const code = c.req.query("code");
      if (!code || code.length > 256) return c.redirect(to + "error", 303);
      const proof = await authorizedRepositories(
        app,
        code,
        info.verifier,
        redirectUri,
        info.installation,
      );
      await cache.send("SET", [
        userKey(sessionId, actor.id),
        JSON.stringify(proof),
        "EX",
        "900",
      ]);
      return c.redirect(
        to + (proof.options.length ? "connected" : "empty"),
        303,
      );
    } catch {
      return c.redirect(to + "error", 303);
    }
  });

  async function grant(
    session: string,
    owner: string,
    prior: SetupRepository | null,
  ) {
    if (!app || !cache) return null;
    const raw = await cache.get(userKey(session, owner));
    if (raw) return access.parse(JSON.parse(raw));
    if (!prior || prior.ownerId !== owner) return null;
    try {
      const options = await reuseInstallation(
        app,
        setupRepository.parse(prior),
      );
      return { login: prior.login, githubUserId: prior.githubUserId, options };
    } catch (error) {
      if (error instanceof WorkspaceError && error.code === "GITHUB_ACCESS")
        return null;
      throw error;
    }
  }

  async function check(
    repository: SetupRepository,
  ): Promise<SetupGithubStatus> {
    if (!app) return "unknown";
    try {
      const stored = setupRepository.parse(repository);
      const latest = await repositoryHead(app, stored, stored);
      if (stored.sha !== latest.sha || stored.branch !== latest.branch)
        return "changed";
      if (!latest.canPublish) return "read_only";
      return stored.canPublish ? "ready" : "changed";
    } catch (error) {
      if (error instanceof WorkspaceError) {
        if (error.code === "GITHUB_ACCESS") return "revoked";
        if (error.code === "GITHUB_CHANGED" || error.code === "GITHUB_EMPTY")
          return "changed";
      }
      return "unknown";
    }
  }
  return {
    configured: Boolean(app && cache),
    routes,
    check,
    begin: (
      session: string,
      workspace: string,
      project: string,
      install: boolean,
    ) => githubRequest(() => start(session, workspace, project, install, null)),
    choices: (
      session: string,
      owner: string,
      prior: SetupRepository | null,
    ): Promise<SetupGithubChoices> =>
      githubRequest(async () => {
        const verified = await grant(session, owner, prior);
        return {
          login: verified?.login ?? null,
          options: verified?.options ?? [],
        };
      }),
    select: (
      session: string,
      ownerId: string,
      prior: SetupRepository | null,
      input: SetupRepositoryOption,
    ): Promise<SetupRepository> =>
      githubRequest(async () => {
        if (!app || !cache) throw new WorkspaceError(409, "GITHUB_UNAVAILABLE");
        const verified = await grant(session, ownerId, prior);
        const option = verified?.options.find(
          (o) =>
            o.installationId === input.installationId &&
            o.repositoryId === input.repositoryId &&
            o.fullName === input.fullName,
        );
        if (!option || !verified)
          throw new WorkspaceError(409, "GITHUB_ACCESS");
        const head = await repositoryHead(app, option, verified);
        return setupRepository.parse({
          ...option,
          ...head,
          login: verified.login,
          githubUserId: verified.githubUserId,
          ownerId,
        });
      }),
    clear: (session: string, owner: string) =>
      githubRequest(async () => {
        await cache?.del(userKey(session, owner));
      }),
    close: () => cache?.close(),
  };
}
export type SetupGithub = ReturnType<typeof setupGithub>;
