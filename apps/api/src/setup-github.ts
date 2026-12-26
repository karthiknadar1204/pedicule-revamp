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
import { recoverRepository, findSiteRepository } from "./setup-github-recovery";
import type { Identity } from "./google-routes";
import {
  authorizedRepositories,
  githubApp,
  githubRequest,
  repositoryHead,
  reuseInstallation,
} from "./setup-github-client";

const opaque = /^[\w-]{43}$/;
const scope = z.strictObject({
  workspaceId: resourceId,
  projectId: resourceId,
});
type Scope = z.infer<typeof scope>;
const handoff = z.strictObject({
  installation: setupRepositoryOption.shape.installationId,
  fresh: z.boolean(),
});
const intent = z.strictObject({
  scope,
  flow: z.string().check(z.regex(opaque)),
  install: z.boolean(),
  selection: z.nullable(handoff),
  verifier: z.string().check(z.regex(opaque)),
});
const access = z.strictObject({
  ...setupGithubChoices.shape,
  login: setupRepository.shape.login,
  githubUserId: setupRepository.shape.githubUserId,
});
const hash = (raw: string) =>
  createHash("sha256").update(raw).digest("base64url");
const nonce = () => randomBytes(32).toString("base64url");
const stateSeconds = 600;
const pickerSeconds = 900;

function installation(value: string | undefined, action: string | undefined) {
  if (!value || !/^[1-9]\d*$/.test(value)) return null;
  const id = setupRepositoryOption.shape.installationId.safeParse(
    Number(value),
  );
  return id.success
    ? { installation: id.data, fresh: action === "install" }
    : null;
}

