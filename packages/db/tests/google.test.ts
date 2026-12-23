import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  readDatabaseConfig,
  readMigrationConfig,
  readWorkerDatabaseConfig,
} from "@repo/config";
import type {
  GoogleProperty,
  GoogleTokens,
  GoogleRow,
  GoogleBatch,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  authSchema,
  googleRunner,
  searchReport,
  googleService,
  openDatabase,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";
import { setScope } from "../src/tenant";
import { searchDaily, searchInspections } from "../src/google-schema";

const runtime = readDatabaseConfig(process.env);
const workerConfig = readWorkerDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [
  runtime.DATABASE_URL,
  workerConfig.DATABASE_URL,
  DATABASE_URL_UNPOOLED,
]) {
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Google integration fixtures require local PostgreSQL");
}
const db = connect(DATABASE_URL_UNPOOLED, 1);
const api = openDatabase(runtime);
const worker = openDatabase(workerConfig);
const key = randomBytes(32).toString("base64");
const runner = googleRunner(worker, key);

function member(name: string) {
  const id = randomUUID();
  return {
    id,
    name,
    email: id + "@example.org",
    emailVerified: true,
    createdAt: new Date(),
  };
}
const owner = member("Owner"),
  admin = member("Admin"),
  viewer = member("Viewer");
const org = workspaceService(api, owner);
const search: GoogleProperty = {
  service: "search",
  id: "sc-domain:photos.invalid",
  name: "Photos",
  siteUrl: "https://photos.invalid/",
  timeZone: "America/Los_Angeles",
  streamId: null,
};
const analytics: GoogleProperty = {
  ...search,
  service: "analytics",
  id: "456",
  streamId: "789",
  timeZone: "Asia/Kolkata",
};
function tokens(): GoogleTokens {
  return {
    subject: randomUUID(),
    email: owner.email,
    accessToken: randomUUID(),
    refreshToken: randomUUID(),
    expiresAt: new Date(Date.now() + 60000),
    services: ["search", "analytics"],
    scopes: ["webmasters.readonly", "analytics.readonly"],
  };
}
function row(date: string, fields: Partial<GoogleRow>): GoogleRow {
  return {
    date,
    key: "",
    source: "",
    clicks: 0,
    impressions: 0,
    position: null,
    sessions: 0,
    keyEvents: 0,
    signups: 0,
    purchases: 0,
    ...fields,
  };
}
const empty: GoogleBatch = { rows: [], next: null, limited: false };

async function setup() {
  const { id: w } = await org.createWorkspace("Traffic");
  const { id: p } = await org.createProject(w, "Photos");
  const { id: q } = await org.createProject(w, "Other");
  for (const [user, role] of [
    [admin, "admin"],
    [viewer, "viewer"],
  ] as const) {
    const { token } = await org.invite(w, {
      email: user.email,
      role,
      projectIds: [p],
    });
    await workspaceService(api, user).accept(token);
  }
  return {
    w,
    p,
    q,
    main: googleService(api, owner, w, p, key),
    other: googleService(api, owner, w, q, key),
    manager: googleService(api, admin, w, p, key),
    reader: googleService(api, viewer, w, p, key),
  };
}

beforeAll(async () => {
  await api.db.insert(authSchema.user).values([owner, admin, viewer]);
});
afterAll(async () => {
  await db`delete from "user" where id in (${owner.id},${admin.id},${viewer.id})`;
  await Promise.all([api.close(), worker.close(), db.close()]);
});

