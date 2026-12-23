import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import {
  readDatabaseConfig,
  readMigrationConfig,
  readWorkerDatabaseConfig,
} from "@repo/config";
import {
  siteBatch,
  siteTraffic,
  type SiteBatch,
  type SiteEvent,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  authSchema,
  ingestSiteEvents,
  openDatabase,
  purgeSiteEvents,
  queueCollectorDnsChecks,
  siteService,
  taskRunner,
  siteEventService,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";
import { setScope } from "../src/tenant";

const config = readDatabaseConfig(process.env);
const workerConfig = readWorkerDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [
  config.DATABASE_URL,
  workerConfig.DATABASE_URL,
  DATABASE_URL_UNPOOLED,
]) {
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Site traffic fixtures require local PostgreSQL");
}
const db = connect(DATABASE_URL_UNPOOLED, 1);
const api = openDatabase(config);
const worker = openDatabase(workerConfig);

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
const owner = member("Owner");
const admin = member("Admin");
const viewer = member("Viewer");
const org = workspaceService(api, owner);
const hostname = "example.org";
const subdomain = "docs." + hostname;
const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
const window = { from: yesterday, to: yesterday, timeZone: "UTC" };
const event: SiteEvent = {
  id: randomUUID(),
  at: yesterday + "T23:30:00.000Z",
  path: "/pricing",
  status: 200,
  source: "GPTBot",
  kind: "crawler",
  confidence: "claimed",
};
const batch = siteBatch.parse({
  hostname,
  collection: "worker",
  events: [event],
  gaps: [],
});

beforeAll(async () => {
  await api.db.insert(authSchema.user).values([owner, admin, viewer]);
});
afterAll(async () => {
  await db`delete from "user" where id in (${owner.id},${admin.id},${viewer.id})`;
  await Promise.all([api.close(), worker.close(), db.close()]);
});

async function setup() {
  const { id: w } = await org.createWorkspace("Websites");
  const { id: p } = await org.createProject(w, "Main");
  const { id: q } = await org.createProject(w, "Unshared");
  for (const [person, role] of [
    [admin, "admin"],
    [viewer, "viewer"],
  ] as const) {
    const { token } = await org.invite(w, {
      email: person.email,
      role,
      projectIds: [p],
    });
    await workspaceService(api, person).accept(token);
  }
  await db`insert into site_profiles(workspace_id,project_id,hostname,url,reviewed)
    values (${w},${p},${hostname},'https://example.org/',true)`;
  await db`insert into project_domains(workspace_id,project_id,hostname) values
    (${w},${p},${hostname}),(${w},${p},${subdomain})`;
  await db`insert into verification_challenges(workspace_id,project_id,hostname,value,method,verified_at)
    values (${w},${p},${hostname},${randomUUID()},'dns',now())`;
  return {
    w,
    p,
    q,
    manager: siteEventService(api, admin, w, p),
    reader: siteEventService(api, viewer, w, p),
  };
}

