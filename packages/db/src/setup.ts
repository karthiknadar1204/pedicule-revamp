import { user } from "./auth-schema";
import { isDeepStrictEqual } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import {
  setupProperty,
  websiteIdentity,
  normalizeWebsite,
  type CurrentUser,
  type Qualification,
  type SetupState,
  type SetupLaunch,
  type SetupSummary,
  type SetupPreferences,
  type SetupRepository,
  type RepositoryReview,
} from "@repo/contracts";
import type { Database } from "./index";
import { tenant, setScope, required, WorkspaceError, type Tx } from "./tenant";
import { projects } from "./workspace-schema";
import { siteProfiles, projectDomains, siteReads } from "./site-schema";
import { inventories } from "./inventory-schema";
import { scopeChanged, queueProfile, type Site } from "./inventory";
import { readGoogleLinks } from "./google-service";
import { googleGrants, searchDaily } from "./google-schema";
import { connections } from "./provider-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { onboardingRoute } from "./automation";
import { workspaceService } from "./workspaces";
import {
  editorial,
  preferences,
  marketName,
  launchAge,
  inferredMarket,
} from "./setup-rules";
import type { WebsiteSetup } from "./setup-types";
import { researchRuns } from "./research-schema";
import { researchService } from "./research-service";
import { researchAuthorization } from "./research-input";

const summaryFields = {
  workspaceId: projects.workspaceId,
  projectId: projects.id,
  name: projects.name,
  url: siteProfiles.url,
  active: sql<boolean>`coalesce(${siteProfiles.setup}->'launch'->>'status' in ('queued','running','waiting','complete'),false)`,
};
function directory(tx: Tx, workspaceId: string) {
  return tx
    .select(summaryFields)
    .from(projects)
    .innerJoin(
      siteProfiles,
      and(
        eq(projects.id, siteProfiles.projectId),
        eq(projects.workspaceId, siteProfiles.workspaceId),
      ),
    )
    .where(eq(projects.workspaceId, workspaceId))
    .orderBy(desc(projects.createdAt));
}
function requireOwner(role: string) {
  if (role !== "owner") throw new WorkspaceError(403, "OWNER_ONLY");
}
export function setupDirectory(database: Database, actor: CurrentUser) {
  const service = workspaceService(database, actor);
  const { scoped, audit } = tenant(database, actor);
  const workspaces = async () =>
    (await service.listWorkspaces()).filter((w) => w.role === "owner");
  async function list() {
    const rows = await Promise.all(
      (await workspaces()).map((w) =>
        scoped(w.id, null, "read", (tx) => directory(tx, w.id)),
      ),
    );
    return rows.flat().sort((a, b) => Number(a.active) - Number(b.active));
  }
  async function open(
    q: Qualification,
    input: { workspaceId?: string; projectId?: string },
  ): Promise<SetupSummary> {
    if (!q.canContinue) throw new WorkspaceError(409, "QUALIFICATION_REQUIRED");
    const url = required(normalizeWebsite(q.url));
    const owned = await workspaces();
    const w = required(
      owned.find((w) =>
        input.workspaceId ? w.id === input.workspaceId : w.personal,
      ),
    ).id;
    return scoped(w, null, "write", async (tx, role) => {
      requireOwner(role);
      const sites = await directory(tx, w);
      const existing = sites.find(
        (s) => websiteIdentity(s.url) === websiteIdentity(q.url),
      );
      if (existing) return existing;
      if (input.projectId && sites.some((s) => s.projectId === input.projectId))
        throw new WorkspaceError(409, "PRIMARY_DOMAIN_SET");
      const fields = { id: projects.id, name: projects.name };
      const project = input.projectId
        ? required(
            (
              await tx
                .select(fields)
                .from(projects)
                .where(
                  and(
                    eq(projects.workspaceId, w),
                    eq(projects.id, input.projectId),
                  ),
                )
            )[0],
          )
        : required(
            (
              await tx
                .insert(projects)
                .values({
                  workspaceId: w,
                  name: (q.company || url.hostname).slice(0, 80),
                })
                .returning(fields)
            )[0],
          );
      const scope = { workspaceId: w, projectId: project.id };
      await setScope(tx, actor.id, w, project.id, "");
      if (!input.projectId)
        await audit(tx, w, project.id, "project.created", project.name);
      const locale = inferredMarket({ market: "", language: "" }, q, null);
      await tx.insert(siteProfiles).values({
        ...scope,
        url: url.href,
        hostname: url.hostname,
        market: marketName(locale.country),
        language: locale.language,
        setup: { qualification: q, inspection: randomUUID() },
      });
      await tx
        .insert(projectDomains)
        .values({ ...scope, hostname: url.hostname });
      const job = await tx.execute<{ status: string }>(
        sql`select pedicule.queue_site(${w},${project.id},null) as status`,
      );
      if (!["queued", "pending"].includes(required(job.rows[0]).status))
        throw new WorkspaceError(429, "WEBSITE_LIMIT");
      return { ...scope, url: url.href, name: project.name, active: false };
    });
  }
  return { list, open };
}

