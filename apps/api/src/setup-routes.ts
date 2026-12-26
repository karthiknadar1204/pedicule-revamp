import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { z } from "zod/mini";
import {
  normalizeWebsite,
  websiteIdentity,
  resourceId,
  setupAddress,
  setupEdit,
  setupRepositoryOption,
  type SetupState,
  type SetupRepository,
} from "@repo/contracts";
import {
  setupDirectory,
  setupService,
  WorkspaceError,
  googleService,
  type Database,
} from "@repo/db";
import { json, id } from "./validation";
import type { Identity, Reporting } from "./google-routes";
import { verifySearch } from "./setup-google";
import type { WorkflowControl } from "./workflows";
import type { SetupGithub } from "./setup-github";
import {
  pendingQualification,
  clearQualification,
} from "./qualification-routes";

const empty = z.strictObject({});
const activate = z.strictObject({
  firstResearch: z.literal(true),
  revision: z.string().check(z.regex(/^[0-9a-f]{64}$/)),
});
type Service = ReturnType<typeof setupService>;
type Variables = Identity & {
  service: Service;
  scope: { workspaceId: string; projectId: string };
  view: (
    refresh?: boolean | "recheck",
    google?: SetupState["google"],
  ) => Promise<SetupState>;
  search: (connect: boolean) => Promise<SetupState["google"]>;
};
export function setupRoutes(
  database: Database,
  secret: string,
  vault: string | undefined,
  google: Reporting,
  github: SetupGithub,
  workflows: WorkflowControl | undefined,
) {
  const api = new Hono<{ Variables: Variables }>();
  api.onError((e, c) => {
    if (e instanceof WorkspaceError) return c.json({ code: e.code }, e.status);
    if (e instanceof HTTPException && e.status === 400)
      return c.json({ code: "INVALID_INPUT" }, 400);
    if (e instanceof HTTPException && e.status === 404) return c.notFound();
    throw e;
  });
  const notify = async (projectId: string) =>
    workflows
      ?.setup?.(projectId)
      .catch(() =>
        console.warn(JSON.stringify({ event: "setup_dispatch_pending" })),
      );
  async function refreshBinding(
    service: Service,
    repo: SetupRepository,
    projectId: string,
    review: "initial" | "recheck" | null,
  ) {
    const { status, repository } = await github.verify(repo);
    if (status === "revoked") await service.revoke(repo);
    if (
      repository &&
      ((review === "recheck" && status === "changed") ||
        ((repository.fullName !== repo.fullName ||
          (repo.canPublish && !repository.canPublish)) &&
          repository.sha === repo.sha &&
          repository.branch === repo.branch))
    ) {
      await service.bind(repository, { expected: repo });
      await notify(projectId);
      return repository.canPublish
        ? ("ready" as const)
        : ("read_only" as const);
    }
    if (
      review &&
      (status === "ready" || status === "read_only") &&
      (await service.githubEvent(
        repo.installationId,
        { action: review, removed: [] },
        repo,
      ))
    )
      await notify(projectId);
    return status;
  }
  const limit = bodyLimit({ maxSize: 32768 });
  api.get("/setup", async (c) =>
    c.json({ projects: await setupDirectory(database, c.var.actor).list() }),
  );
  api.post("/setup", limit, json(setupAddress), async (c) => {
    const data = c.req.valid("json");
    const pending = await pendingQualification(c, secret);
    const directory = setupDirectory(database, c.var.actor);
    if (!pending) {
      const identity = websiteIdentity(data.url);
      const existing = (await directory.list()).filter(
        (s) =>
          identity &&
          (!data.workspaceId || s.workspaceId === data.workspaceId) &&
          (!data.projectId || s.projectId === data.projectId) &&
          websiteIdentity(s.url) === identity,
      );
      if (existing.length === 1) return c.json(existing[0]!);
      throw new WorkspaceError(409, "QUALIFICATION_REQUIRED");
    }
    if (
      !pending.canContinue ||
      normalizeWebsite(data.url)?.href !== pending.url
    )
      throw new WorkspaceError(409, "QUALIFICATION_REQUIRED");
    const current = await directory.open(pending, data);
    await notify(current.projectId);
    clearQualification(c);
    return c.json(current);
  });
  const project = api.basePath(
    "/workspaces/:workspaceId/projects/:projectId/setup",
  );
  project.use("*", limit, async (c, next) => {
    const workspaceId = id(c.req.param("workspaceId") ?? "", resourceId),
      projectId = id(c.req.param("projectId") ?? "", resourceId);
    const service = setupService(database, c.var.actor, {
      workspaceId,
      projectId,
    });
    const search = async (connect: boolean) =>
      verifySearch(
        googleService(database, c.var.actor, workspaceId, projectId, vault),
        service,
        google,
        (await service.current()).site,
        connect,
      );
    c.set("scope", { workspaceId, projectId });
    c.set("service", service);
    c.set("search", search);
    c.set("view", async (refresh, googleStatus) => {
      const { setup, site, verified } = await service.current();
      const repo = setup.repository;
      if (refresh === "recheck" && (!repo || repo.ownerId !== c.var.actor.id))
        throw new WorkspaceError(409, "GITHUB_ACCESS");
      const prior = setup.repositoryReview;
      const needsCheck = prior?.inspection
        ? prior.inspection.site !== site ||
          (verified && prior.inspection.preview?.status === "unverified")
        : prior?.verdict === "match" || prior?.verdict === "unknown";
      const review = setup.githubJob
        ? null
        : refresh === "recheck" || needsCheck
          ? "recheck"
          : prior
            ? null
            : "initial";
      const available =
        !!workflows?.setup && (await workflows.health()) === "ready";
      const git: SetupState["github"] | Promise<SetupState["github"]> =
        !github.configured
          ? "disabled"
          : !repo
            ? "missing"
            : repo.ownerId !== c.var.actor.id
              ? "revoked"
              : refresh
                ? refreshBinding(service, repo, projectId, review)
                : repo.canPublish
                  ? "ready"
                  : "read_only";
      const [githubStatus, property] = await Promise.all([
        git,
        refresh === true && google ? search(false) : googleStatus,
      ]);
      return service.state({
        github: githubStatus,
        google: property,
        available,
      });
    });
    await next();
  });
  project.get("/", async (c) =>
    c.json(await c.var.view(c.req.query("refresh") === "1")),
  );
  project.post("/inspect", json(empty), async (c) => {
    if (await c.var.service.inspect()) await notify(c.req.param("projectId"));
    return c.json({ ok: true }, 202);
  });
  project.patch("/", json(setupEdit), async (c) => {
    await c.var.service.edit(c.req.valid("json"));
    return c.json(await c.var.view());
  });
  project.post("/google", json(empty), async (c) => {
    const result = await c.var.search(true);
    return c.json(await c.var.view(false, result));
  });
  project.post(
    "/github/begin",
    json(
      z.strictObject({
        install: z.boolean(),
        handoff: z.optional(z.string().check(z.regex(/^[\w-]{43}$/))),
      }),
    ),
    async (c) => {
      await c.var.service.current();
      return c.json({
        url: await github.begin(
          c.var.sessionId,
          c.req.param("workspaceId"),
          c.req.param("projectId"),
          c.req.valid("json").install,
          c.req.valid("json").handoff,
        ),
      });
    },
  );
  project.get("/github/preview/:id/:index/:side", async (c) => {
    const { id, index, side } = c.req.param();
    const { setup, site, verified } = await c.var.service.current();
    const inspection = setup.repositoryReview?.inspection,
      preview = inspection?.preview;
    if (
      !setup.repository ||
      setup.repository.ownerId !== c.var.actor.id ||
      !verified ||
      setup.githubJob ||
      inspection?.site !== site ||
      inspection.sha !== setup.repository.sha ||
      preview?.status !== "complete" ||
      preview.id !== id ||
      Date.parse(preview.expiresAt) <= Date.now() ||
      !/^\d$/.test(index) ||
      !["live", "build"].includes(side)
    )
      return c.notFound();
    const capture = preview.captures[Number(index)];
    if (!capture || (side === "live" && !capture.live)) return c.notFound();
    const data = await github.preview(id, Number(index), side);
    if (!data) return c.notFound();
    return c.body(new Uint8Array(Buffer.from(data, "base64")), 200, {
      "Content-Type": "image/png",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
  });
  project.get("/github", async (c) => {
    const { prior, used } = await c.var.service.previous();
    const result = await github.choices(
      c.var.sessionId,
      c.var.actor.id,
      c.var.scope,
      prior,
      c.req.query("refresh") === "1",
    );
    return c.json({
      ...result,
      options: result.options.filter((o) => !used.includes(o.repositoryId)),
    });
  });
  project.post("/github", json(setupRepositoryOption), async (c) => {
    const { prior, used } = await c.var.service.previous();
    const selected = c.req.valid("json");
    if (used.includes(selected.repositoryId))
      throw new WorkspaceError(409, "GITHUB_IN_USE");
    const { site, setup } = await c.var.service.current();
    const args = [
      c.var.sessionId,
      c.var.actor.id,
      c.var.scope,
      prior,
      selected,
    ] as const;
    let repo: SetupRepository;
    try {
      repo = await github.select(...args);
    } catch (error) {
      if (!(error instanceof WorkspaceError) || error.code !== "GITHUB_EMPTY")
        throw error;
      const candidate = await github.candidate(...args);
      const recovery = await github.alternative(site, candidate, used);
      if (!recovery.replacement) throw error;
      repo = recovery.replacement;
    }
    await c.var.service.bind(repo, { expected: setup.repository ?? null });
    await notify(c.var.scope.projectId);
    return c.json(await c.var.view());
  });
  project.post("/github/recheck", json(empty), async (c) =>
    c.json(await c.var.view("recheck")),
  );
  project.delete("/github", async (c) => {
    await c.var.service.repository(null);
    await github.clear(c.var.sessionId, c.var.actor.id, c.var.scope);
    return c.json(await c.var.view());
  });
  project.post("/activate", json(activate), async (c) => {
    const { revision } = c.req.valid("json");
    const state = await c.var.view(true);
    if (state.revision !== revision || state.github === "changed")
      throw new WorkspaceError(409, "SETUP_CHANGED");
    if (!workflows?.setup || (await workflows.health()) !== "ready")
      throw new WorkspaceError(409, "SETUP_OFFLINE");
    if (!state.canActivate || !google)
      throw new WorkspaceError(409, "SETUP_INCOMPLETE");
    const queued = await c.var.service.activate(
      revision,
      {
        github: state.github,
        google: state.google,
        available: true,
      },
      vault,
    );
    if (queued) await notify(c.req.param("projectId"));
    return c.json(await c.var.view(), 202);
  });
  return api;
}