test("traffic access requires an assigned project and management requires a verified domain and an admin", async () => {
  const { w, p, q, manager, reader } = await setup();
  expect(await reader.collectors()).toMatchObject([
    { hostname, verified: true, collection: null },
    { hostname: subdomain, verified: false, collection: null },
  ]);
  await expect(
    siteEventService(api, admin, w, q).report(window),
  ).rejects.toMatchObject({ status: 404 });
  await expect(reader.issue(hostname, "worker", false)).rejects.toMatchObject({
    status: 403,
  });
  await expect(manager.issue(subdomain, "worker", false)).rejects.toMatchObject(
    { code: "SITE_UNVERIFIED" },
  );
  const { key } = await manager.issue(hostname, "worker", false);
  expect(key).toMatch(/^ped_site_[A-Za-z0-9_-]{43}$/);
  const [saved] =
    await db`select key_digest from site_collectors where project_id=${p}`;
  expect(saved.key_digest).toBe(createHash("sha256").update(key).digest("hex"));
  expect(JSON.stringify(await manager.collectors())).not.toContain(key);
  await expect(
    api.db.execute(sql`select key_digest from site_collectors`).execute(),
  ).rejects.toMatchObject({ cause: { code: "42501" } });
  await expect(manager.issue(hostname, "worker", false)).rejects.toMatchObject({
    code: "SITE_KEY_ACTIVE",
  });
  await expect(reader.revoke(hostname)).rejects.toMatchObject({ status: 403 });
  await expect(
    ingestSiteEvents(api, key, { ...batch, hostname: subdomain }),
  ).rejects.toMatchObject({ code: "SITE_KEY_INVALID" });
  await expect(
    ingestSiteEvents(api, key, { ...batch, collection: "logs" }),
  ).rejects.toMatchObject({ code: "SITE_SOURCE_MISMATCH" });
  expect(await ingestSiteEvents(api, key, batch)).toEqual({
    accepted: 1,
    duplicates: 0,
    gaps: 0,
  });
  await api.db.transaction(async (tx) => {
    await setScope(tx, owner.id, w, q, "");
    expect(
      (await tx.execute(sql`select * from site_events`)).rows,
    ).toHaveLength(0);
    expect(
      (await tx.execute(sql`select hostname from site_collectors`)).rows,
    ).toHaveLength(0);
  });
  await db`update verification_challenges set expires_at=now() where project_id=${p}`;
  await expect(ingestSiteEvents(api, key, batch)).rejects.toMatchObject({
    code: "SITE_UNVERIFIED",
  });
  expect((await reader.report(window)).rows).toEqual([]);
  await manager.revoke(hostname);
  await expect(ingestSiteEvents(api, key, batch)).rejects.toMatchObject({
    code: "SITE_KEY_INVALID",
  });
});

test("retries, concurrent delivery, key rotation and revocation preserve idempotency per site and collection", async () => {
  const { p, manager, reader } = await setup();
  const { key } = await manager.issue(hostname, "worker", false);
  const sent: SiteBatch = {
    ...batch,
    events: [
      event,
      event,
      { ...event, id: randomUUID(), status: 404 },
      { ...event, id: randomUUID() },
    ],
    gaps: [{ id: randomUUID(), reason: "offline", at: event.at, count: 7 }],
  };
  const receipts = await Promise.all([
    ingestSiteEvents(api, key, sent),
    ingestSiteEvents(api, key, sent),
  ]);
  expect(receipts).toContainEqual({ accepted: 3, duplicates: 1, gaps: 1 });
  expect(receipts).toContainEqual({ accepted: 0, duplicates: 5, gaps: 0 });
  const report = siteTraffic.parse(await reader.report(window));
  expect(report.rows).toMatchObject([
    {
      hostname,
      path: event.path,
      status: 200,
      count: 2,
      confidence: "claimed",
      lastAt: event.at,
    },
    { hostname, path: event.path, status: 404, count: 1 },
  ]);
  expect(report.gaps).toEqual([
    { hostname, at: event.at, reason: "offline", count: 7 },
  ]);
  expect(report.truncated).toBe(false);
  expect(report.collectors[0]?.lastReceivedAt).toBeTruthy();
  expect(
    (await reader.report({ ...window, timeZone: "Asia/Kolkata" })).rows,
  ).toEqual([]);
  const rotated = await manager.issue(hostname, "worker", true);
  await expect(ingestSiteEvents(api, key, batch)).rejects.toMatchObject({
    code: "SITE_KEY_INVALID",
  });
  expect(await ingestSiteEvents(api, rotated.key, sent)).toEqual({
    accepted: 0,
    duplicates: 5,
    gaps: 0,
  });
  const logs: SiteBatch = { ...batch, collection: "logs" };
  await expect(manager.importLogs(logs)).rejects.toMatchObject({
    code: "SITE_SOURCE_MISMATCH",
  });
  await manager.revoke(hostname);
  await expect(manager.importLogs(logs)).rejects.toMatchObject({
    code: "SITE_SOURCE_MISMATCH",
  });
  expect((await reader.report(window)).rows).toEqual(report.rows);
  const logKey = await manager.issue(hostname, "logs", false);
  await expect(reader.importLogs(logs)).rejects.toMatchObject({ status: 403 });
  expect(await manager.importLogs(logs)).toEqual({
    accepted: 1,
    duplicates: 0,
    gaps: 0,
  });
  expect(await ingestSiteEvents(api, logKey.key, logs)).toEqual({
    accepted: 0,
    duplicates: 1,
    gaps: 0,
  });
  const audits = await db<
    { action: string; subject: string }[]
  >`select action,subject from audit_events where project_id=${p} and action like 'site.%' order by created_at`;
  expect(audits.map((a) => a.action)).toEqual([
    "site.key_issued",
    "site.key_rotated",
    "site.key_revoked",
    "site.key_issued",
    "site.logs_imported",
  ]);
  expect(audits.every((a) => a.subject === hostname)).toBe(true);
});