async function facts(tx: Tx, scope: ProviderScope, site: Site) {
  const [scan] = await tx
    .select()
    .from(inventories)
    .where(matches(scope, inventories));
  const current = scan && !scopeChanged(site, scan) ? scan : null;
  const [latest] = await tx
    .select({ data: siteReads.data })
    .from(siteReads)
    .where(matches(scope, siteReads))
    .orderBy(desc(siteReads.readAt))
    .limit(1);
  const inventory: SetupState["inventory"] = !current
    ? "missing"
    : current.status === "running" || current.status === "queued"
      ? "scanning"
      : current.status === "failed" ||
          current.status === "cancelled" ||
          current.profileStatus === "failed" ||
          current.profileStatus === "uncertain"
        ? "failed"
        : !current.snapshot
          ? "missing"
          : !current.profile ||
              current.profileStatus === "running" ||
              current.profileStatus === "queued"
            ? "profile"
            : "ready";
  return {
    preferences: preferences(
      site,
      latest?.data ?? null,
      current?.profile ?? null,
    ),
    inventory,
    snapshot: current?.snapshot,
    published: current?.snapshot?.digest.oldestDate ?? null,
  };
}
type Live = {
  github: SetupState["github"];
  google?: SetupState["google"];
  available: boolean;
};
async function siteProof(tx: Tx, scope: ProviderScope, site: Site) {
  const [proof] = await tx
    .select({
      verified: sql<boolean>`pedicule.host_verified(${scope.workspaceId},${scope.projectId},${site.hostname})`,
      name: projects.name,
    })
    .from(projects)
    .where(
      and(
        eq(projects.workspaceId, scope.workspaceId),
        eq(projects.id, scope.projectId),
      ),
    );
  return required(proof);
}

async function launchProgress(
  tx: Tx,
  scope: ProviderScope,
  launch: WebsiteSetup["launch"],
  inventory: SetupState["inventory"],
): Promise<SetupLaunch | null> {
  if (!launch) return null;
  const { id, status, stage, error } = launch;
  if (launch.researchAuthorization && stage === "research") {
    const [research] = await tx
      .select({
        status: researchRuns.status,
        step: researchRuns.step,
        reason: researchRuns.reason,
        measured: sql<number>`coalesce((${researchRuns.result}->>'measured')::int,0)`,
        passed: sql<number>`coalesce((${researchRuns.result}->>'passed')::int,0)`,
      })
      .from(researchRuns)
      .where(and(matches(scope, researchRuns), eq(researchRuns.id, id)));
    if (research)
      return {
        id,
        stage,
        error,
        research,
        status:
          research.status === "completed" || research.status === "skipped"
            ? "complete"
            : research.status,
      };
  }
  const pending =
    status === "waiting" ||
    (status === "queued" && launch.researchAuthorization);
  if (!pending || !["website", "profile", "repository"].includes(stage))
    return { id, status, stage, error };
  if (status === "waiting" && inventory === "failed")
    return { id, status: "failed", stage, error: "INVENTORY_FAILED" };
  const next =
    inventory === "ready"
      ? launch.researchAuthorization
        ? "research"
        : "repository"
      : inventory === "profile"
        ? "profile"
        : "website";
  return { id, status, stage: next, error };
}

