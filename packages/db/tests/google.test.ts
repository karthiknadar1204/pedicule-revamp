import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  readDatabaseConfig,
  readMigrationConfig,
  readWorkerDatabaseConfig,
} from "@repo/config";
import type {
  GoogleReportKind,
  GoogleProperty,
  GoogleTokens,
  GoogleRow,
  GoogleBatch,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import { searchSetupScopes } from "@repo/contracts";
import {
  authSchema,
  googleRunner,
  googleService,
  openDatabase,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";
import { setScope } from "../src/tenant";
import { searchDaily } from "../src/google-schema";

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
  expect(await main.revoke(grant, [first, second], check)).toBeTrue();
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
  expect(await read(p)).toHaveLength(0);
  const pairs = (await runner.claim(link))!;
  expect(pairs.request.report).toBe("pairs");
  expect(await runner.complete(pairs, empty)).toBe(true);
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
  expect(Date.parse(day) - Date.parse(refresh.request.from)).toBe(7 * 86400000);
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

test("Only the active first-sync claim may replace a missing property and queue a clean import", async () => {
  const { main } = await setup();
  const grant = await main.connect(tokens(), ["search"]);
  const link = await main.link(grant, search);
  const job = (await runner.claim(link))!;
  expect(job.request.firstSync).toBeTrue();
  const replacement = { ...search, id: search.siteUrl! };
  expect(
    await runner.repair({ ...job, lease: randomUUID() }, replacement),
  ).toBeFalse();
  expect(await runner.repair(job, search)).toBeFalse();
  expect(await runner.repair(job, replacement)).toBeTrue();
  expect(await runner.complete(job, empty)).toBeFalse();
  expect(await runner.repair(job, replacement)).toBeFalse();
  const { links } = await main.status();
  expect(links).toHaveLength(1);
  const newLink = links[0]!;
  expect(newLink.id).not.toBe(link);
  expect(newLink.property.id).toBe(replacement.id);
  const next = (await runner.claim(newLink.id))!;
  expect(next.request).toMatchObject({
    firstSync: true,
    report: "totals",
    offset: 0,
  });
  expect(await runner.complete(next, empty)).toBeTrue();
  const pages = (await runner.claim(newLink.id))!;
  expect(await runner.repair(pages, search)).toBeFalse();
}, 30000);

test("Independent reports preserve anonymous totals, replace provisional readings, and keep complete settled hours", async () => {
  const { main } = await setup();
  const grant = await main.connect(tokens(), ["search"]);
  const link = await main.link(grant, search);
  const start = (await runner.claim(link))!;
  expect(start.request).toMatchObject({ fresh: true, report: "totals" });
  const date = start.request.to;
  const settled = new Date(Date.parse(date) - 5 * 86400000)
    .toISOString()
    .slice(0, 10);
  const hour = (at: string, clicks: number, provisional: boolean) => ({
    at,
    clicks,
    impressions: 10,
    provisional,
  });
  const settledHours = [
    hour(settled + "T01:00:00-07:00", 1, false),
    hour(settled + "T01:00:00-08:00", 3, false),
  ];
  const currentHour = date + "T04:00:00-08:00";
  expect(
    await runner.complete(start, {
      ...empty,
      rows: [row(date, { impressions: 100, provisional: true })],
      hours: [...settledHours, hour(currentHour, 2, true)],
    }),
  ).toBeTrue();
  const query = "photo tools";
  const page = "https://photos.invalid/new";
  const publish = async (report: GoogleReportKind, rows: GoogleRow[]) => {
    const job = (await runner.claim(link))!;
    expect(job.request.report).toBe(report);
    expect(await runner.complete(job, { ...empty, rows })).toBeTrue();
  };
  await publish("pages", [row(date, { key: page, impressions: 90 })]);
  await publish("queries", [row(date, { key: query, impressions: 75 })]);
  await publish("pairs", [
    row(date, {
      key: query,
      source: page,
      country: "ind",
      device: "MOBILE",
      impressions: 20,
    }),
    row(date, {
      key: query,
      source: page,
      country: "usa",
      device: "DESKTOP",
      impressions: 15,
    }),
  ]);
  const read =
    () => db`select report, sum(impressions)::int as impressions, bool_or(provisional) as provisional
    from search_daily where link_id=${link} and published and report<>'hours' group by report order by report`;
  expect(await read()).toEqual([
    { report: "pages", impressions: 90, provisional: false },
    { report: "pairs", impressions: 35, provisional: false },
    { report: "queries", impressions: 75, provisional: false },
    { report: "totals", impressions: 100, provisional: true },
  ]);
  await main.requestSync(link);
  const refresh = (await runner.claim(link))!;
  expect(refresh.request.firstSync).toBeFalse();
  expect(
    await runner.repair(refresh, { ...search, id: search.siteUrl! }),
  ).toBeFalse();
  expect(
    await runner.complete(refresh, {
      ...empty,
      rows: [row(date, { impressions: 84, provisional: false })],
      hours: [settledHours[0]!, hour(currentHour, 1, false)],
    }),
  ).toBeTrue();
  await publish("pages", []);
  await publish("queries", []);
  expect(await read()).toHaveLength(4);
  await publish("pairs", []);
  expect(await read()).toEqual([
    { report: "totals", impressions: 84, provisional: false },
  ]);
  const hours =
    await db`select key as "at", clicks::int,impressions::int,provisional from search_daily
    where link_id=${link} and report='hours' and published order by key`;
  expect(hours).toEqual([...settledHours, hour(currentHour, 1, false)]);
}, 30000);

test("Search history backfills contiguous dates even for a new site with no reported searches, then waits three hours", async () => {
  const { main } = await setup();
  const grant = await main.connect(tokens(), ["search"]);
  const link = await main.link(grant, search);
  let days = 0;
  let lastFrom: number | null = null;
  for (let i = 0; i < 9; i++) {
    const totals = (await runner.claim(link))!;
    expect(totals.request.fresh).toBe(i === 0);
    const to = Date.parse(totals.request.to);
    if (lastFrom !== null) expect(to + 86400000).toBe(lastFrom);
    lastFrom = Date.parse(totals.request.from);
    days += (to - lastFrom) / 86400000 + 1;
    expect(await runner.complete(totals, empty)).toBeTrue();
    for (const report of ["pages", "queries", "pairs"]) {
      const job = (await runner.claim(link))!;
      expect(job.request).toMatchObject({
        report,
        from: totals.request.from,
        to: totals.request.to,
      });
      expect(await runner.complete(job, empty)).toBeTrue();
    }
  }
  expect(days).toBe(480);
  expect(await runner.claim(link)).toBeNull();
  const [state] =
    await db`select status,extract(epoch from next_at-now())::int as delay from sync_cursors where link_id=${link}`;
  expect(state.status).toBe("ready");
  expect(state.delay).toBeGreaterThan(10790);
  expect(state.delay).toBeLessThanOrEqual(10800);
}, 30000);

test("first sync repair stays on the same project, grant and service and failed remote revocation still purges credentials", async () => {
  const { main, other, reader, manager } = await setup();
  const secret = tokens();
  const id = await main.connect(
    { ...secret, scopes: [...searchSetupScopes] },
    secret.services,
  );
  expect((await main.status()).grants[0]?.setupAccess).toBeTrue();
  expect((await reader.status()).grants).toHaveLength(0);
  const old = await main.link(id, search);
  const target = { ...search, id: search.siteUrl! };
  const another = await main.connect(tokens(), ["search"]);
  expect(
    (await main.status()).grants.find((g) => g.id === another)?.setupAccess,
  ).toBeFalse();
  await expect(other.link(id, target, old)).rejects.toMatchObject({
    code: "GOOGLE_LINKS_CHANGED",
  });
  await expect(main.link(another, target, old)).rejects.toMatchObject({
    code: "GOOGLE_LINKS_CHANGED",
  });
  await expect(main.link(id, analytics, old)).rejects.toMatchObject({
    code: "GOOGLE_LINKS_CHANGED",
  });
  await expect(manager.link(id, target, old)).rejects.toMatchObject({
    status: 404,
  });
  const fresh = await main.link(id, target, old);
  expect(await runner.claim(old)).toBeNull();
  expect((await main.status()).links.map((l) => l.id)).toEqual([fresh]);
  await expect(main.link(id, target, old)).rejects.toMatchObject({
    code: "GOOGLE_LINKS_CHANGED",
  });
  const stream = await main.link(id, analytics);
  await main.unlink(stream);
  expect((await main.status()).links.map((l) => l.id)).toEqual([fresh]);
  const cancelled = async () => {
    await fetch("http://localhost/", { signal: AbortSignal.abort() });
  };
  await expect(main.revoke(id, [old], cancelled)).rejects.toMatchObject({
    code: "GOOGLE_LINKS_CHANGED",
  });
  expect(await main.revoke(id, [fresh], cancelled)).toBeFalse();
  expect((await main.status()).links).toHaveLength(0);
  await expect(main.credential(id)).rejects.toMatchObject({ status: 404 });
  expect(await runner.claim(fresh)).toBeNull();
  expect(
    (await db`select sealed from google_grants where id=${id}`)[0].sealed,
  ).toBeNull();
}, 30000);