test("verified subdomains accept identical event IDs independently and require their own key", async () => {
  const { w, p, manager, reader } = await setup();
  await db`insert into verification_challenges(workspace_id,project_id,hostname,value,method,verified_at)
    values (${w},${p},${subdomain},${randomUUID()},'dns',now())`;
  const root = await manager.issue(hostname, "worker", false);
  const docs = await manager.issue(subdomain, "worker", false);
  const subBatch = { ...batch, hostname: subdomain };
  await expect(ingestSiteEvents(api, root.key, subBatch)).rejects.toMatchObject(
    { code: "SITE_KEY_INVALID" },
  );
  expect((await ingestSiteEvents(api, root.key, batch)).accepted).toBe(1);
  expect((await ingestSiteEvents(api, docs.key, subBatch)).accepted).toBe(1);
  const report = await reader.report(window);
  expect(report.rows.map((row) => row.hostname).sort()).toEqual([
    subdomain,
    hostname,
  ]);
});

test("the UTC daily cap is atomic and counts only new events and gaps across key changes", async () => {
  const { p, manager } = await setup();
  const { key } = await manager.issue(hostname, "worker", false);
  await db`update site_collectors set last_received_at=now(),received_today=9999 where project_id=${p}`;
  await expect(
    ingestSiteEvents(api, key, {
      ...batch,
      gaps: [{ id: randomUUID(), at: event.at, reason: "cache", count: 2 }],
    }),
  ).rejects.toMatchObject({ code: "SITE_EVENT_LIMIT", status: 429 });
  expect((await manager.report(window)).rows).toEqual([]);
  expect((await ingestSiteEvents(api, key, batch)).accepted).toBe(1);
  await manager.revoke(hostname);
  const changed = await manager.issue(hostname, "worker", false);
  expect((await ingestSiteEvents(api, changed.key, batch)).duplicates).toBe(1);
  const next = { ...batch, events: [{ ...event, id: randomUUID() }] };
  await expect(ingestSiteEvents(api, changed.key, next)).rejects.toMatchObject({
    status: 429,
  });
  await db`update site_collectors set last_received_at=now()-interval '24 hours' where project_id=${p}`;
  expect((await ingestSiteEvents(api, changed.key, next)).accepted).toBe(1);
});

test("old and future events are rejected, expired events disappear before worker cleanup", async () => {
  const { p, manager } = await setup();
  const { key } = await manager.issue(hostname, "worker", false);
  for (const offset of [-31 * 86400000, 3600000]) {
    const at = new Date(Date.now() + offset).toISOString();
    await expect(
      ingestSiteEvents(api, key, { ...batch, events: [{ ...event, at }] }),
    ).rejects.toMatchObject({ code: "SITE_EVENT_TIME" });
  }
  await ingestSiteEvents(api, key, {
    ...batch,
    gaps: [
      { id: randomUUID(), at: event.at, reason: "missing_logs", count: 3 },
    ],
  });
  await db`update site_events set occurred_at=now()-interval '31 days' where project_id=${p} and reason is null`;
  const report = await manager.report({
    ...window,
    from: new Date(Date.now() - 32 * 86400000).toISOString().slice(0, 10),
  });
  expect(report.rows).toEqual([]);
  expect(report.gaps).toHaveLength(1);
  await expect(purgeSiteEvents(api)).rejects.toMatchObject({
    cause: { code: "42501" },
  });
  await purgeSiteEvents(worker);
  expect(
    await db<
      { reason: string }[]
    >`select reason from site_events where project_id=${p}`,
  ).toEqual([{ reason: "missing_logs" }]);
});

const runner = taskRunner(worker);

