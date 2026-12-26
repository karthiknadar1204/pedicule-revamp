import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  qualification,
  setupRepository,
  type RepositoryPreview,
} from "@repo/contracts";
import {
  authSchema,
  contentService,
  dueResearchProjects,
  googleService,
  openDatabase,
  siteService,
  workspaceService,
  setupDirectory,
  setupService,
  pendingSetups,
} from "../src";
import { connect } from "../src/connection";
import { inventory, profile } from "./inventory-fixture";
import { projectCredential } from "./project-credential";
import { researchService } from "../src/research-service";
import { launchAge } from "../src/setup-rules";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED]) {
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Onboarding tests require local PostgreSQL");
}
const api = openDatabase(config),
  admin = connect(DATABASE_URL_UNPOOLED, 1);
const identity = () => ({
  id: randomUUID(),
  name: "Publisher",
  email: randomUUID() + "@example.org",
  emailVerified: true,
  createdAt: new Date(),
});
const owner = identity(),
  visitor = identity();
const accounts = workspaceService(api, owner);
const sites = setupDirectory(api, owner);
const unavailable = { github: "missing", available: false } as const;
function qualify(path: string) {
  return qualification.parse({
    url: "https://studio.example.org/" + path,
    checkedAt: new Date().toISOString(),
    verdict: "ready",
    destination: null,
    platform: "static",
    framework: "Astro",
    host: null,
    confidence: "medium",
    signals: ["Astro detected"],
    hasBlog: true,
    company: "Studio",
    country: "CA",
    language: "fr",
    confirmed: false,
    canContinue: true,
  });
}
async function workspace() {
  return (await accounts.createWorkspace("Studio")).id;
}
beforeAll(async () => {
  const { rows } = await api.db.execute(
    sql`select rolsuper, rolbypassrls from pg_roles where rolname=current_user`,
  );
  expect(rows[0]).toMatchObject({ rolsuper: false, rolbypassrls: false });
  await api.db.insert(authSchema.user).values([owner, visitor]);
});
afterAll(async () => {
  await admin`delete from "user" where id in (${owner.id},${visitor.id})`;
  await Promise.all([api.close(), admin.close()]);
});

test("concurrent callbacks share one project and inspection while independent folders resume by address", async () => {
  const workspaceId = await workspace();
  const first = qualify("courses");
  const before = await sites.list();
  await expect(
    sites.open({ ...first, canContinue: false }, { workspaceId }),
  ).rejects.toMatchObject({ code: "QUALIFICATION_REQUIRED" });
  expect(await sites.list()).toEqual(before);
  const rows = await Promise.all(
    Array.from({ length: 5 }, () => sites.open(first, { workspaceId })),
  );
  expect(new Set(rows.map((r) => r.projectId)).size).toBe(1);
  const primary = rows[0]!;
  const alias = await sites.open(
    { ...first, url: "https://www.studio.example.org/courses/" },
    { workspaceId },
  );
  expect(alias.projectId).toBe(primary.projectId);
  const second = await sites.open(qualify("store"), { workspaceId });
  expect(second.projectId).not.toBe(primary.projectId);
  expect(
    (await sites.list()).filter((s) => s.workspaceId === workspaceId),
  ).toHaveLength(2);
  expect(await sites.open(qualify("store/"), { workspaceId })).toEqual(second);
  const service = setupService(api, owner, primary);
  const jobs = (await pendingSetups(api)).filter(
    (s) => s.projectId === primary.projectId,
  );
  expect(jobs).toHaveLength(1);
  expect(await service.inspect()).toBe(jobs[0]!.inspection!);
  expect(await service.state(unavailable)).toMatchObject({
    preferences: { company: "Studio", country: "CA", language: "fr" },
    step: "github",
    verified: false,
    canActivate: false,
  });
  await expect(
    sites.open(qualify("other"), { workspaceId, projectId: second.projectId }),
  ).rejects.toMatchObject({ code: "PRIMARY_DOMAIN_SET" });
});