test("Google credentials stay encrypted and scoped, and revocation requires an exact list of affected properties", async () => {
  const { w, q, main, other, manager, reader } = await setup();
  const secret = tokens();
  await expect(reader.requireManager()).rejects.toMatchObject({ status: 403 });
  await expect(
    googleService(api, admin, w, q, key).requireManager(),
  ).rejects.toMatchObject({ status: 404 });
  await expect(
    main.connect({ ...secret, refreshToken: null }, secret.services),
  ).rejects.toMatchObject({ code: "GOOGLE_RECONNECT" });
  const grant = await main.connect(secret, secret.services);
  const [stored] = await db`select * from google_grants where id=${grant}`;
  expect(JSON.stringify(stored)).not.toContain(secret.refreshToken!);
  expect(JSON.stringify(stored)).not.toContain(secret.accessToken);
  expect(await main.credential(grant)).toEqual(secret);
  expect(
    await main.connect({ ...secret, refreshToken: null }, secret.services),
  ).toBe(grant);
  const update = {
    accessToken: randomUUID(),
    expiresAt: new Date(Date.now() + 120000),
    refreshToken: null,
  };
  await main.refresh(grant, update);
  expect(await main.credential(grant)).toMatchObject({
    ...update,
    refreshToken: secret.refreshToken,
  });
  await expect(manager.credential(grant)).rejects.toMatchObject({
    status: 404,
  });
  await expect(manager.link(grant, search)).rejects.toMatchObject({
    status: 404,
  });
  const first = await main.link(grant, search);
  const second = await other.link(grant, analytics);
  await expect(other.unlink(first)).rejects.toMatchObject({ status: 404 });
  expect((await main.status()).grants[0]?.affected).toHaveLength(2);
  expect((await reader.status()).grants).toHaveLength(0);
  expect((await reader.status()).links).toHaveLength(1);
  expect((await manager.status()).grants).toHaveLength(0);
  const account = await setup();
  const shared = await account.main.connect(secret, ["search"]);
  expect((await account.main.credential(shared)).services).toEqual(["search"]);
  await expect(account.main.link(shared, analytics)).rejects.toMatchObject({
    code: "GOOGLE_RECONNECT",
  });
  const third = await account.main.link(shared, search);
  expect((await main.status()).grants[0]?.canRevoke).toBe(false);
  const check = async (token: string) => {
    expect(token).toBe(secret.refreshToken!);
    expect(await runner.claim(first)).toBeNull();
  };
  await expect(
    main.revoke(grant, [first, second], check),
  ).rejects.toMatchObject({ code: "GOOGLE_GRANT_SHARED" });
  await account.main.unlink(third);
  await expect(main.revoke(grant, [first], check)).rejects.toMatchObject({
    code: "GOOGLE_LINKS_CHANGED",
  });
  await main.revoke(grant, [first, second], check);
  expect(await main.status()).toEqual({ grants: [], links: [] });
  expect((await other.status()).links).toEqual([]);
  expect(await runner.due(20)).not.toContain(second);
  expect(
    (await db`select sealed from google_grants where id=${grant}`)[0].sealed,
  ).toBeNull();
}, 30000);

