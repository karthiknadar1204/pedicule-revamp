import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { z } from "zod/mini";
import {
  can,
  contentSetup,
  domainInput,
  googleMatch,
  repositorySelection,
  resourceId,
  type CurrentUser,
  type RepositoryOption,
} from "@repo/contracts";
import {
  contentService,
  crawlService,
  googleService,
  siteService,
  startWebsite,
  workspaceService,
  WorkspaceError,
  type Database,
} from "@repo/db";
import { repositoryAccess, GithubError, inspectRepository } from "@repo/github";
import type { Identity } from "./google-routes";
import type { GithubFlow } from "./github-routes";
import { id, json } from "./validation";

const start = z.strictObject({
  url: domainInput.shape.url,
  workspaceId: z.optional(resourceId),
});
const empty = json(z.strictObject({}));

async function access(db: Database, user: CurrentUser, w: string) {
  const entries = await workspaceService(db, user).listWorkspaces();
  const org = entries.find((x) => x.id === w);
  if (!org) throw new WorkspaceError(404, "NOT_FOUND");
  return can(org.role, "connections.manage");
}

export function contentRoutes(db: Database, github: GithubFlow) {
  const routes = new Hono<{ Variables: Identity }>();
  routes.onError((error, c) => {
    if (error instanceof HTTPException && error.status === 400)
      return c.json({ code: "INVALID_INPUT" }, 400);
    if (error instanceof HTTPException && error.status === 404)
      return c.notFound();
    if (error instanceof GithubError)
      return c.json(
        { code: error.code },
        error.code === "GITHUB_UNAVAILABLE" ? 503 : 409,
      );
    if (error instanceof WorkspaceError)
      return c.json(
        {
          code:
            error.code === "CONTENT_NOT_READY"
              ? "SETUP_INCOMPLETE"
              : error.code,
        },
        error.status,
      );
    throw error;
  });
  const limit = bodyLimit({ maxSize: 4096 });
  routes.post("/content/start", limit, json(start), async (c) => {
    const { workspaceId, url } = c.req.valid("json");
    const user = c.var.actor;
    const w =
      workspaceId ??
      (await workspaceService(db, user).listWorkspaces()).find(
        (ws) => ws.personal && ws.role === "owner",
      )?.id;
    if (!w) throw new WorkspaceError(404, "NOT_FOUND");
    return c.json(await startWebsite(db, user, w, url));
  });
  const base = "/workspaces/:workspaceId/projects/:projectId/content";
  const project = new Hono<{
    Variables: Identity & { setup: ReturnType<typeof services> };
  }>();
  function services(
    user: CurrentUser,
    w: string,
    p: string,
    s: string,
    manage: boolean,
  ) {
    const store = contentService(db, user, w, p);
    const site = siteService(db, user, w, p);
    const crawls = crawlService(db, user, w, p);
    const options = () => github.options(s, w, p);
    const clear = () => github.clear(s, w, p);
    const begin = (install: boolean) => github.begin(s, w, p, install, null);
    const google = googleService(db, user, w, p, undefined);
    const ready = () => {
      if (!github.config) throw new GithubError("GITHUB_UNAVAILABLE");
      return github.config;
    };
    async function inspect(repo: RepositoryOption, login: string | null) {
      const [website, report] = await Promise.all([site.get(), crawls.get()]);
      if (
        !website?.monitoringAllowed ||
        report.status !== "completed" ||
        !report.pages.length
      )
        throw new WorkspaceError(409, "SETUP_INCOMPLETE");
      const result = await inspectRepository(ready(), repo, login, {
        hostname: website.hostname,
        brand: website.profile.company || website.read?.name || "",
        sitePages: report.pages,
      });
      if (result.report.status === "unrelated")
        throw new WorkspaceError(409, "UNRELATED_REPOSITORY");
      return result;
    }
    return {
      store,
      site,
      crawls,
      google,
      options,
      begin,
      manage,
      clear,
      inspect,
    };
  }
  project.use("*", limit, async (c, next) => {
    const { actor, sessionId } = c.var;
    const w = id(c.req.param("workspaceId") ?? "", resourceId);
    const p = id(c.req.param("projectId") ?? "", resourceId);
    const manage = await access(db, actor, w);
    if (c.req.method !== "GET" && !manage)
      throw new WorkspaceError(403, "FORBIDDEN");
    c.set("setup", services(actor, w, p, sessionId, manage));
    await next();
  });
  project.get("/", async (c) => {
    const { store, site, crawls, google, options, manage } = c.var.setup;
    const [website, current, choice] = await Promise.all([
      site.get(),
      store.get(),
      manage ? options() : null,
    ]);
    const accessState =
      current.repository && github.config
        ? repositoryAccess(github.config, current.repository)
        : null;
    const [report, status] = website
      ? await Promise.all([crawls.get(), google.status()])
      : [null, null];
    const grant = await accessState;
    if (current.repository && grant && grant !== "active") {
      current.launch = "cancelled";
      current.repository.report.status = "attention";
      current.repository.report.reason =
        grant === "revoked"
          ? "GitHub access was removed or suspended. Restore access and recheck the repository."
          : "GitHub access could not be verified. Recheck before activating.";
    }
    return c.json(
      contentSetup.parse({
        ...current,
        url: website?.url ?? null,
        verified: !!website?.monitoringAllowed,
        reviewed: !!website?.profile.reviewed,
        discovered: !!(
          website?.profile.reviewed ||
          website?.read?.status === "ready" ||
          website?.read?.status === "redirected" ||
          report?.pages.length
        ),
        crawl: report?.status ?? "idle",
        pages: report?.pages.length ?? 0,
        google: !!status?.links.some(
          (l) =>
            l.property.service === "search" &&
            l.status !== "failed" &&
            googleMatch(website?.url ?? null, l.property),
        ),
        options: choice?.options ?? [],
        configured: !!github.config,
        manage,
      }),
    );
  });
  project.post("/discover", empty, async (c) => {
    await c.var.setup.site.request(null);
    return c.body(null, 202);
  });
  project.post(
    "/github",
    json(z.strictObject({ install: z.boolean() })),
    async (c) => {
      const { site, begin } = c.var.setup;
      if (!(await site.get())?.monitoringAllowed)
        throw new WorkspaceError(409, "SETUP_INCOMPLETE");
      return c.json({ url: await begin(c.req.valid("json").install) });
    },
  );
  project.post("/select", json(repositorySelection), async (c) => {
    const { options, inspect, clear, store } = c.var.setup;
    const choice = await options();
    if (!choice) throw new WorkspaceError(409, "GITHUB_EXPIRED");
    const input = c.req.valid("json");
    const selected = choice.options.find(
      (o) =>
        o.repositoryId === input.repositoryId &&
        o.installationId === input.installationId,
    );
    if (!selected) throw new WorkspaceError(403, "GITHUB_ACCESS");
    const { repository } = await store.get();
    const current = await store.connect(
      await inspect(selected, choice.login),
      repository,
    );
    await clear();
    return c.json(current);
  });
  project.post("/recheck", empty, async (c) => {
    const { store, inspect } = c.var.setup;
    const { repository } = await store.get();
    if (!repository) throw new WorkspaceError(409, "SETUP_INCOMPLETE");
    try {
      return c.json(
        await store.connect(await inspect(repository, null), repository),
      );
    } catch (error) {
      if (
        (error instanceof GithubError && error.code === "GITHUB_ACCESS") ||
        (error instanceof WorkspaceError &&
          error.code === "UNRELATED_REPOSITORY")
      )
        await store.disconnect(repository);
      throw error;
    }
  });
  project.post("/disconnect", empty, async (c) => {
    const { store, clear } = c.var.setup;
    const { repository } = await store.get();
    await clear();
    return c.json(await store.disconnect(repository));
  });
  project.post("/activate", empty, async (c) => {
    const { store, inspect } = c.var.setup;
    const { repository } = await store.get();
    if (!repository) throw new WorkspaceError(409, "SETUP_INCOMPLETE");
    const fresh = await inspect(repository, null);
    if (
      fresh.sha !== repository.sha ||
      fresh.branch !== repository.branch ||
      fresh.report.status !== repository.report.status
    )
      throw new GithubError("GITHUB_CHANGED");
    return c.json(await store.activate(repository), 202);
  });
  return routes.route(base, project);
}
