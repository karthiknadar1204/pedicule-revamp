import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  readDatabaseConfig,
  readMigrationConfig,
  readWorkerDatabaseConfig,
} from "@repo/config";
import { finding } from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  authSchema,
  competitorService,
  googleService,
  investigationService,
  openDatabase,
  reportService,
  siteEventService,
} from "../src";
import { connect } from "../src/connection";
import { insightSignals } from "../src/insight-signals";
import { reportDays } from "../src/report-records";
import { setScope, tenant, type Tx } from "../src/tenant";

const config = readDatabaseConfig(process.env);
const background = readWorkerDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [
  config.DATABASE_URL,
  background.DATABASE_URL,
  DATABASE_URL_UNPOOLED,
])
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Insight fixtures require isolated PostgreSQL");
const db = connect(DATABASE_URL_UNPOOLED, 1);
const api = openDatabase(config);
const worker = openDatabase(background);
const id = randomUUID();
const actor = {
  id,
  name: "Signals",
  email: id + "@example.org",
  createdAt: new Date(),
  emailVerified: true,
};
const period = { from: "2026-01-01", to: "2026-01-29", timeZone: "UTC" };
const date = (ago: number) =>
  new Date(Date.now() - 86400000 * ago).toISOString();
const recent = {
  from: date(29).slice(0, 10),
  to: date(0).slice(0, 10),
  timeZone: "UTC",
};
type Project = { workspaceId: string; projectId: string; productId: string };
const hostname = "reports.invalid";
const url = "https://" + hostname + "/";

beforeAll(async () => {
  await api.db.insert(authSchema.user).values(actor);
});
afterAll(async () => {
  await db`delete from "user" where id=${id}`;
  await Promise.all([db.close(), api.close(), worker.close()]);
});

function setup() {
  const result = Bun.spawnSync([
    process.execPath,
    "--no-env-file",
    import.meta.dir + "/report-data.ts",
    id,
    "competitors",
  ]);
  if (result.exitCode) throw new Error(result.stderr.toString());
  return JSON.parse(result.stdout.toString()) as Project;
}

function inspect({ workspaceId, projectId }: Project, window: typeof period) {
  const scope = { workspaceId, projectId };
  async function run(tx: Tx) {
    const rows = await reportDays(tx, scope, window, false);
    const signals = await insightSignals(
      tx,
      scope,
      window,
      rows.flatMap((r) =>
        r.records.map((record) => ({
          ...record,
          interval: 1,
          unresolved: false,
        })),
      ),
    );
    return signals.map((s) => finding.parse(s));
  }
  return {
    read: () => tenant(api, actor).scoped(workspaceId, projectId, "read", run),
    async job() {
      const [pass] =
        await db`update detection_passes set due_at=now() where project_id=${projectId} and analyzed_at is null returning id`;
      return worker.db.transaction(async (tx) => {
        await tx.execute(
          sql`select * from pedicule.claim_detection(${pass.id})`,
        );
        await setScope(tx, "", workspaceId, projectId, pass.id);
        return run(tx);
      });
    },
  };
}

test("a conflicting approved price requires review, and a disputed claim or superseded fact cannot drive a correction", async () => {
  const project = setup();
  const { workspaceId, projectId, productId } = project;
  const { read, job } = inspect(project, period);
  const { snapshotId } = await reportService(
    api,
    actor,
    workspaceId,
    projectId,
  ).report(period);
  const service = competitorService(api, actor, workspaceId, projectId);
  expect(await read()).toEqual([]);
  const fact = {
    company: "Acme",
    market: "India",
    productId,
    plan: "Pro",
    attribute: "price",
    value: "$99/month",
    source: url + "pricing?private=omit",
    validFrom: period.from,
    validTo: null,
    insteadOf: null,
    independent: false,
  };
  await service.facts(snapshotId, fact);
  const results = await read();
  expect(results).toMatchObject([
    {
      rule: "inaccurate_claim",
      numerator: 3,
      level: "review",
      destination: url + "pricing",
    },
  ]);
  expect(JSON.stringify(results)).not.toContain("private");
  expect(await job()).toEqual(results);
  const { claims, facts } = await service.report(snapshotId, "original");
  const pro = claims.find((c) => c.plan === "Pro" && c.company === "Acme")!;
  await service.reviews(snapshotId, {
    claimId: pro.id,
    action: "dispute",
    reason: "Needs review",
  });
  expect(await read()).toEqual([]);
  await service.reviews(snapshotId, {
    claimId: pro.id,
    action: "resolve",
    reason: "Checked",
  });
  expect(await read()).toEqual(results);
  await service.facts(snapshotId, {
    ...fact,
    value: "$19/month",
    insteadOf: facts[0]!.id,
  });
  expect(await read()).toEqual([]);
});