test("Search Console pagination resumes across lost leases and quotas, then publishes and replaces the exact range without changing prior property history", async () => {
  const { main, p, w, q } = await setup();
  const grant = await main.connect(tokens(), ["search"]);
  const link = await main.link(grant, search);
  await expect(main.link(grant, search)).rejects.toMatchObject({
    code: "GOOGLE_LINKS_CHANGED",
  });
  const [a, b] = await Promise.all([runner.claim(link), runner.claim(link)]);
  expect([a, b].filter(Boolean)).toHaveLength(1);
  const totals = (a ?? b)!;
  const day = totals.request.to;
  expect(totals.request.report).toBe("totals");
  expect(Date.parse(day) - Date.parse(totals.request.from)).toBe(57 * 86400000);
  const summary = {
    ...empty,
    rows: [row(day, { clicks: 11, impressions: 112, position: 8.4 })],
  };
  expect(await runner.complete(totals, summary)).toBe(true);
  expect(await runner.complete(totals, summary)).toBe(false);
  const pages = (await runner.claim(link))!;
  expect(pages.request.report).toBe("pages");
  expect(
    await runner.complete(pages, {
      rows: [
        row(day, {
          key: "https://photos.invalid/new",
          clicks: 5,
          impressions: 9,
        }),
      ],
      next: 1001,
      limited: true,
    }),
  ).toBe(true);
  const read = (projectId: string) =>
    api.db.transaction(async (tx) => {
      await setScope(tx, viewer.id, w, projectId, "");
      return tx.select().from(searchDaily);
    });
  expect(await read(p)).toHaveLength(0);
  const lost = (await runner.claim(link))!;
  expect(lost.request.offset).toBe(1001);
  await db`update sync_cursors set next_at=now()-interval '1 minute' where link_id=${link}`;
  const resumed = (await runner.claim(link))!;
  expect(resumed.request).toEqual(lost.request);
  expect(await runner.complete(lost, empty)).toBe(false);
  expect(await runner.fail(resumed, "quota")).toBe(true);
  await expect(main.requestSync(link)).rejects.toMatchObject({
    code: "GOOGLE_QUOTA",
  });
  expect(await runner.claim(link)).toBeNull();
  await db`update sync_cursors set next_at=now()-interval '1 minute' where link_id=${link}`;
  const retry = (await runner.claim(link))!;
  expect(retry.request).toEqual(lost.request);
  await runner.complete(retry, empty);
  const queries = (await runner.claim(link))!;
  expect(queries.request.report).toBe("queries");
  await runner.complete(queries, {
    ...empty,
    rows: [row(day, { key: "photo tools", clicks: 2, impressions: 12 })],
  });
  const pairs = (await runner.claim(link))!;
  expect(pairs.request).toMatchObject({
    report: "pairs",
    inspectionPages: ["https://photos.invalid/new"],
  });
  expect(await read(p)).toHaveLength(0);
  await runner.complete(pairs, empty);
  expect((await main.status()).links[0]).toMatchObject({
    status: "ready",
    limited: true,
    from: totals.request.from,
    to: day,
  });
  expect(await read(p)).toHaveLength(3);
  expect(await read(q)).toHaveLength(0);
  await main.requestSync(link);
  const refresh = (await runner.claim(link))!;
  expect(Date.parse(day) - Date.parse(refresh.request.from)).toBe(4 * 86400000);
  await runner.complete(refresh, {
    ...empty,
    rows: [row(day, { clicks: 9, impressions: 110 })],
  });
  expect(await read(p)).toHaveLength(3);
  await runner.complete((await runner.claim(link))!, empty);
  await runner.complete((await runner.claim(link))!, empty);
  await runner.complete((await runner.claim(link))!, empty);
  expect(await read(p)).toMatchObject([
    { clicks: 9, impressions: 110, linkId: link },
  ]);
  await main.requestSync(link);
  const inFlight = (await runner.claim(link))!;
  await main.unlink(link);
  expect(await runner.complete(inFlight, summary)).toBe(false);
  const replacement = await main.link(grant, {
    ...search,
    id: "https://photos.invalid/",
  });
  expect(replacement).not.toBe(link);
  expect((await main.status()).links[0]).toMatchObject({
    id: replacement,
    from: null,
    to: null,
  });
  expect(await read(p)).toMatchObject([{ linkId: link, clicks: 9 }]);
}, 30000);