async function claimProof(host: string, value: string) {
  const [job] = await runner.leaseDeliveries();
  expect(job?.queue).toBe("website");
  const { taskId } = job!;
  expect(await runner.claim(taskId, "website")).toBe(1);
  expect(await runner.siteInput(taskId, 1)).toEqual({
    kind: "verification",
    hostname: host,
    method: "dns",
    value,
  });
  return taskId;
}

async function verifiedCollector() {
  const { w, p, manager } = await setup();
  const service = siteService(api, admin, w, p);
  const proof = (await service.issue({ hostname, method: "dns" })).domains[0]!
    .challenge!;
  await service.request(proof.id);
  const initial = await claimProof(hostname, proof.value);
  expect(await runner.completeSite(initial, 1, { proof: "valid" })).toBe(true);
  const [crawl] = await runner.leaseDeliveries();
  expect(await runner.claim(crawl!.taskId, "website")).toBe(1);
  const input = await runner.siteInput(crawl!.taskId, 1);
  if (input?.kind !== "site_crawl") throw new Error("Expected first crawl");
  await runner.saveCrawl(
    crawl!.taskId,
    1,
    { ...input.state, initialized: true },
    0,
    true,
  );
  const { key } = await manager.issue(hostname, "logs", false);
  await db`update tasks set created_at=now()-interval '5 days' where id=${initial}`;
  return { w, p, manager, service, proof, key };
}

test("only the worker queues one DNS recheck, with no extension until the verifier succeeds", async () => {
  const { p, service, proof, key } = await verifiedCollector();
  await expect(queueCollectorDnsChecks(api)).rejects.toMatchObject({
    cause: { code: "42501" },
  });
  expect(await queueCollectorDnsChecks(worker)).toBe(0);
  await db`update verification_challenges set expires_at=now()+interval '40 hours' where project_id=${p}`;
  const current = async () => (await service.get())!.domains[0]!.challenge!;
  const due = await current();
  const queued = await Promise.all([
    queueCollectorDnsChecks(worker),
    queueCollectorDnsChecks(worker),
  ]);
  expect(queued.sort()).toEqual([0, 1]);
  expect(await current()).toEqual(due);
  const task = await claimProof(hostname, proof.value);
  expect(await queueCollectorDnsChecks(worker)).toBe(0);
  expect(await runner.completeSite(task, 1, { proof: "missing" })).toBe(true);
  expect(await current()).toEqual(due);
  const logs: SiteBatch = { ...batch, collection: "logs" };
  await expect(ingestSiteEvents(api, key, logs)).rejects.toMatchObject({
    code: "SITE_UNVERIFIED",
  });
  expect(await queueCollectorDnsChecks(worker)).toBe(0);
  await db`update tasks set created_at=now()-interval '7 hours' where id=${task}`;
  expect(await queueCollectorDnsChecks(worker)).toBe(1);
  const retry = await claimProof(hostname, proof.value);
  expect(await runner.completeSite(retry, 1, { proof: "valid" })).toBe(true);
  expect(Date.parse((await current()).expiresAt)).toBeGreaterThan(
    Date.now() + 6 * 86400000,
  );
  expect(await queueCollectorDnsChecks(worker)).toBe(0);
  expect((await ingestSiteEvents(api, key, logs)).accepted).toBe(1);
});

test("DNS scheduling skips revoked access, inactive keys, file proofs, expired and unverified domains", async () => {
  const { p, w, manager } = await verifiedCollector();
  const schedule = () => queueCollectorDnsChecks(worker);
  await db`update verification_challenges set expires_at=now()-interval '1 hour' where project_id=${p}`;
  expect(await schedule()).toBe(0);
  await db`update verification_challenges set expires_at=now()+interval '12 hours',verified_at=null where project_id=${p}`;
  expect(await schedule()).toBe(0);
  await db`update verification_challenges set verified_at=now(),method='file' where project_id=${p}`;
  expect(await schedule()).toBe(0);
  await manager.revoke(hostname);
  await db`update verification_challenges set method='dns' where project_id=${p}`;
  expect(await schedule()).toBe(0);
  await manager.issue(hostname, "worker", false);
  await org.removeMember(w, admin.id);
  expect(await schedule()).toBe(0);
});
