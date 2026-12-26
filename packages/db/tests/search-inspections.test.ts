import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  readDatabaseConfig,
  readMigrationConfig,
  readWorkerDatabaseConfig,
} from "@repo/config";
import {
  searchDashboard,
  type GoogleProperty,
  type GoogleInspection,
  type SearchIndex,
} from "@repo/contracts";
import { rolling24 } from "../../google/src/hourly";
import {
  authSchema,
  openDatabase,
  workspaceService,
  googleService,
  googleRunner,
  siteService,
  searchService,
  inspectionPlan,
  inspectionResults,
  inspectionContext,
  recordInspections,
  zeroCandidates,
} from "../src";
import { connect } from "../src/connection";
import { day } from "../src/search-history";
import { required } from "../src/tenant";

const config = readDatabaseConfig(process.env);
const workerConfig = readWorkerDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const raw of [
  config.DATABASE_URL,
  workerConfig.DATABASE_URL,
  DATABASE_URL_UNPOOLED,
])
  if (!["127.0.0.1", "localhost"].includes(new URL(raw).hostname))
    throw new Error("Search inspection tests require local PostgreSQL");
const api = openDatabase(config),
  worker = openDatabase(workerConfig);
const db = connect(DATABASE_URL_UNPOOLED, 1);
const vault = randomBytes(32).toString("base64");
const runner = googleRunner(worker, vault);
const identity = () => ({
  id: randomUUID(),
  name: "Publisher",
  email: randomUUID() + "@example.org",
  emailVerified: true,
  createdAt: new Date(),
});
const owner = identity(),
  viewer = identity(),
  outsider = identity();
const org = workspaceService(api, owner);
const site = "https://studio.example.org/";
const hostname = new URL(site).hostname;
const property: GoogleProperty = {
  service: "search",
  id: "sc-domain:" + hostname,
  name: "Photos",
  siteUrl: site,
  timeZone: "America/Los_Angeles",
  streamId: null,
};
const now = Date.now();
const ago = (days: number) => new Date(now - days * day).toISOString();
const guide = (n: number) => ({
  url: site + "blog/photo-" + n,
  published: ago(n),
  purpose: "article" as const,
  exact: true,
  title: "Photo " + n,
  h1: null,
});
const observation = (
  page: string,
  checkedAt: string,
  verdict: string | null,
  error: string | null,
): GoogleInspection => ({
  page,
  checkedAt,
  verdict,
  error,
  coverage: null,
  lastCrawledAt: null,
});
beforeAll(async () => {
  await api.db.insert(authSchema.user).values([owner, viewer, outsider]);
});
afterAll(async () => {
  await db`delete from "user" where id in (${owner.id},${viewer.id},${outsider.id})`;
  await Promise.all([api.close(), worker.close(), db.close()]);
});

test("a project without a website can open Search without claiming a connection", async () => {
  const { id: workspaceId } = await org.createWorkspace("New");
  const { id: projectId } = await org.createProject(workspaceId, "Empty");
  const report = await searchService(api, owner, {
    workspaceId,
    projectId,
  }).dashboard({}, rolling24);
  expect(report.report.link).toBeNull();
  expect(report.report.road).toBeNull();
  expect(report.report.reportedDays).toBe(0);
});
async function project() {
  const { id: workspaceId } = await org.createWorkspace("Inspect");
  const { id: projectId } = await org.createProject(workspaceId, "Studio");
  const scope = { workspaceId, projectId };
  const sites = siteService(api, owner, workspaceId, projectId);
  await sites.add({ url: site });
  await sites.issue({ method: "dns", hostname });
  await db`update site_profiles set reviewed=true where project_id=${projectId}`;
  await db`update verification_challenges set verified_at=now(),checked_at=now(),last_error=null where project_id=${projectId}`;
  const google = googleService(api, owner, workspaceId, projectId, vault);
  const grant = await google.connect(
    {
      subject: randomUUID(),
      email: owner.email,
      accessToken: randomUUID(),
      refreshToken: randomUUID(),
      expiresAt: new Date(now + 60000),
      services: ["search"],
      scopes: ["webmasters.readonly"],
    },
    ["search"],
  );
  const linkId = await google.link(grant, property);
  const pages = [
    guide(1),
    guide(2),
    guide(8),
    guide(30),
    guide(31),
    guide(32),
    { ...guide(4), exact: false },
    { ...guide(5), purpose: "landing" },
    { ...guide(6), published: null },
  ];
  await db`insert into site_inventories(workspace_id,project_id,url,exclusions,status,snapshot)
    values (${workspaceId},${projectId},${site},'[]','completed',${JSON.stringify({ source: "site", pages })}::text::jsonb)
    on conflict (workspace_id,project_id) do update set status='completed',snapshot=excluded.snapshot`;
  return { scope, linkId, service: searchService(api, owner, scope) };
}