async function snapshot(tx: Tx, scope: ProviderScope, site: Site, live: Live) {
  const setup = site.setup ?? {};
  const { name, verified } = await siteProof(tx, scope, site);
  const route = await onboardingRoute(tx, scope);
  const [dfs] = await tx
    .select({ id: connections.id, version: connections.version })
    .from(connections)
    .where(
      and(
        matches(scope, connections),
        eq(connections.supplier, "dataforseo"),
        eq(connections.status, "verified"),
        sql`pedicule.connection_granted(${scope.workspaceId},${scope.projectId},${connections.ownerId})`,
      ),
    )
    .orderBy(desc(connections.updatedAt))
    .limit(1);
  const grants = await tx
    .select({
      id: googleGrants.id,
      services: googleGrants.services,
      reconnect: googleGrants.reconnect,
    })
    .from(googleGrants)
    .where(
      and(
        eq(googleGrants.workspaceId, scope.workspaceId),
        sql`${googleGrants.sealed} is not null`,
      ),
    );
  const links = await readGoogleLinks(tx, scope.workspaceId, scope.projectId);
  const link = links.find((l) => l.property.service === "search");
  const authorized = grants.filter((g) => g.services.includes("search"));
  const stored: SetupState["google"] = link
    ? !setupProperty(site.url, link.property)
      ? "mismatch"
      : link.error === "reconnect" ||
          link.error === "forbidden" ||
          !authorized.some((g) => g.id === link.grantId && !g.reconnect)
        ? "revoked"
        : "ready"
    : authorized.some((g) => !g.reconnect)
      ? "connected"
      : authorized.length
        ? "revoked"
        : "missing";
  const google = live.google && live.google !== "ready" ? live.google : stored;
  const {
    preferences: pref,
    inventory,
    published,
  } = await facts(tx, scope, site);
  let earliest: string | null = null;
  if (link && google === "ready") {
    const [row] = await tx
      .select({ first: sql<string | null>`min(${searchDaily.date})::text` })
      .from(searchDaily)
      .where(
        and(
          eq(searchDaily.linkId, link.id),
          eq(searchDaily.published, true),
          sql`${searchDaily.impressions}>0`,
        ),
      );
    earliest =
      [setup.search?.linkId === link.id ? setup.search.date : null, row?.first]
        .filter((s): s is string => !!s)
        .sort()[0] ?? null;
  }
  const age = launchAge(setup, earliest, published);
  const repository = setup.repository ?? null;
  const inspection = setup.repositoryReview?.inspection;
  const changed =
    !!inspection &&
    (inspection.sha !== repository?.sha ||
      inspection.site !== site.url ||
      live.github === "changed");
  const github: SetupState["github"] =
    setup.reconnect && !repository
      ? "revoked"
      : setup.githubJob &&
          (live.github === "ready" || live.github === "read_only")
        ? live.available
          ? "checking"
          : "queued"
        : live.github !== "ready"
          ? live.github
          : changed
            ? "changed"
            : setup.repositoryReview?.verdict === "mismatch"
              ? "mismatch"
              : inspection &&
                  (!verified ||
                    inspection.proposal ||
                    inspection.identity.verdict !== "match" ||
                    inspection.preview?.status !== "complete")
                ? "unknown"
                : setup.repositoryReview?.verdict === "failed"
                  ? "unknown"
                  : live.github;
  const providers = { model: !!route, research: !!dfs };
  const revision = createHash("sha256")
    .update(
      JSON.stringify([
        scope.workspaceId,
        scope.projectId,
        site.url,
        repository,
        link?.id,
        route?.pin,
        dfs,
      ]),
    )
    .digest("hex");
  const step =
    !repository || github !== "ready"
      ? "github"
      : google !== "ready"
        ? "google"
        : !route || !dfs
          ? "providers"
          : !verified
            ? "website"
            : "activate";
  const canActivate = step === "activate" && live.available;
  const launch = setup.launch;
  const progress = await launchProgress(tx, scope, launch, inventory);
  const active =
    (progress?.status !== "failed" || !!progress.research) &&
    !!launch &&
    launch.revision === revision &&
    step === "activate" &&
    launch.status !== "failed";
  const state: SetupState = {
    ...scope,
    name,
    active,
    url: site.url,
    verified,
    qualification: setup.qualification ?? null,
    inspection: setup.inspection
      ? "pending"
      : setup.inspectionFailed
        ? "failed"
        : setup.qualification && setup.age
          ? "complete"
          : "missing",
    preferences: pref,
    age,
    github,
    repository,
    reconnect: setup.reconnect ?? null,
    repositoryReview: changed ? null : (setup.repositoryReview ?? null),
    google,
    providers,
    inventory,
    revision,
    step,
    canActivate,
    launch: progress,
  };
  return state;
}
export function setupService(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
) {
  const { scoped } = tenant(database, actor);
  const { workspaceId, projectId } = scope;
  function access<T>(
    mode: "read" | "write",
    fn: (tx: Tx, site: Site, setup: WebsiteSetup) => Promise<T>,
  ) {
    return scoped(workspaceId, projectId, mode, async (tx, role) => {
      requireOwner(role);
      const [site] = await tx
        .select()
        .from(siteProfiles)
        .where(matches(scope, siteProfiles));
      return fn(tx, required(site), site?.setup ?? {});
    });
  }
  async function save(tx: Tx, setup: WebsiteSetup) {
    await tx
      .update(siteProfiles)
      .set({ setup })
      .where(matches(scope, siteProfiles));
  }
  function edit(changes: Partial<SetupPreferences>) {
    return access("write", async (tx, site, setup) => {
      const old = (await facts(tx, scope, site)).preferences;
      const pref = { ...old, ...changes };
      const business =
        changes.company !== undefined || changes.description !== undefined;
      await tx
        .update(siteProfiles)
        .set({
          ...(business
            ? {
                company: pref.company,
                description: pref.description,
                editedAt: new Date(),
              }
            : {}),
          market: marketName(pref.country),
          language: pref.language,
          setup: { ...setup, editorial: editorial(pref) },
        })
        .where(matches(scope, siteProfiles));
    });
  }
  function inspect() {
    return access("write", async (tx, _site, setup) => {
      if (setup.inspection) return setup.inspection;
      if (setup.qualification && setup.age) return;
      const inspection = randomUUID();
      await save(tx, { ...setup, inspection, inspectionFailed: undefined });
      return inspection;
    });
  }
  function inspected(
    id: string,
    q: Qualification,
    age: Required<WebsiteSetup>["age"],
  ) {
    return access("write", async (tx, site, setup) => {
      if (
        id !== setup.inspection ||
        websiteIdentity(site.url) !== websiteIdentity(q.url)
      )
        return;
      const { inspection, ...prior } = setup;
      await save(tx, { ...prior, qualification: q, age });
    });
  }
  function repositoryInputs() {
    return access("read", async (tx, site) => {
      const { preferences: pref, snapshot } = await facts(tx, scope, site);
      const { name, verified } = await siteProof(tx, scope, site);
      const pages =
        snapshot && snapshot.source !== "repo" ? snapshot.pages : [];
      return {
        site: site.url,
        exclusions: site.exclusions,
        brand: pref.company || name,
        verified,
        pages: pages.map(({ url, title, h1, headings, links, navigation }) => ({
          url,
          title,
          h1,
          headings,
          links,
          navigation,
        })),
      };
    });
  }
  async function previous() {
    const selected = await access("read", async (_tx, _site, setup) =>
      setup.repository?.ownerId === actor.id ? setup.repository : null,
    );
    const spaces = await workspaceService(database, actor).listWorkspaces();
    const groups = await Promise.all(
      spaces
        .filter((w) => w.role === "owner")
        .map((w) =>
          scoped(w.id, null, "read", async (tx, role) => {
            requireOwner(role);
            return tx
              .select({
                repository: sql<SetupRepository>`${siteProfiles.setup}->'repository'`,
              })
              .from(siteProfiles)
              .where(
                and(
                  eq(siteProfiles.workspaceId, w.id),
                  w.id === workspaceId
                    ? sql`${siteProfiles.projectId} <> ${projectId}`
                    : undefined,
                  sql`${siteProfiles.setup}->'repository'->>'ownerId' = ${actor.id}`,
                ),
              );
          }),
        ),
    );
    const others = groups.flat();
    return {
      prior: selected ?? others[0]?.repository ?? null,
      used: others.map((row) => row.repository.repositoryId),
    };
  }
  function bind(
    value: SetupRepository | null,
    change: {
      expected: SetupRepository | null;
      completed?: { job: string; review: RepositoryReview };
    } | null,
  ) {
    const expected = change?.expected;
    const { job, review } = change?.completed ?? {};
    return access("write", async (tx, site, setup) => {
      if (value && value.ownerId !== actor.id)
        throw new WorkspaceError(403, "GITHUB_ACCESS");
      if (
        expected !== undefined &&
        !isDeepStrictEqual(expected, setup.repository ?? null)
      )
        throw new WorkspaceError(409, "SETUP_CHANGED");
      if (job && job !== setup.githubJob) return;
      const inspection = review?.inspection;
      if (
        inspection &&
        (inspection.sha !== value?.sha || inspection.site !== site.url)
      )
        throw new WorkspaceError(409, "SETUP_CHANGED");
      const same = isDeepStrictEqual(value, setup.repository ?? null);
      if (same && !review && value) return;
      const {
        launch,
        repository,
        githubJob,
        reconnect,
        repositoryReview,
        ...rest
      } = setup;
      if (!value) return save(tx, rest);
      const result = retainMismatch(
        value.repositoryId === repository?.repositoryId
          ? repositoryReview
          : undefined,
        review,
      );
      const keep =
        same &&
        (!result || result.verdict === "match") &&
        (!result?.inspection ||
          result.inspection.preview?.status === "pending" ||
          result.inspection.preview?.status === "complete");
      await save(tx, {
        ...rest,
        repository: value,
        githubJob:
          review?.inspection?.preview?.status === "pending"
            ? job
            : review || expected === undefined
              ? undefined
              : randomUUID(),
        repositoryReview: result,
        launch: keep ? launch : undefined,
      });
    }).catch((error) => {
      if ((error.cause ?? error).constraint === "setup_owner_repository")
        throw new WorkspaceError(409, "GITHUB_IN_USE");
      throw error;
    });
  }
  function githubEvent(
    installationId: number,
    event:
      GithubInstallationChange | { action: "initial" | "recheck"; removed: [] },
    expected?: SetupRepository,
    job?: string,
  ) {
    return access("write", async (tx, _site, setup) => {
      const repo = setup.repository;
      if (
        !repo ||
        repo.ownerId !== actor.id ||
        repo.installationId !== installationId ||
        (job !== undefined && setup.githubJob !== job) ||
        (expected && !isDeepStrictEqual(expected, repo))
      )
        return false;
      if (
        event.action === "added" ||
        event.action === "initial" ||
        event.action === "recheck"
      ) {
        if (
          setup.githubJob ||
          (event.action === "initial" && setup.repositoryReview) ||
          (event.action === "added" &&
            setup.repositoryReview?.verdict !== "mismatch")
        )
          return false;
        await save(tx, { ...setup, githubJob: randomUUID() });
        return true;
      }
      if (
        event.action === "removed" &&
        !event.removed.some((r) =>
          r.id !== undefined
            ? r.id === repo.repositoryId
            : r.fullName.toLowerCase() === repo.fullName.toLowerCase(),
        )
      )
        return false;
      const { repository, repositoryReview, launch, githubJob, ...rest } =
        setup;
      await save(tx, { ...rest, reconnect: repo.fullName });
      return false;
    });
  }
  function revoke(expected: SetupRepository, job?: string) {
    return githubEvent(
      expected.installationId,
      {
        action: "removed",
        removed: [{ id: expected.repositoryId, fullName: expected.fullName }],
      },
      expected,
      job,
    );
  }
  function repository(value: SetupRepository | null) {
    return bind(value, null);
  }
  function searched(linkId: string, date: string) {
    return access("write", async (tx, _site, setup) => {
      if (setup.search?.linkId === linkId && setup.search.date <= date) return;
      await save(tx, { ...setup, search: { linkId, date } });
    });
  }
  function activate(revision: string, live: Live, vault: string | undefined) {
    return access("write", async (tx, site, setup) => {
      const state = await snapshot(tx, scope, site, live);
      if (state.revision !== revision)
        throw new WorkspaceError(409, "SETUP_CHANGED");
      if (!state.canActivate) throw new WorkspaceError(409, "SETUP_INCOMPLETE");
      if (state.active) return false;
      const keys = await researchAuthorization(tx, scope, vault);
      if (!keys.data || !keys.models)
        throw new WorkspaceError(409, "RESEARCH_NOT_READY");
      await save(tx, {
        ...setup,
        launch: {
          id: randomUUID(),
          revision,
          researchAuthorization: keys.authorization,
          status: "queued",
          stage: "website",
          error: null,
        },
      });
      return true;
    });
  }
  async function authorizedLaunch(
    tx: Tx,
    site: Site,
    id: string,
    live: Live,
    vault: string | undefined,
  ) {
    const launch = site.setup?.launch;
    if (
      !launch?.researchAuthorization ||
      launch.id !== id ||
      launch.status !== "queued" ||
      live.google !== "ready"
    )
      return null;
    const state = await snapshot(tx, scope, site, live);
    if (!state.canActivate || state.revision !== launch.revision) return null;
    const keys = await researchAuthorization(tx, scope, vault);
    return keys.authorization === launch.researchAuthorization
      ? { state, launch }
      : null;
  }
  function prepareResearch(id: string, live: Live, vault: string | undefined) {
    return access("write", async (tx, site, setup) => {
      const consent = await authorizedLaunch(tx, site, id, live, vault);
      if (!consent) throw new WorkspaceError(409, "SETUP_CHANGED");
      const { state, launch } = consent;
      if (state.inventory === "failed")
        throw new WorkspaceError(409, "INVENTORY_FAILED");
      if (state.inventory === "ready") return true;
      if (state.inventory !== "profile") return false;
      const [scan] = await tx
        .select({
          status: inventories.profileStatus,
          locked: inventories.profileLocked,
        })
        .from(inventories)
        .where(matches(scope, inventories));
      if (scan?.status === "queued" || scan?.status === "running") return false;
      if (!scan || scan.locked || launch.stage === "profile")
        throw new WorkspaceError(409, "INVENTORY_FAILED");
      await tx
        .update(inventories)
        .set(queueProfile())
        .where(matches(scope, inventories));
      await save(tx, { ...setup, launch: { ...launch, stage: "profile" } });
      return false;
    });
  }
  function firstResearch(id: string, live: Live, vault: string | undefined) {
    return researchService(database, actor, scope, vault).firstRun(
      id,
      async (tx) => {
        const [site] = await tx
          .select()
          .from(siteProfiles)
          .where(matches(scope, siteProfiles));
        if (!site) return false;
        const consent = await authorizedLaunch(tx, site, id, live, vault);
        if (consent?.state.inventory !== "ready") return false;
        await save(tx, {
          ...site.setup,
          launch: { ...consent.launch, status: "waiting", stage: "research" },
        });
        return true;
      },
    );
  }
  function failed(id: string, error?: string) {
    return access("write", async (tx, _site, setup) => {
      if (setup.githubJob === id) {
        const review = setup.repositoryReview;
        if (review?.inspection?.preview?.status === "pending") {
          return save(tx, {
            ...setup,
            githubJob: undefined,
            launch: undefined,
            repositoryReview: {
              ...review,
              inspection: {
                ...review.inspection,
                preview: {
                  status: "failed",
                  reason: "The build could not finish. Recheck the repository.",
                },
              },
            },
          });
        }
        return save(tx, {
          ...setup,
          githubJob: undefined,
          launch: undefined,
          repositoryReview: retainMismatch(setup.repositoryReview, {
            verdict: "failed",
            named: 0,
            found: 0,
            matches: 0,
            previous: null,
          }),
        });
      }
      if (setup.inspection === id)
        return save(tx, {
          ...setup,
          inspection: undefined,
          inspectionFailed: true,
        });
      const { launch } = setup;
      if (launch?.id !== id || launch.status !== "queued") return;
      await save(tx, {
        ...setup,
        launch: {
          ...launch,
          status: "failed",
          error: error ?? "SETUP_INTERRUPTED",
        },
      });
    });
  }
  function advance(id: string, live: Live) {
    return access("write", async (tx, site, setup) => {
      const launch = setup.launch;
      if (
        launch?.id !== id ||
        launch.status !== "queued" ||
        launch.researchAuthorization
      )
        return;
      const state = await snapshot(tx, scope, site, live);
      const stale = state.revision !== launch.revision || !state.canActivate;
      const stage =
        state.inventory === "ready"
          ? "repository"
          : state.inventory === "profile"
            ? "profile"
            : "website";
      const error = stale
        ? "SETUP_CHANGED"
        : state.inventory === "failed"
          ? "INVENTORY_FAILED"
          : null;
      await save(tx, {
        ...setup,
        launch: {
          ...launch,
          status: error ? "failed" : "waiting",
          stage,
          error,
        },
      });
    });
  }
  return {
    edit,
    repository,
    bind,
    revoke,
    githubEvent,
    repositoryInputs,
    previous,
    inspect,
    inspected,
    searched,
    activate,
    prepareResearch,
    firstResearch,
    advance,
    failed,
    current: () =>
      access("read", async (tx, site) => ({
        site: site.url,
        verified: (await siteProof(tx, scope, site)).verified,
        setup: site.setup ?? {},
      })),
    state: (live: Live) =>
      access("read", (tx, site) => snapshot(tx, scope, site, live)),
  };
}
function retainMismatch(
  previous: RepositoryReview | undefined,
  current: RepositoryReview | undefined,
) {
  if (
    previous?.verdict === "mismatch" &&
    (!current || current.verdict === "unknown" || current.verdict === "failed")
  )
    return previous;
  return current;
}
type GithubInstallationChange = {
  action: "added" | "removed" | "deleted" | "suspend";
  removed: { id?: number; fullName: string }[];
};
export async function githubInstallationEvent(
  database: Database,
  installationId: number,
  event: GithubInstallationChange,
) {
  const { rows } = await database.db.execute<
    ProviderScope & { ownerId: string }
  >(
    sql`select "workspaceId","projectId","ownerId" from pedicule.github_projects(${installationId})`,
  );
  const queued: string[] = [];
  for (const { workspaceId, projectId, ownerId } of rows) {
    const actor = await setupActor(database, ownerId);
    if (!actor) continue;
    const service = setupService(database, actor, { workspaceId, projectId });
    if (await service.githubEvent(installationId, event))
      queued.push(projectId);
  }
  return queued;
}
export type PendingSetup = ProviderScope & {
  ownerId: string;
  inspection: string | null;
  activation: string | null;
  review: string | null;
};
export async function pendingSetups(database: Database) {
  const { rows } = await database.db.execute<PendingSetup>(
    sql`select *,null::text as review from pedicule.setup_pending()
    union all select "workspaceId","projectId","ownerId",null,null,review from pedicule.github_projects(null)`,
  );
  return rows;
}

export async function setupActor(database: Database, ownerId: string) {
  const [actor] = await database.db
    .select({ id: user.id, name: user.name, email: user.email })
    .from(user)
    .where(and(eq(user.id, ownerId), eq(user.emailVerified, true)));
  return actor;
}