test("a monitoring project keeps its proof, profile, and project identity through setup and revocation", async () => {
  const workspaceId = await workspace();
  const projectId = (await accounts.createProject(workspaceId, "Existing")).id;
  const input = qualify("portfolio/");
  const monitor = siteService(api, owner, workspaceId, projectId);
  await monitor.add({ url: input.url });
  const hostname = new URL(input.url).hostname;
  await monitor.issue({ hostname, method: "dns" });
  await admin`update verification_challenges set verified_at=now(),checked_at=now() where project_id=${projectId}`;
  const row = await sites.open(input, { workspaceId });
  expect(row.projectId).toBe(projectId);
  const service = setupService(api, owner, { workspaceId, projectId });
  const initial = await service.state(unavailable);
  expect(initial.verified).toBe(true);
  const prior = await monitor.get();
  await service.edit({ company: "Atelier du Nord" });
  expect(await monitor.get()).toMatchObject({
    profile: {
      company: "Atelier du Nord",
      description: prior!.profile.description,
    },
    domains: prior!.domains,
  });
  await admin`update verification_challenges set last_error='missing' where project_id=${projectId}`;
  expect(await service.state(unavailable)).toMatchObject({
    verified: false,
    canActivate: false,
    preferences: { company: "Atelier du Nord" },
  });
  expect((await monitor.get())?.domains[0]?.status).toBe("invalid");
});

test("other workspaces cannot read or mutate setup and project editors cannot administer it", async () => {
  const workspaceId = await workspace();
  const { projectId } = await sites.open(qualify("public"), { workspaceId });
  const hidden = setupService(api, visitor, { workspaceId, projectId });
  const guest = setupDirectory(api, visitor);
  expect(await guest.list()).toEqual([]);
  await expect(
    guest.open(qualify("other"), { workspaceId }),
  ).rejects.toMatchObject({ status: 404 });
  for (const attempt of [
    hidden.current,
    hidden.previous,
    hidden.inspect,
    () => hidden.edit({ review: true }),
    () => hidden.repository(null),
  ]) {
    await expect(attempt()).rejects.toMatchObject({ status: 404 });
  }
  const wrong = setupService(api, owner, {
    workspaceId: await workspace(),
    projectId,
  });
  await expect(wrong.current()).rejects.toMatchObject({ status: 404 });
  const { token } = await accounts.invite(workspaceId, {
    role: "editor",
    email: visitor.email,
    projectIds: [projectId],
  });
  await workspaceService(api, visitor).accept(token);
  expect(await guest.list()).toEqual([]);
  await expect(hidden.current()).rejects.toMatchObject({ code: "OWNER_ONLY" });
  await expect(hidden.edit({ review: true })).rejects.toMatchObject({
    code: "OWNER_ONLY",
  });
  expect(
    (
      await setupService(api, owner, { workspaceId, projectId }).state(
        unavailable,
      )
    ).preferences.review,
  ).toBe(false);
});

test("repository selection survives resume, blocks duplicate assignment and rejects changed or revoked launch inputs", async () => {
  const workspaceId = await workspace();
  const first = setupService(
    api,
    owner,
    await sites.open(qualify("new"), { workspaceId }),
  );
  const second = setupService(
    api,
    owner,
    await sites.open(qualify("home"), { workspaceId }),
  );
  const target = setupRepository.parse({
    installationId: 123,
    repositoryId: 456,
    fullName: "studio/docs",
    branch: "main",
    sha: "a".repeat(40),
    login: "studio",
    ownerId: owner.id,
    githubUserId: 7,
    canPublish: true,
  });
  await first.repository(target);
  const sibling = setupService(
    api,
    owner,
    await sites.open(qualify("catalog"), { workspaceId: await workspace() }),
  );
  expect(await sibling.previous()).toEqual({
    prior: target,
    used: [target.repositoryId],
  });
  await expect(sibling.repository(target)).rejects.toMatchObject({
    code: "GITHUB_IN_USE",
  });
  const unrelated = setupService(
    api,
    visitor,
    await setupDirectory(api, visitor).open(qualify("visitor"), {}),
  );
  expect(await unrelated.previous()).toEqual({ prior: null, used: [] });
  const other = { ...target, repositoryId: 457, fullName: "studio/catalog" };
  await sibling.repository(other);
  expect(await sibling.previous()).toEqual({
    prior: other,
    used: [target.repositoryId],
  });
  expect(await first.previous()).toEqual({
    prior: target,
    used: [other.repositoryId],
  });
  await sibling.repository(null);
  expect(await second.previous()).toEqual({
    prior: target,
    used: [target.repositoryId],
  });
  await expect(
    second.repository({ ...target, ownerId: visitor.id }),
  ).rejects.toMatchObject({ code: "GITHUB_ACCESS" });
  await expect(second.repository(target)).rejects.toMatchObject({
    code: "GITHUB_IN_USE",
  });
  const live = { github: "ready", available: true } as const;
  expect((await first.state(live)).step).toBe("google");
  const ready = await first.state({ ...live, google: "ready" });
  expect(ready).toMatchObject({ step: "google", canActivate: false });
  for (const github of [
    "revoked",
    "unknown",
    "read_only",
    "changed",
  ] as const) {
    expect(await first.state({ ...live, github })).toMatchObject({
      step: "github",
      canActivate: false,
    });
  }
  await expect(
    first.activate(ready.revision, { ...live, github: "revoked" }, undefined),
  ).rejects.toMatchObject({ code: "SETUP_INCOMPLETE" });
  await first.repository({ ...target, sha: "b".repeat(40) });
  await expect(
    first.activate(ready.revision, live, undefined),
  ).rejects.toMatchObject({
    code: "SETUP_CHANGED",
  });
  await first.repository(null);
  expect(await second.previous()).toEqual({ prior: null, used: [] });
  await second.repository(target);
  expect((await second.state(live)).repository).toEqual(target);
});