test("dashboard roles, matching property, exact live URLs and one-time indexing handoff", async () => {
  const { scope, linkId, service } = await project();
  const { token } = await org.invite(scope.workspaceId, {
    email: viewer.email,
    role: "viewer",
    projectIds: [scope.projectId],
  });
  await workspaceService(api, viewer).accept(token);
  const reader = searchService(api, viewer, scope);
  const stranger = searchService(api, outsider, scope);
  const page = guide(1).url;
  await expect(stranger.dashboard({}, rolling24)).rejects.toMatchObject({
    status: 404,
  });
  await expect(reader.active(page)).rejects.toMatchObject({ status: 403 });
  await expect(reader.mark(linkId, page)).rejects.toMatchObject({
    status: 403,
  });
  expect((await reader.dashboard({}, rolling24)).manage).toBe(false);
  const state = searchDashboard.parse(await service.dashboard({}, rolling24));
  expect(state.manage).toBe(true);
  expect(state.report.link?.id).toBe(linkId);
  expect(state.requests.map((r) => r.page)).toEqual([page, guide(2).url]);
  const target = new URL(state.requests[0]!.inspect);
  expect(target.origin).toBe("https://search.google.com");
  expect(target.searchParams.get("resource_id")).toBe(property.id);
  expect(target.searchParams.get("id")).toBe(page);
  expect((await service.active(page + "?source=feed")).published).toBe(
    guide(1).published,
  );
  await expect(
    service.active("https://other.example.org/blog/post"),
  ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  await expect(
    service.active("https://cdn.studio.example.org/blog/post"),
  ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  await expect(service.mark(randomUUID(), page)).rejects.toMatchObject({
    code: "INDEX_REQUEST_UNAVAILABLE",
  });
  await expect(service.mark(linkId, guide(8).url)).rejects.toMatchObject({
    code: "INDEX_REQUEST_UNAVAILABLE",
  });
  await service.mark(linkId, page);
  await expect(service.mark(linkId, page)).rejects.toMatchObject({
    code: "INDEX_REQUEST_UNAVAILABLE",
  });
  const after = await service.dashboard({}, rolling24);
  expect(after.requests.map((r) => r.page)).toEqual([guide(2).url]);
  expect(after.requested[page]).toBeTruthy();
  await db`update verification_challenges set last_error='missing' where project_id=${scope.projectId}`;
  expect((await service.dashboard({}, rolling24)).requests).toEqual([]);
  await expect(service.mark(linkId, guide(2).url)).rejects.toMatchObject({
    status: 409,
  });
});

test("inspection writes require a current lease and verification, preserve requests and exclude indexed URLs", async () => {
  const { scope, linkId, service } = await project();
  const job = required(await runner.claim(linkId));
  const ctx = required(await inspectionContext(runner, job));
  expect(ctx.inventory.map((row) => row.url)).not.toContain(guide(4).url);
  const stale = { ...job, lease: randomUUID() };
  expect(await inspectionContext(runner, stale)).toBeNull();
  const page = guide(2).url;
  const failed = observation(page, ago(2), null, "forbidden");
  const initial: SearchIndex = {
    ...inspectionResults([], [failed]),
    confirmed: [],
    checkedAt: ago(2),
  };
  expect(initial.issue).toBe("initial");
  expect(await recordInspections(runner, stale, initial)).toBe(false);
  expect(await recordInspections(runner, job, initial)).toBe(true);
  expect((await service.dashboard({}, rolling24)).indexing?.issue).toBe(
    "initial",
  );
  await service.mark(linkId, guide(1).url);
  const pass = observation(page, ago(1), "PASS", null);
  const accepted: SearchIndex = {
    ...inspectionResults(initial.pages, [pass]),
    confirmed: [],
    checkedAt: ago(1),
  };
  expect(accepted.issue).toBeNull();
  expect(await recordInspections(runner, job, accepted)).toBe(true);
  const dashboard = await service.dashboard({}, rolling24);
  expect(dashboard.requested[guide(1).url]).toBeTruthy();
  expect(dashboard.requests).toEqual([]);
  await expect(service.mark(linkId, page)).rejects.toMatchObject({
    status: 409,
  });
  const lost = inspectionResults(accepted.pages, [
    observation(guide(8).url, ago(0), null, "forbidden"),
  ]);
  expect(lost.issue).toBe("lost");
  expect(
    inspectionResults(lost.pages, [observation(page, ago(0), "PASS", null)])
      .pages[0]?.indexedAt,
  ).toBe(ago(1));
  await db`update sync_cursors set next_at=now()-interval '1 minute' where link_id=${linkId}`;
  expect(await recordInspections(runner, job, initial)).toBe(false);
  expect(await inspectionContext(runner, job)).toBeNull();
  const retry = required(await runner.claim(linkId));
  expect(retry.lease).not.toBe(job.lease);
  expect(await recordInspections(runner, job, initial)).toBe(false);
  expect(
    (await inspectionContext(runner, retry))?.state?.pages[0]?.indexedAt,
  ).toBe(ago(1));
  await db`update verification_challenges set last_error='missing' where project_id=${scope.projectId}`;
  expect(await inspectionContext(runner, retry)).toBeNull();
  expect(await recordInspections(runner, retry, initial)).toBe(false);
});

test("at most ten unconfirmed pages are checked, unseen first, then the oldest attempt", () => {
  const inventory = Array.from({ length: 13 }, (_, i) => guide(i + 1));
  const pages = inventory.slice(0, 5).map((p, i) => ({
    ...observation(p.url, ago(i + 1), "NEUTRAL", null),
    indexedAt: i === 0 ? ago(1) : null,
  }));
  const state: SearchIndex = {
    pages,
    confirmed: [],
    checkedAt: ago(0),
    issue: null,
  };
  const ctx = {
    site,
    inventory,
    state,
    limited: false,
    days: null,
    pages: [guide(6).url + "?variant=1", "https://elsewhere.invalid/"],
  };
  const result = inspectionPlan(ctx, property);
  expect(result.next).toEqual([
    ...inventory.slice(5).map((p) => p.url),
    guide(5).url,
    guide(4).url,
  ]);
  expect(result.next).not.toContain(guide(1).url);
  expect(
    inspectionPlan(ctx, { ...property, id: "sc-domain:unrelated.invalid" })
      .next,
  ).toEqual([]);
});

test("three mature indexed guides require complete untruncated observations before a direct zero-impression check", async () => {
  const { linkId, scope } = await project();
  const job = required(await runner.claim(linkId));
  const pages = [30, 31, 32].map((n) => ({
    ...observation(guide(n).url, ago(22), "PASS", null),
    indexedAt: ago(22),
  }));
  const state: SearchIndex = {
    pages,
    confirmed: [],
    checkedAt: ago(0),
    issue: null,
  };
  expect(await recordInspections(runner, job, state)).toBe(true);
  await db`insert into search_daily(workspace_id,project_id,link_id,date,report,key,source,dimension,published,clicks,impressions)
    select ${scope.workspaceId},${scope.projectId},${linkId},${ago(0).slice(0, 10)}::date-i,'totals','','','',true,0,0
    from generate_series(3,16) i`;
  const ctx = required(await inspectionContext(runner, job));
  expect(ctx.days).toHaveLength(14);
  const expected = pages.map((p) => ({
    page: p.page,
    from: ago(22).slice(0, 10),
  }));
  expect(zeroCandidates(ctx, pages, now)).toEqual(expected);
  expect(zeroCandidates({ ...ctx, limited: true }, pages, now)).toEqual([]);
  expect(zeroCandidates(ctx, pages.slice(1), now)).toEqual([]);
  expect(
    zeroCandidates(
      ctx,
      pages.map((p) => ({ ...p, indexedAt: ago(20) })),
      now,
    ),
  ).toEqual([]);
  const dates = ctx.days!;
  expect(zeroCandidates({ ...ctx, days: dates.slice(1) }, pages, now)).toEqual(
    [],
  );
  for (const partial of [
    null,
    [guide(30).url + "?ref=site"],
    Array.from({ length: 100 }, (_, i) => site + i),
  ]) {
    expect(
      zeroCandidates(
        {
          ...ctx,
          days: [...dates, { date: ago(2).slice(0, 10), pages: partial }],
        },
        pages,
        now,
      ),
    ).toEqual([]);
  }
});