test("Search backfill keeps page, country and device distinct and caches inspections within project scope", async () => {
  const { main, p, w, q } = await setup();
  const grant = await main.connect(tokens(), ["search"]);
  const link = await main.link(grant, search);
  await db`update property_links set date_from=current_date-30,date_to=current_date-1 where id=${link}`;
  const page = "https://photos.invalid/tools";
  const other = page + "/crop";
  const inspected = (project: string) =>
    api.db.transaction(async (tx) => {
      await setScope(tx, viewer.id, w, project, "");
      return tx.select().from(searchInspections);
    });
  const claimPairs = async () => {
    const totals = (await runner.claim(link))!;
    const day = totals.request.to;
    await runner.complete(totals, empty);
    await runner.complete((await runner.claim(link))!, {
      ...empty,
      rows: [
        row(day, { key: other, impressions: 3 }),
        row(day, { key: page, impressions: 10 }),
      ],
    });
    await runner.complete((await runner.claim(link))!, empty);
    return (await runner.claim(link))!;
  };

  const first = await claimPairs();
  const { from, to } = first.request;
  expect(Date.parse(to) - Date.parse(from)).toBe(57 * 86400000);
  expect(first.request.inspectionPages).toEqual([page, other]);
  const query = {
    key: "photo editing",
    source: page,
    country: "ind",
    device: "MOBILE",
    impressions: 4,
    clicks: 1,
  };
  const rows = [
    row(to, query),
    row(to, { ...query, source: other }),
    row(to, { ...query, country: "usa" }),
    row(to, { ...query, device: "DESKTOP" }),
  ];
  const checkedAt = new Date().toISOString();
  const success = {
    page,
    verdict: "PASS",
    coverage: "Indexed",
    lastCrawledAt: checkedAt,
    checkedAt,
    error: null,
  };
  const unavailable = {
    page: other,
    verdict: null,
    coverage: null,
    lastCrawledAt: null,
    checkedAt,
    error: "quota",
  };
  expect(
    await runner.complete(first, {
      rows,
      next: 4,
      limited: true,
      inspections: [success, unavailable],
    }),
  ).toBe(true);
  const totals = () =>
    db`select count(*)::int as total,sum(clicks)::int as clicks from search_daily where published and report='pairs' and link_id=${link}`;
  expect((await totals())[0].total).toBe(0);
  const next = (await runner.claim(link))!;
  expect(next.request.offset).toBe(4);
  expect(next.request.inspectionPages).toBeUndefined();
  expect(await runner.complete(next, { ...empty, rows })).toBe(true);
  expect((await totals())[0]).toEqual({ total: 4, clicks: 4 });
  const coverage = () =>
    db`select pairs_from::text as start,pairs_to::text as stop,pairs_limited_through::text as cutoff,limited from property_links where id=${link}`;
  expect((await coverage())[0]).toEqual({
    start: from,
    stop: to,
    cutoff: to,
    limited: false,
  });
  expect((await inspected(p)).map((i) => i.page).sort()).toEqual([page, other]);
  expect(await inspected(q)).toHaveLength(0);

  await main.requestSync(link);
  const duplicate = await claimPairs();
  expect(duplicate.request.inspectionPages).toEqual([]);
  await runner.complete(duplicate, { ...empty, rows });
  expect((await totals())[0]).toEqual({ total: 4, clicks: 4 });
  expect((await coverage())[0]).toEqual({
    start: from,
    stop: to,
    cutoff: null,
    limited: false,
  });

  await db`update search_inspections set checked_at=now()-interval '2 days' where link_id=${link}`;
  await main.requestSync(link);
  const retry = await claimPairs();
  expect(retry.request.inspectionPages).toEqual([other]);
  await runner.complete(retry, {
    ...empty,
    inspections: [{ ...success, page: other }],
  });
  expect((await inspected(p)).map((i) => i.verdict)).toEqual(["PASS", "PASS"]);
  expect((await totals())[0].total).toBe(0);
  expect((await coverage())[0]).toEqual({
    start: from,
    stop: to,
    cutoff: null,
    limited: false,
  });
}, 30000);