test("editorial controls normalize supported values, preserve concurrent changes and reject invalid edits atomically", async () => {
  const row = await sites.open(qualify("marketing"), {
    workspaceId: await workspace(),
  });
  const service = setupService(api, owner, row);
  const maxFact = "t".repeat(240);
  await Promise.all([
    service.edit({ country: "CA", language: "en", review: true }),
    service.edit({
      ownerFacts: ["   First   fact here ", "", "first FACT here ", maxFact],
      houseRules: "   Use SI units  ",
    }),
    service.edit({
      disabledTypes: ["tutorial", "tutorial", "opinion", "comparison"],
      disabledBlocks: ["faq", "cover", "faq"],
    }),
  ]);
  expect((await service.state(unavailable)).preferences).toMatchObject({
    country: "CA",
    language: "en",
    review: true,
    houseRules: "Use SI units",
    ownerFacts: ["First fact here", maxFact],
    disabledTypes: ["tutorial", "comparison", "opinion"],
    disabledBlocks: ["cover", "faq"],
  });
  await service.edit({ country: "FR", language: "fr" });
  const saved = (await service.state(unavailable)).preferences;
  expect(saved).toMatchObject({ country: "FR", language: "fr" });
  await expect(
    service.edit({ country: "IN", language: "fr" }),
  ).rejects.toMatchObject({ code: "SETUP_MARKET" });
  for (const change of [
    { ownerFacts: ["a".repeat(7)] },
    { ownerFacts: [maxFact + "x"] },
    { ownerFacts: Array<string>(9).fill(maxFact) },
    { houseRules: "a".repeat(2001) },
    { disabledTypes: ["tutorial", "opinion", "comparison", "reference"] },
    { launchDate: "2024-02-31" },
  ]) {
    await expect(
      service.edit({ ...change, review: false }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  }
  expect((await service.state(unavailable)).preferences).toEqual(saved);
});

test("inspection and age evidence are bound to the site, current job and connected search property", async () => {
  const q = qualify("lessons");
  const row = await sites.open(q, { workspaceId: await workspace() });
  const service = setupService(api, owner, row);
  const original = (await service.inspect())!;
  await service.failed(original);
  expect((await service.state(unavailable)).inspection).toBe("failed");
  const id = (await service.inspect())!;
  expect(id).not.toBe(original);
  await service.failed(original);
  expect((await service.state(unavailable)).inspection).toBe("pending");
  const age = { registeredAt: "2010-04-01", archivedAt: "2019-05-04" };
  await service.inspected(randomUUID(), q, age);
  await service.inspected(id, qualify("wrong"), age);
  expect((await service.current()).setup).toMatchObject({ inspection: id });
  expect((await service.current()).setup.age).toBeUndefined();
  await service.inspected(id, q, age);
  await service.inspected(id, q, { registeredAt: null, archivedAt: null });
  expect(await service.inspect()).toBeUndefined();
  await service.failed(id);
  expect((await service.state(unavailable)).inspection).toBe("complete");
  expect(
    (await pendingSetups(api)).some((p) => p.projectId === row.projectId),
  ).toBeFalse();
  const link = randomUUID();
  await service.searched(link, "2018-04-05");
  await service.searched(link, "2021-02-01");
  const { setup } = await service.current();
  expect(setup.search).toEqual({ linkId: link, date: "2018-04-05" });
  expect((await service.state(unavailable)).age).toMatchObject({
    ...age,
    source: "archive",
    launchedAt: age.archivedAt,
  });
  await service.edit({ launchDate: "2020-02-01" });
  expect((await service.state(unavailable)).age).toMatchObject({
    source: "owner",
    launchedAt: "2020-02-01",
  });
  await service.edit({ launchDate: null });
  expect((await service.state(unavailable)).age.source).toBe("archive");
  expect(launchAge(setup, "2020-01-01", "2016-01-01").source).toBe("archive");
  expect(launchAge(setup, age.archivedAt, null).source).toBe("search");
  const registration = { age: { ...age, archivedAt: null } };
  expect(launchAge(registration, null, null)).toMatchObject({
    source: null,
    launchedAt: null,
  });
  expect(launchAge(registration, null, "2020-02-01")).toMatchObject({
    source: "site",
    launchedAt: "2020-02-01",
  });
  const edge = new Date();
  edge.setUTCMonth(edge.getUTCMonth() - 16);
  edge.setUTCDate(edge.getUTCDate() + 7);
  expect(
    launchAge(registration, edge.toISOString().slice(0, 10), null),
  ).toMatchObject({ source: "search", atLeast: true });
  edge.setUTCDate(edge.getUTCDate() + 1);
  expect(
    launchAge(registration, edge.toISOString().slice(0, 10), null).atLeast,
  ).toBeFalse();
});

test("signed-in personal setup resumes the root and keeps search evidence scoped to each linked folder", async () => {
  const root = await sites.open(qualify(""), {});
  const { workspaceId } = root;
  expect((await accounts.listWorkspaces()).find((w) => w.personal)?.id).toBe(
    workspaceId,
  );
  expect(await sites.open(qualify(""), {})).toEqual(root);
  const folder = await sites.open(qualify("articles/"), {});
  expect(folder.projectId).not.toBe(root.projectId);
  const key = randomBytes(32).toString("base64");
  const search = googleService(api, owner, workspaceId, folder.projectId, key);
  const main = googleService(api, owner, workspaceId, root.projectId, key);
  const rootSetup = setupService(api, owner, root);
  const nested = setupService(api, owner, folder);
  const grant = await search.connect(
    {
      subject: randomUUID(),
      email: owner.email,
      accessToken: randomUUID(),
      refreshToken: randomUUID(),
      expiresAt: new Date(Date.now() + 60000),
      services: ["search"],
      scopes: ["webmasters.readonly"],
    },
    ["search"],
  );
  expect((await rootSetup.state(unavailable)).google).toBe("connected");
  const domain = {
    service: "search" as const,
    name: "Studio",
    siteUrl: root.url,
    id: "sc-domain:example.org",
    timeZone: "America/Los_Angeles",
    streamId: null,
  };
  const rootId = await main.link(grant, domain);
  const broad = await search.link(grant, domain);
  await nested.searched(broad, "2019-01-01");
  expect(await nested.state(unavailable)).toMatchObject({
    google: "mismatch",
    age: { source: null },
  });
  expect((await rootSetup.state(unavailable)).google).toBe("ready");
  await search.unlink(broad);
  const exact = await search.link(grant, {
    ...domain,
    id: folder.url,
    siteUrl: folder.url,
  });
  expect(await nested.state(unavailable)).toMatchObject({
    google: "ready",
    age: { source: null },
  });
  await nested.searched(exact, "2021-02-01");
  expect(await nested.state(unavailable)).toMatchObject({
    google: "ready",
    age: { source: "search", launchedAt: "2021-02-01" },
  });
  expect((await rootSetup.state(unavailable)).age.source).toBeNull();
  await admin`update google_grants set reconnect=true where id=${grant}`;
  expect(await nested.state(unavailable)).toMatchObject({
    google: "revoked",
    age: { source: null },
  });
  expect((await rootSetup.state(unavailable)).google).toBe("revoked");
  await main.unlink(rootId);
});

test("review jobs belong to one binding and only the active review can replace it", async () => {
  const scope = await sites.open(qualify("review"), {
    workspaceId: await workspace(),
  });
  const service = setupService(api, owner, scope);
  const live = { github: "ready", available: true } as const;
  const selected = setupRepository.parse({
    installationId: 389,
    repositoryId: 471,
    fullName: "team/old",
    branch: "main",
    sha: "c".repeat(40),
    login: "studio",
    ownerId: owner.id,
    githubUserId: 7,
    canPublish: true,
  });
  const match = { ...selected, repositoryId: 472, fullName: "team/site" };
  const queued = async () => {
    const { setup } = await service.current();
    const id = setup.githubJob!;
    expect(id).toBeTruthy();
    expect(
      (await pendingSetups(api)).some(
        (s) => s.projectId === scope.projectId && s.review === id,
      ),
    ).toBeTrue();
    expect(await service.state(live)).toMatchObject({
      github: "checking",
      canActivate: false,
    });
    return id;
  };
  const review = {
    verdict: "match",
    named: 8,
    found: 8,
    matches: 1,
    previous: selected.fullName,
  } as const;
  const retry = (expected: typeof selected) =>
    service.githubEvent(
      selected.installationId,
      { action: "recheck", removed: [] },
      expected,
    );
  const initial = (expected: typeof selected) =>
    service.githubEvent(
      selected.installationId,
      { action: "initial", removed: [] },
      expected,
    );
  await service.bind(selected, { expected: null });
  const first = await queued();
  expect(await retry(selected)).toBeFalse();
  expect(await initial(selected)).toBeFalse();
  await service.bind(selected, {
    expected: selected,
    completed: {
      job: first,
      review: {
        ...review,
        verdict: "mismatch",
        found: 0,
        matches: 0,
        previous: null,
      },
    },
  });
  const blocked = await service.state(live);
  expect(blocked).toMatchObject({
    github: "mismatch",
    canActivate: false,
    step: "github",
  });
  await expect(
    service.activate(blocked.revision, live, undefined),
  ).rejects.toMatchObject({
    code: "SETUP_INCOMPLETE",
  });
  expect(await initial(selected)).toBeFalse();
  expect(await retry(match)).toBeFalse();
  expect(await retry(selected)).toBeTrue();
  const next = await queued();
  expect(next).not.toBe(first);
  await service.failed(next);
  expect(await service.state(live)).toEqual(blocked);
  for (const verdict of ["unknown", "failed"] as const) {
    expect(await retry(selected)).toBeTrue();
    await service.bind(selected, {
      expected: selected,
      completed: {
        job: await queued(),
        review: { verdict, named: 0, found: 0, matches: 0, previous: null },
      },
    });
    expect(await service.state(live)).toEqual(blocked);
    await expect(
      service.activate(blocked.revision, live, undefined),
    ).rejects.toMatchObject({
      code: "SETUP_INCOMPLETE",
    });
  }
  const renamed = { ...selected, fullName: "team/renamed" };
  await service.bind(renamed, { expected: selected });
  expect(await retry(selected)).toBeFalse();
  await service.failed(await queued());
  expect(await service.state(live)).toMatchObject({
    github: "mismatch",
    repository: renamed,
    repositoryReview: blocked.repositoryReview,
  });
  expect(await retry(renamed)).toBeTrue();
  const job = await queued();
  await service.bind(match, {
    expected: renamed,
    completed: { job: next, review },
  });
  expect(await queued()).toBe(job);
  const recovered = { ...review, previous: renamed.fullName };
  await service.bind(match, {
    expected: renamed,
    completed: { job, review: recovered },
  });
  await service.revoke(selected);
  expect(await service.state(live)).toMatchObject({
    github: "ready",
    repository: match,
    repositoryReview: recovered,
  });
  expect(await initial(match)).toBeFalse();
  expect(await retry(selected)).toBeFalse();
  expect(await retry(match)).toBeTrue();
  const last = await queued();
  await service.repository(null);
  await expect(
    service.bind(match, { expected: match, completed: { job: last, review } }),
  ).rejects.toMatchObject({ code: "SETUP_CHANGED" });
  await service.failed(last);
  expect((await service.current()).setup).not.toHaveProperty("repository");
  expect(
    (await pendingSetups(api)).some(
      (s) => s.projectId === scope.projectId && s.review,
    ),
  ).toBeFalse();
  await service.repository(selected);
  expect(await initial(match)).toBeFalse();
  expect(await initial(selected)).toBeTrue();
  expect(await initial(selected)).toBeFalse();
  await service.failed(await queued());
  expect(await service.state(live)).toMatchObject({
    github: "unknown",
    canActivate: false,
  });
  expect(await initial(selected)).toBeFalse();
  expect(await retry(selected)).toBeTrue();
  await service.bind(selected, {
    expected: selected,
    completed: { job: await queued(), review: { ...review, previous: null } },
  });
  expect(await service.state(live)).toMatchObject({ github: "ready" });
});

async function preview(repositoryId: number) {
  const scope = await sites.open(qualify(""), {
    workspaceId: await workspace(),
  });
  const { projectId, workspaceId, url } = scope;
  const monitor = siteService(api, owner, workspaceId, projectId);
  await monitor.issue({ hostname: new URL(url).hostname, method: "dns" });
  await admin`update verification_challenges set verified_at=now(),checked_at=now() where project_id=${projectId}`;
  const service = setupService(api, owner, scope);
  const repo = setupRepository.parse({
    installationId: 381,
    repositoryId,
    fullName: "team/content",
    branch: "main",
    sha: "d".repeat(40),
    login: "studio",
    ownerId: owner.id,
    githubUserId: 7,
    canPublish: true,
  });
  const live = { github: "ready", available: true } as const;
  await service.bind(repo, { expected: null });
  const first = (await service.current()).setup.githubJob!;
  expect((await service.state({ ...live, available: false })).github).toBe(
    "queued",
  );
  const retry = async () => {
    expect(
      await service.githubEvent(
        repo.installationId,
        { action: "recheck", removed: [] },
        repo,
      ),
    ).toBeTrue();
    return (await service.current()).setup.githubJob!;
  };
  const complete = (job: string, preview: RepositoryPreview) =>
    service.bind(repo, {
      expected: repo,
      completed: {
        job,
        review: {
          verdict: "match",
          previous: null,
          named: 3,
          found: 3,
          matches: 0,
          inspection: {
            sha: repo.sha,
            site: url,
            inspectedAt: new Date().toISOString(),
            identity: {
              root: "",
              verdict: "match",
              signals: [],
              candidates: [""],
              assets: { named: 3, found: 3 },
            },
            files: 3,
            excluded: 0,
            pages: 1,
            deployments: 0,
            proposal: null,
            implementation: null,
            preview,
          },
        },
      },
    });
  const pending = { status: "pending", reason: "Building" } as const;
  const done = {
    status: "complete" as const,
    id: first,
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
    captures: [],
  };
  await complete(first, done);
  const ready = await service.state(live);
  expect(ready.github).toBe("ready");
  return {
    scope,
    service,
    monitor,
    repo,
    live,
    first,
    complete,
    retry,
    pending,
    done,
    ready,
  };
}
test("preview checkpoints preserve the active binding, isolate retries and expire when the site scope changes", async () => {
  const {
    scope: { projectId },
    service,
    monitor,
    repo,
    live,
    first,
    complete,
    retry,
    pending,
    done,
    ready,
  } = await preview(449);
  const launch = {
    id: randomUUID(),
    stage: "live",
    status: "complete",
    revision: ready.revision,
    error: null,
  } as const;
  await admin`update site_profiles set setup=jsonb_set(setup,'{launch}',${JSON.stringify(launch)}::text::jsonb) where project_id=${projectId}`;
  const second = await retry();
  await complete(second, pending);
  await service.revoke(repo, first);
  await complete(first, done);
  expect((await service.current()).setup).toMatchObject({
    githubJob: second,
    repository: repo,
    launch,
    repositoryReview: { inspection: { preview: pending } },
  });
  await complete(second, { ...done, id: second });
  expect((await service.current()).setup.launch).toEqual(launch);
  expect(
    (await service.state({ ...live, github: "changed" })).repositoryReview,
  ).toBeNull();
  await monitor.save((await monitor.get())!.profile);
  expect((await service.current()).setup.launch).toEqual(launch);
  const third = await retry();
  await complete(third, pending);
  await service.failed(third);
  expect(await service.state(live)).toMatchObject({
    github: "unknown",
    canActivate: false,
    launch: null,
    repositoryReview: {
      inspection: { sha: repo.sha, preview: { status: "failed" } },
    },
  });
  const fourth = await retry();
  await complete(fourth, pending);
  await monitor.save({
    ...(await monitor.get())!.profile,
    exclusions: ["/internal"],
  });
  await complete(fourth, { ...done, id: fourth });
  const result = await service.current();
  expect(result.setup.repository).toEqual(repo);
  expect(result.setup.githubJob).toBeUndefined();
  expect(result.setup.repositoryReview).toBeUndefined();
});

test("30A / 31 · activation starts once and content pause suspends scheduled research until owner resume", async () => {
  const { scope, service } = await preview(450);
  const { workspaceId, projectId, url } = scope;
  const vault = randomBytes(32).toString("base64");
  const live = { github: "ready", google: "ready", available: true } as const;
  for (const supplier of ["openai", "dataforseo"] as const)
    await projectCredential(
      api,
      owner,
      workspaceId,
      projectId,
      supplier,
      vault,
    );
  const search = googleService(api, owner, workspaceId, projectId, vault);
  const grant = await search.connect(
    {
      subject: randomUUID(),
      email: owner.email,
      accessToken: randomUUID(),
      refreshToken: randomUUID(),
      expiresAt: new Date(Date.now() + 60000),
      services: ["search"],
      scopes: ["webmasters.readonly"],
    },
    ["search"],
  );
  const property = {
    service: "search" as const,
    name: "Studio",
    siteUrl: url,
    id: url,
    timeZone: "America/Los_Angeles",
    streamId: null,
  };
  const link = await search.link(grant, property);
  const { revision, canActivate } = await service.state(live);
  expect(canActivate).toBeTrue();
  const legacy = {
    id: randomUUID(),
    stage: "website",
    status: "queued",
    revision,
    error: null,
  };
  await admin`update site_profiles set setup=jsonb_set(setup,'{launch}',${JSON.stringify(legacy)}::text::jsonb) where project_id=${projectId}`;
  await expect(
    service.firstResearch(legacy.id, live, vault),
  ).rejects.toMatchObject({ code: "SETUP_CHANGED" });
  await service.advance(legacy.id, live);
  expect((await service.state(live)).launch?.status).toBe("waiting");
  expect(await service.activate(revision, live, vault)).toBeFalse();
  await admin`update site_profiles set setup=setup-'launch' where project_id=${projectId}`;
  const activated = await Promise.all([
    service.activate(revision, live, vault),
    service.activate(revision, live, vault),
  ]);
  expect(activated.sort()).toEqual([false, true]);
  const id = (await service.state(live)).launch!.id;
  expect(
    (await pendingSetups(api)).some((row) => row.activation === id),
  ).toBeTrue();
  await service.advance(id, live);
  expect((await service.state(live)).launch).toMatchObject({
    id,
    stage: "website",
    status: "queued",
  });
  expect(await service.prepareResearch(id, live, vault)).toBeFalse();
  await expect(service.firstResearch(id, live, vault)).rejects.toMatchObject({
    code: "SETUP_CHANGED",
  });
  await admin`insert into site_inventories(workspace_id,project_id,url,exclusions,status,snapshot,profile_status) values (${workspaceId},${projectId},${url},'[]','completed',${JSON.stringify(inventory())}::text::jsonb,'unavailable')`;
  expect(await service.prepareResearch(id, live, vault)).toBeFalse();
  expect(await service.prepareResearch(id, live, vault)).toBeFalse();
  expect((await service.state(live)).launch).toMatchObject({
    id,
    stage: "profile",
    status: "queued",
  });
  expect(
    (
      await admin`select profile_status from site_inventories where project_id=${projectId}`
    )[0].profile_status,
  ).toBe("queued");
  await admin`update site_inventories set profile_status='completed',profile=${JSON.stringify(profile)}::text::jsonb where project_id=${projectId}`;
  await admin`update site_inventories set status='cancelled' where project_id=${projectId}`;
  await expect(service.prepareResearch(id, live, vault)).rejects.toMatchObject({
    code: "INVENTORY_FAILED",
  });
  await admin`update site_inventories set status='completed' where project_id=${projectId}`;
  expect(await service.prepareResearch(id, live, vault)).toBeTrue();
  const research = researchService(
    api,
    owner,
    { workspaceId, projectId },
    vault,
  );
  await expect(
    service.firstResearch(id, { ...live, google: "revoked" }, vault),
  ).rejects.toMatchObject({ code: "SETUP_CHANGED" });
  await expect(
    service.firstResearch(id, { ...live, github: "changed" }, vault),
  ).rejects.toMatchObject({ code: "SETUP_CHANGED" });
  await search.unlink(link);
  await search.link(grant, property);
  await expect(service.firstResearch(id, live, vault)).rejects.toMatchObject({
    code: "SETUP_CHANGED",
  });
  expect((await research.dashboard()).runs).toHaveLength(0);
  expect(
    await service.activate((await service.state(live)).revision, live, vault),
  ).toBeTrue();
  const current = (await service.state(live)).launch!.id;
  expect(current).not.toBe(id);
  const dispatch = () => service.firstResearch(current, live, vault);
  await Promise.all([dispatch(), dispatch()]);
  await dispatch();
  expect(
    (await pendingSetups(api)).some((row) => row.activation === current),
  ).toBeFalse();
  const result = await research.dashboard();
  expect(result.runs).toHaveLength(1);
  expect(result.runs[0]).toMatchObject({
    id: current,
    scheduled: false,
    shadow: false,
    policy: "default",
    status: "queued",
  });
  expect(result.schedule.enabled).toBeFalse();
  expect((await service.state(live)).launch).toMatchObject({
    status: "queued",
    stage: "research",
    research: { status: "queued" },
  });
  await admin`update research_runs set status='completed',next_at=null,finished_at=now(),result='{"passed":4,"measured":8}'::jsonb where id=${current}`;
  expect((await service.state(live)).launch).toMatchObject({
    status: "complete",
    stage: "research",
    research: { status: "completed", passed: 4, measured: 8 },
  });
  expect(
    await service.activate((await service.state(live)).revision, live, vault),
  ).toBeFalse();

  const schedule = { enabled: true, articlesPerWeek: 1, policy: "v2" } as const;
  await research.schedule(schedule);
  await Promise.all([research.due(), research.due()]);
  const delayed = await research.dashboard();
  expect(delayed.runs).toHaveLength(1);
  expect(Date.parse(delayed.schedule.nextAt!)).toBeGreaterThan(Date.now());
  await admin`update research_runs set status='failed',result=null where id=${current}`;
  const content = contentService(api, owner, scope, vault);
  await content.change({
    action: "settings",
    enabled: true,
    refill: true,
    articlesPerWeek: schedule.articlesPerWeek,
    quietDays: [],
  });
  expect(await dueResearchProjects(api)).toContain(projectId);
  await content.change({ action: "pause" });
  expect((await content.dashboard()).schedule).toMatchObject({
    enabled: true,
    refill: true,
    paused: true,
    nextCheck: null,
    researchAt: null,
  });
  expect(await dueResearchProjects(api)).not.toContain(projectId);
  await research.schedule(schedule);
  expect((await research.dashboard()).schedule.nextAt).toBeNull();
  await admin`update keyword_markets set research_at=now()-interval '1 minute' where project_id=${projectId} and research is not null`;
  await research.due();
  const paused = await research.dashboard();
  expect(paused.schedule).toMatchObject({ ...schedule, nextAt: null });
  expect(paused.runs).toHaveLength(1);
  await content.change({ action: "resume" });
  const active = (await content.dashboard()).schedule;
  expect(active.paused).toBeFalse();
  expect(active.resumedAt).toBeTruthy();
  expect(active.nextCheck).toBeTruthy();
  expect(active.researchAt).toBeTruthy();
  expect(await dueResearchProjects(api)).toContain(projectId);
  await Promise.all([research.due(), research.due()]);
  const resumed = await research.dashboard();
  expect(resumed.runs).toHaveLength(2);
  expect(resumed.runs[0]).toMatchObject({
    scheduled: true,
    status: "queued",
    policy: "v2",
    receipts: [],
  });
  await research.schedule({ ...schedule, enabled: false });
  await content.change({ action: "pause" });
  await content.change({ action: "resume" });
  expect((await research.dashboard()).schedule).toMatchObject({
    enabled: false,
    nextAt: null,
  });
});