test("only complete weeks on an active property can trigger a decline, keeping clicks and sessions separate", async () => {
  const project = setup();
  const { workspaceId, projectId } = project;
  const { read, job } = inspect(project, period);
  const store = googleService(
    api,
    actor,
    workspaceId,
    projectId,
    randomBytes(32).toString("base64"),
  );
  const grant = await store.connect(
    {
      subject: randomUUID(),
      email: actor.email,
      services: ["search", "analytics"],
      scopes: ["webmasters.readonly", "analytics.readonly"],
      accessToken: randomUUID(),
      refreshToken: randomUUID(),
      expiresAt: new Date(Date.now() + 3600000),
    },
    ["search", "analytics"],
  );
  const search = await store.link(grant, {
    service: "search",
    id: "sc-domain:" + hostname,
    siteUrl: "sc-domain:" + hostname,
    name: hostname,
    streamId: null,
    timeZone: "America/Los_Angeles",
  });
  const ga = await store.link(grant, {
    service: "analytics",
    id: "456",
    siteUrl: url,
    name: hostname,
    streamId: "789",
    timeZone: "UTC",
  });
  await db`update property_links set synced_at=now(),date_from='2026-01-01',date_to='2026-01-28' where project_id=${projectId}`;
  await db`update sync_cursors set status='ready' where project_id=${projectId}`;
  await db`insert into search_daily select ${workspaceId},${projectId},${search},'2026-01-28'::date-i,'totals','','','',true,case when i>=7 then 12 else 6 end,100,3 from generate_series(0,13)i`;
  await db`insert into analytics_daily select ${workspaceId},${projectId},${ga},'2026-01-28'::date-i,'sessions','/','google','',true,case when i>=7 then 20 else 5 end,0,0,0 from generate_series(0,13)i`;
  const results = await read();
  expect(results).toMatchObject([
    { rule: "falling_traffic", numerator: 35, denominator: 140 },
    { rule: "falling_traffic", numerator: 42, denominator: 84 },
  ]);
  expect(await job()).toEqual(results);
  await db`update search_daily set published=false where link_id=${search} and date='2026-01-22'`;
  await db`update property_links set limited=true where id=${ga}`;
  expect(await read()).toMatchObject([
    { rule: "data_quality" },
    { rule: "data_quality", numerator: 13 },
  ]);
  await store.unlink(ga);
  await db`update search_daily set published=true,clicks=11 where link_id=${search}`;
  expect(await read()).toEqual([]);
  await store.unlink(search);
  expect(await read()).toEqual([]);
});

test("inspected missing pages trigger immediately, repeat traffic errors need review and healthy responses clear them", async () => {
  const project = setup();
  const { workspaceId, projectId } = project;
  const { read, job } = inspect(project, recent);
  const { snapshotId } = await reportService(
    api,
    actor,
    workspaceId,
    projectId,
  ).report(period);
  const pages = investigationService(api, actor, workspaceId, projectId);
  const { id: versionId } = await pages.inspect(snapshotId, {
    url,
    market: "India",
    requestKey: randomUUID(),
  });
  const audit = {
    originalUrl: url,
    httpStatus: 404,
    observedAt: date(3),
    checks: [],
    redirects: [],
  };
  await db`select pedicule.finish_page(${versionId},pedicule.claim_job(${versionId},'website'),${JSON.stringify(audit)}::text::jsonb)`;
  expect(await read()).toMatchObject([
    {
      rule: "broken_destination",
      level: "action",
      evidence: [{ versionId, snapshotId }],
    },
  ]);
  await db`insert into verification_challenges(workspace_id,project_id,hostname,value,method,verified_at)
    values(${workspaceId},${projectId},${hostname},${randomUUID()},'dns',now())`;
  const store = siteEventService(api, actor, workspaceId, projectId);
  await store.issue(hostname, "logs", false);
  const event = (path: string, status: number, ago: number) => ({
    id: randomUUID(),
    at: date(ago),
    path,
    status,
    kind: "crawler" as const,
    source: "GPTBot",
    confidence: "verified" as const,
  });
  await store.importLogs({
    hostname,
    collection: "logs",
    events: [
      event("/", 200, 1),
      event("/guide", 404, 2),
      event("/guide", 410, 1),
      { ...event("/noise", 404, 1), confidence: "claimed" },
      { ...event("/noise", 404, 2), confidence: "claimed" },
    ],
    gaps: [],
  });
  const results = await read();
  expect(results).toMatchObject([
    {
      rule: "broken_destination",
      level: "review",
      destination: url + "guide",
      numerator: 2,
    },
  ]);
  expect(await job()).toEqual(results);
  await store.importLogs({
    hostname,
    collection: "logs",
    events: [event("/guide", 200, 0)],
    gaps: [{ id: randomUUID(), at: date(0), reason: "offline", count: 7 }],
  });
  expect(await read()).toMatchObject([
    { rule: "data_quality", level: "warning", numerator: 7, denominator: 13 },
  ]);
  await db`update verification_challenges set expires_at=now() where project_id=${projectId}`;
  expect(await read()).toMatchObject([
    { rule: "broken_destination", level: "action", destination: url },
  ]);
});