test("GA4 stores fractional key events separately from sessions and stops workers after an administrator loses project access", async () => {
  const { manager, main, w } = await setup();
  const secret = tokens();
  const grant = await manager.connect(secret, secret.services);
  const link = await manager.link(grant, analytics);
  const session = (await runner.claim(link))!;
  const source = { key: "/pricing", source: "chatgpt.com" };
  const update = {
    accessToken: randomUUID(),
    refreshToken: null,
    expiresAt: new Date(Date.now() + 3600000),
  };
  expect(await runner.refresh(session, update)).toBe(true);
  expect((await manager.credential(grant)).refreshToken).toBe(
    secret.refreshToken,
  );
  expect(
    await runner.complete(session, {
      ...empty,
      rows: [
        row(session.request.to, { ...source, sessions: 8, keyEvents: 3.5 }),
      ],
    }),
  ).toBe(true);
  const events = (await runner.claim(link))!;
  expect(events.request.report).toBe("events");
  expect(events.tokens.accessToken).toBe(update.accessToken);
  await runner.complete(events, {
    ...empty,
    rows: [row(events.request.to, { ...source, signups: 2, purchases: 1 })],
  });
  const [summary] =
    await db`select sum(sessions)::int as sessions,sum(key_events) as events,sum(signups) as signups from analytics_daily where link_id=${link} and published`;
  expect(summary).toEqual({ sessions: 8, events: 3.5, signups: 2 });
  await main.requestSync(link);
  const job = (await runner.claim(link))!;
  await org.removeMember(w, admin.id);
  expect(await runner.complete(job, empty)).toBe(false);
  expect((await main.status()).links[0]?.error).toBe("forbidden");
  await db`update sync_cursors set next_at=now()-interval '1 minute' where link_id=${link}`;
  expect(await runner.due(50)).not.toContain(link);
  expect(await runner.claim(link)).toBeNull();
  await expect(
    Promise.resolve(worker.db.execute(sql`select sealed from google_grants`)),
  ).rejects.toMatchObject({ cause: { code: "42501" } });
  await expect(
    Promise.resolve(api.db.execute(sql`select pedicule.claim_google(${link})`)),
  ).rejects.toMatchObject({ cause: { code: "42501" } });
}, 30000);