export function setupGithub(
  origin: string,
  env: Record<string, string | undefined>,
  authorized?: (
    actor: Identity["actor"],
    scope: Scope,
    installationIds: Set<number>,
  ) => Promise<void>,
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
  const key = (kind: string, ...parts: string[]) =>
    namespace + kind + ":" + hash(JSON.stringify(parts));
  const current = (session: string, site: Scope) =>
    key("flow", session, site.workspaceId, site.projectId);
  const redirectUri = origin + "/api/v1/github/callback";
  const routes = new Hono<{ Variables: Identity }>();

  async function start(session: string, data: z.infer<typeof intent>) {
    if (!app || !cache) throw new WorkspaceError(409, "GITHUB_UNAVAILABLE");
    const state = nonce();
    await cache.send("SET", [
      key("state", session, state),
      JSON.stringify(data),
      "EX",
      String(stateSeconds),
    ]);
    if (data.install)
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
        code_challenge: hash(data.verifier),
        code_challenge_method: "S256",
      })
    );
  }

  async function begin(
    session: string,
    workspaceId: string,
    projectId: string,
    install: boolean,
    ticket?: string,
  ) {
    if (!app || !cache) throw new WorkspaceError(409, "GITHUB_UNAVAILABLE");
    const site = { workspaceId, projectId };
    let selection = null;
    if (ticket !== undefined) {
      if (install || !opaque.test(ticket))
        throw new WorkspaceError(409, "GITHUB_ACCESS");
      const raw = await cache.send("GETDEL", [key("handoff", session, ticket)]);
      if (!raw) throw new WorkspaceError(409, "GITHUB_ACCESS");
      selection = handoff.parse(JSON.parse(raw));
    }
    const flow = nonce();
    await cache.send("SET", [
      current(session, site),
      flow,
      "EX",
      String(2 * stateSeconds + pickerSeconds),
    ]);
    return start(session, {
      scope: site,
      flow,
      install,
      selection,
      verifier: nonce(),
    });
  }

  routes.get("/github/:action", async (c) => {
    c.header("Referrer-Policy", "no-referrer");
    const action = c.req.param("action");
    if (action !== "callback" && action !== "installed") return c.notFound();
    const { sessionId, actor } = c.var;
    const { state, setup_action, installation_id, code, error } = c.req.query();
    let to = origin + "/start?github=";
    if (
      !app ||
      !cache ||
      Object.values(c.req.queries()).some((values) => values?.length !== 1)
    )
      return c.redirect(to + "error", 303);
    try {
      const selection = installation(installation_id, setup_action);
      if (state === undefined) {
        const choose = origin + "/start?new=1&github=";
        if (error !== undefined) return c.redirect(to + "error", 303);
        if (setup_action === "request")
          return c.redirect(choose + "pending", 303);
        if (
          !selection ||
          (setup_action !== "install" && setup_action !== "update")
        )
          return c.redirect(to + "error", 303);
        const ticket = nonce();
        await cache.send("SET", [
          key("handoff", sessionId, ticket),
          JSON.stringify(selection),
          "EX",
          String(stateSeconds),
        ]);
        return c.redirect(
          choose +
            (selection.fresh ? "install" : "updated") +
            "&handoff=" +
            ticket,
          303,
        );
      }
      if (!opaque.test(state)) return c.redirect(to + "error", 303);
      const raw = await cache.send("GETDEL", [key("state", sessionId, state)]);
      if (!raw) return c.redirect(to + "error", 303);
      const info = intent.parse(JSON.parse(raw));
      if ((await cache.get(current(sessionId, info.scope))) !== info.flow)
        return c.redirect(to + "error", 303);
      const { workspaceId: workspace, projectId: project } = info.scope;
      to =
        origin +
        "/start?" +
        new URLSearchParams({ workspace, project, step: "github" }) +
        "&github=";
      if (error !== undefined) return c.redirect(to + "error", 303);
      if (info.install) {
        if (setup_action === "request") return c.redirect(to + "pending", 303);
        if (
          !selection ||
          (setup_action !== "install" &&
            setup_action !== "update" &&
            !(action === "installed" && setup_action === undefined))
        )
          return c.redirect(to + "error", 303);
        return c.redirect(
          await start(sessionId, {
            ...info,
            install: false,
            selection,
            verifier: nonce(),
          }),
          303,
        );
      }
      if (
        action !== "callback" ||
        setup_action !== undefined ||
        installation_id !== undefined ||
        !code ||
        code.length > 256
      )
        return c.redirect(to + "error", 303);
      const proof = await authorizedRepositories(
        app,
        code,
        info.verifier,
        redirectUri,
        info.selection?.installation ?? null,
      );
      if ((await cache.get(current(sessionId, info.scope))) !== info.flow)
        return c.redirect(to + "error", 303);
      await cache.send("SET", [
        key("selection", sessionId, actor.id, info.flow),
        JSON.stringify(proof),
        "EX",
        String(pickerSeconds),
      ]);
      if (proof.options.length)
        await authorized?.(
          actor,
          info.scope,
          new Set(proof.options.map((o) => o.installationId)),
        );
      const automatic = info.selection?.fresh && proof.options.length === 1;
      return c.redirect(
        to +
          (automatic
            ? "installed"
            : proof.options.length
              ? "connected"
              : "empty"),
        303,
      );
    } catch {
      return c.redirect(to + "error", 303);
    }
  });

  async function grant(
    session: string,
    owner: string,
    site: Scope,
    prior: SetupRepository | null,
    refresh: boolean,
  ) {
    if (!app || !cache) return null;
    const flow = await cache.get(current(session, site));
    const raw =
      flow && (await cache.get(key("selection", session, owner, flow)));
    if (raw && flow) {
      const proof = access.parse(JSON.parse(raw));
      if (!refresh) return proof;
      const options: SetupRepositoryOption[] = [];
      for (const installationId of new Set(
        proof.options.map((o) => o.installationId),
      )) {
        try {
          options.push(
            ...(await reuseInstallation(app, { ...proof, installationId })),
          );
        } catch (error) {
          if (
            !(error instanceof WorkspaceError) ||
            error.code !== "GITHUB_ACCESS"
          )
            throw error;
        }
      }
      const updated = { ...proof, options };
      const saved = await cache.send("SET", [
        key("selection", session, owner, flow),
        JSON.stringify(updated),
        "XX",
        "KEEPTTL",
      ]);
      if (!saved || (await cache.get(current(session, site))) !== flow)
        return null;
      return updated;
    }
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

  async function candidate(
    session: string,
    ownerId: string,
    site: Scope,
    prior: SetupRepository | null,
    input: SetupRepositoryOption,
  ) {
    if (!app || !cache) throw new WorkspaceError(409, "GITHUB_UNAVAILABLE");
    const verified = await grant(session, ownerId, site, prior, false);
    const option = verified?.options.find(
      (o) =>
        o.installationId === input.installationId &&
        o.repositoryId === input.repositoryId &&
        o.fullName === input.fullName,
    );
    if (!option || !verified) throw new WorkspaceError(409, "GITHUB_ACCESS");
    return {
      ...option,
      login: verified.login,
      githubUserId: verified.githubUserId,
      ownerId,
    };
  }

  async function verify(repository: SetupRepository): Promise<{
    status: SetupGithubStatus;
    repository: SetupRepository | null;
  }> {
    if (!app) return { status: "unknown", repository: null };
    try {
      const stored = setupRepository.parse(repository);
      const latest = await repositoryHead(app, stored, stored);
      const updated = setupRepository.parse({ ...stored, ...latest });
      const changed =
        stored.fullName !== updated.fullName ||
        stored.sha !== updated.sha ||
        stored.branch !== updated.branch;
      const status = changed
        ? "changed"
        : !updated.canPublish
          ? "read_only"
          : stored.canPublish
            ? "ready"
            : "changed";
      return { status, repository: updated };
    } catch (error) {
      if (error instanceof WorkspaceError) {
        if (error.code === "GITHUB_ACCESS")
          return { status: "revoked", repository: null };
        if (error.code === "GITHUB_CHANGED" || error.code === "GITHUB_EMPTY")
          return { status: "changed", repository: null };
      }
      return { status: "unknown", repository: null };
    }
  }
  return {
    configured: Boolean(app && cache),
    routes,
    verify,
    review: (site: string, selected: SetupRepository, used: number[]) =>
      githubRequest(async () => {
        if (!app) throw new WorkspaceError(409, "GITHUB_UNAVAILABLE");
        return recoverRepository(app, site, selected, used);
      }),
    alternative: (
      site: string,
      selected: Awaited<ReturnType<typeof candidate>>,
      used: number[],
    ) =>
      githubRequest(async () => {
        if (!app) throw new WorkspaceError(409, "GITHUB_UNAVAILABLE");
        return findSiteRepository(app, site, selected, used);
      }),
    check: async (repo: SetupRepository) => (await verify(repo)).status,
    begin: (...params: Parameters<typeof begin>) =>
      githubRequest(() => begin(...params)),
    choices: (
      session: string,
      owner: string,
      site: Scope,
      prior: SetupRepository | null,
      refresh?: boolean,
    ): Promise<SetupGithubChoices> =>
      githubRequest(async () => {
        const verified = await grant(
          session,
          owner,
          site,
          prior,
          refresh === true,
        );
        return {
          login: verified?.login ?? null,
          options: verified?.options ?? [],
        };
      }),
    candidate: (...params: Parameters<typeof candidate>) =>
      githubRequest(() => candidate(...params)),
    select: (
      ...params: Parameters<typeof candidate>
    ): Promise<SetupRepository> =>
      githubRequest(async () => {
        if (!app) throw new WorkspaceError(409, "GITHUB_UNAVAILABLE");
        const selected = await candidate(...params);
        const head = await repositoryHead(app, selected, selected);
        return setupRepository.parse({ ...selected, ...head });
      }),
    clear: (session: string, owner: string, site: Scope) =>
      githubRequest(async () => {
        const flow = await cache?.send("GETDEL", [current(session, site)]);
        if (flow) await cache?.del(key("selection", session, owner, flow));
      }),
    close: () => cache?.close(),
  };
}
export type SetupGithub = ReturnType<typeof setupGithub>;