test("search opportunities require sustained page evidence, respect subdomains and compare only complete periods", async () => {
  const { w, p, q, main } = await setup();
  const grant = await main.connect(tokens(), ["search"]);
  const id = await main.link(grant, search);
  await db`insert into site_profiles(workspace_id,project_id,hostname,url,reviewed) values(${w},${p},'photos.invalid','https://photos.invalid/',true)`;
  const first = (await runner.claim(id))!;
  const dates = Array.from({ length: 56 }, (_, n) =>
    new Date(Date.parse(first.request.to) - (55 - n) * 86400000)
      .toISOString()
      .slice(0, 10),
  );
  const page = "https://www.photos.invalid/editor",
    other = "https://photos.invalid/guide",
    secondary = "https://login.photos.invalid/";
  const performance = (
    key: string,
    previous: number,
    current: number,
    source: string,
    position: number,
  ) =>
    dates.map((d, i) =>
      row(d, {
        key,
        impressions: i < 28 ? previous : current,
        position,
        source,
      }),
    );
  await runner.complete(first, {
    ...empty,
    rows: performance("", 30, 30, "", 9),
  });
  await runner.complete((await runner.claim(id))!, {
    ...empty,
    rows: [
      ...performance(page, 12, 12, "", 12).map((r, i) => ({
        ...r,
        clicks: i < 28 ? 1 : 0,
      })),
      ...performance(other, 6, 6, "", 3),
      ...performance(secondary, 10, 10, "", 8),
    ],
  });
  await runner.complete((await runner.claim(id))!, {
    ...empty,
    rows: [
      ...performance("photo filters", 1, 4, "", 12),
      ...performance("photo editor", 4, 2, "", 2),
      ...performance("photo crop", 2, 4, "", 12),
      ...performance("account login", 4, 10, "", 8),
      ...performance("new landing page", 0, 4, "", 1).map((r, i) => ({
        ...r,
        clicks: i === 55 ? 1 : 0,
      })),
      ...performance("previous page", 2, 4, "", 8),
      row(dates[55]!, { key: "single burst", impressions: 90, position: 12 }),
    ],
  });
  const entries = [
    ...performance("photo filters", 1, 3, page, 14),
    ...performance("photo editor", 4, 2, other, 2),
    ...performance("photo crop", 1, 2, page, 12),
    ...performance("photo crop", 1, 2, other, 12),
    ...performance("account login", 4, 10, secondary, 8),
    ...performance("new landing page", 0, 4, page, 1).map((r, i) => ({
      ...r,
      clicks: i === 55 ? 1 : 0,
    })),
    ...performance("previous page", 2, 0, page, 8).slice(0, 28),
    row(dates[55]!, {
      key: "single burst",
      source: other,
      impressions: 90,
      position: 12,
    }),
  ].map((r) => ({ ...r, country: "usa", device: "MOBILE" }));
  await runner.complete((await runner.claim(id))!, {
    ...empty,
    rows: [
      ...entries,
      ...performance("photo filters", 0, 1, page, 6).map((r) => ({
        ...r,
        country: "ind",
        device: "DESKTOP",
      })),
    ],
  });
  const report = await searchReport(api, viewer, w, p, {});
  expect(report).toMatchObject({
    partial: false,
    comparable: true,
    metrics: { impressions: 840 },
    previous: { impressions: 840 },
  });
  const filters = report.pairs.find((r) => r.query === "photo filters")!;
  expect(filters.history).toHaveLength(56);
  expect(filters.current).toMatchObject({
    position: 12,
    impressions: 112,
    days: 28,
  });
  expect(filters.previous).toMatchObject({
    position: 14,
    impressions: 28,
    days: 28,
  });
  const selected = await searchReport(api, viewer, w, p, {
    country: "ind",
    device: "DESKTOP",
  });
  expect(selected.metrics).toMatchObject({
    position: 6,
    impressions: 28,
    days: 28,
  });
  expect(selected.pairs).toHaveLength(1);
  expect(selected.queries[0]?.query).toBe("photo filters");
  expect(selected.pages[0]?.page).toBe(page);
  expect(selected.opportunities).toHaveLength(0);
  const kinds = report.opportunities.map((r) => r.kind);
  for (const kind of [
    "near",
    "no_clicks",
    "new_query",
    "low_ctr",
    "declining_page",
    "growing",
    "declining_query",
    "expand",
    "competing",
    "other_host",
  ] as const)
    expect(kinds).toContain(kind);
  expect(
    report.opportunities.filter((r) => r.kind === "expand").map((r) => r.query),
  ).toEqual(["photo filters"]);
  expect(
    report.opportunities.some(
      (r) =>
        r.query === "single burst" ||
        r.query === "account login" ||
        r.query === "previous page",
    ),
  ).toBe(false);
  await expect(searchReport(api, viewer, w, q, {})).rejects.toMatchObject({
    status: 404,
  });
  await db`insert into search_daily (workspace_id,project_id,link_id,date,report,key,source,country,device,dimension,clicks,impressions,position,published)
    select ${w},${p},${id},${dates[55]},'pairs','additional search '||n,'https://photos.invalid/guide','usa','MOBILE',n::text,0,1,20,true
    from generate_series(1,250) n`;
  const capped = await searchReport(api, viewer, w, p, {});
  expect(capped.truncated).toBe(true);
  expect(capped.pairs).toHaveLength(250);
  expect(
    capped.opportunities.find(
      (r) => r.query === "photo filters" && r.kind === "no_clicks",
    )?.evidence,
  ).toContain("on this page");
  await db`delete from search_daily where link_id=${id} and date=${dates[40]} and report='totals'`;
  expect(await searchReport(api, viewer, w, p, {})).toMatchObject({
    partial: true,
    comparable: false,
    opportunities: [],
    previous: null,
  });
  await main.unlink(id);
  expect(await searchReport(api, viewer, w, p, {})).toMatchObject({
    link: null,
    pairs: [],
    inspections: [],
  });
}, 30000);
