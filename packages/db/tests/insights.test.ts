import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  readDatabaseConfig,
  readMigrationConfig,
  readWorkerDatabaseConfig,
} from "@repo/config";
import { sql } from "drizzle-orm";
import {
  authSchema,
  checkRunner,
  insightService,
  openDatabase,
  siteEventService,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";
import { setScope } from "../src/tenant";

const config = readDatabaseConfig(process.env);
const background = readWorkerDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [
  config.DATABASE_URL,
  background.DATABASE_URL,
  DATABASE_URL_UNPOOLED,
])
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Insight tests require isolated PostgreSQL");
const db = connect(DATABASE_URL_UNPOOLED, 1);
const api = openDatabase(config);
const worker = openDatabase(background);
const runner = checkRunner(worker);
function user(name: string) {
  const id = randomUUID();
  return {
    id,
    name,
    email: id + "@example.org",
    createdAt: new Date(),
    emailVerified: true,
  };
}
const owner = user("Owner");
const viewer = user("Viewer");
const org = workspaceService(api, owner);
beforeAll(async () => {
  await api.db.insert(authSchema.user).values([owner, viewer]);
});
afterAll(async () => {
  await db`delete from "user" where id in (${owner.id},${viewer.id})`;
  await Promise.all([db.close(), api.close(), worker.close()]);
});

async function setup() {
  const { id: w } = await org.createWorkspace("Site");
  const { id: p } = await org.createProject(w, "Main");
  const { id: other } = await org.createProject(w, "Hidden");
  const { token } = await org.invite(w, {
    email: viewer.email,
    role: "viewer",
    projectIds: [p],
  });
  await workspaceService(api, viewer).accept(token);
  await db`insert into site_profiles(workspace_id,project_id,hostname,url,time_zone,reviewed)
    values (${w},${p},'example.org','https://example.org/','UTC',true)`;
  const logs = siteEventService(api, owner, w, p);
  for (const hostname of ["example.org", "www.example.org"]) {
    await db`insert into project_domains(workspace_id,project_id,hostname) values(${w},${p},${hostname})`;
    await db`insert into verification_challenges(workspace_id,project_id,hostname,value,method,verified_at)
      values (${w},${p},${hostname},${randomUUID()},'dns',now())`;
    await logs.issue(hostname, "logs", false);
  }
  async function gap(hostname: string) {
    await logs.importLogs({
      hostname,
      collection: "logs",
      events: [],
      gaps: [
        {
          id: randomUUID(),
          count: 4,
          reason: "offline",
          at: new Date().toISOString(),
        },
      ],
    });
  }
  return {
    w,
    p,
    other,
    gap,
    service: insightService(api, owner, w, p),
    reader: insightService(api, viewer, w, p),
  };
}
async function due(p: string) {
  const pending =
    await db`update detection_passes set due_at=now() where project_id=${p} and analyzed_at is null returning id`;
  expect(pending).toHaveLength(1);
  return pending[0].id as string;
}

test("coalesced imports run once, retain decisions and evidence on replay, and drop unsupported groups", async () => {
  const { w, p, other, reader, service, gap } = await setup();
  expect((await reader.report()).state).toEqual("empty");
  await gap("example.org");
  await gap("www.example.org");
  expect((await reader.report()).state).toEqual("pending");
  const pass = await due(p);
  expect(await runner.dueDetections()).toContain(pass);
  const runs = await Promise.all([runner.detect(pass), runner.detect(pass)]);
  expect(runs.sort()).toEqual([false, true]);
  const report = await reader.report();
  expect(report.state).toBe("ready");
  expect(report.proposals).toHaveLength(2);
  const first = report.proposals[0]!;
  const second = report.proposals[1]!;
  expect(first.findings[0]).toMatchObject({
    rule: "data_quality",
    numerator: 4,
    evidence: [{ kind: "traffic" }],
  });
  await expect(reader.refresh()).rejects.toMatchObject({ status: 403 });
  await expect(
    reader.review(first.id, { action: "dismiss", revision: 1 }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    insightService(api, viewer, w, other).report(),
  ).rejects.toMatchObject({ status: 404 });
  await expect(
    insightService(api, owner, w, other).review(first.id, {
      action: "dismiss",
      revision: 1,
    }),
  ).rejects.toMatchObject({ status: 404 });
  expect((await service.refresh()).proposals).toEqual(report.proposals);
  for (const count of await db`select
      (select count(*)::int from proposals where project_id=${p}) as groups,
      (select count(*)::int from findings where project_id=${p}) as findings,
      (select count(*)::int from finding_evidence where project_id=${p}) as evidence`)
    expect(count).toEqual({ groups: 2, findings: 2, evidence: 2 });
  await service.review(first.id, {
    action: "duplicate",
    duplicateOf: second.id,
    revision: 1,
  });
  expect((await service.refresh()).proposals[0]).toMatchObject({
    status: "duplicate",
    duplicateOf: second.id,
    revision: 2,
  });
  await expect(
    service.review(second.id, {
      action: "duplicate",
      duplicateOf: first.id,
      revision: 1,
    }),
  ).rejects.toMatchObject({ status: 400 });
  await service.review(first.id, { action: "reopen", revision: 2 });
  await expect(
    service.review(first.id, { action: "dismiss", revision: 2 }),
  ).rejects.toMatchObject({ status: 409 });
  const changes = await Promise.allSettled([
    service.review(first.id, { action: "dismiss", revision: 3 }),
    service.review(first.id, { action: "dismiss", revision: 3 }),
  ]);
  expect(changes.filter((c) => c.status === "fulfilled")).toHaveLength(1);
  await gap(first.findings[0]!.need);
  expect(await runner.detect(await due(p))).toBe(true);
  const revised = (await reader.report()).proposals.find(
    (group) => group.id === first.id,
  )!;
  expect(revised).toMatchObject({ status: "dismissed", revision: 5 });
  expect(revised.findings[0]?.numerator).toBe(8);
  await service.review(first.id, { action: "reopen", revision: 5 });
  expect(
    (await service.refresh()).proposals.find((g) => g.id === first.id)?.status,
  ).toEqual("reopened");
  await db`update verification_challenges set expires_at=now() where project_id=${p}`;
  expect(await runner.detect(await due(p))).toBe(true);
  expect((await reader.report()).proposals).toEqual([]);
  expect(
    await db`select id from audit_events where project_id=${p} and action='insight.review'`,
  ).toHaveLength(4);
}, 30_000);

test("background reads require a claimed, due pass and expire at the transaction boundary", async () => {
  const { w, p, other, gap } = await setup();
  await gap("example.org");
  const pass = await due(p);
  const read = sql`select data from proposals union all select to_jsonb(path) from site_events`;
  await worker.db.transaction(async (tx) => {
    await setScope(tx, "", w, p, pass);
    expect((await tx.execute(read)).rows).toHaveLength(0);
    await tx.execute(sql`select * from pedicule.claim_detection(${pass})`);
    expect((await tx.execute(read)).rows).toHaveLength(1);
    await setScope(tx, "", w, other, pass);
    expect((await tx.execute(read)).rows).toHaveLength(0);
  });
  await worker.db.transaction(async (tx) => {
    await setScope(tx, "", w, p, pass);
    expect((await tx.execute(read)).rows).toHaveLength(0);
  });
  await expect(
    Promise.resolve(
      api.db.execute(sql`select * from pedicule.claim_detection(${pass})`),
    ),
  ).rejects.toMatchObject({ cause: { code: "42501" } });
}, 30_000);

test("failed analysis retries from saved data and keeps the last completed report", async () => {
  const { p, gap, service } = await setup();
  await gap("example.org");
  const saved = await service.refresh();
  await db`update site_profiles set time_zone='Invalid/Timezone' where project_id=${p}`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const pass = await due(p);
    await expect(runner.detect(pass)).rejects.toThrow(
      "Insight analysis failed",
    );
    const report = await service.report();
    expect(report.state).toBe(attempt === 3 ? "failed" : "pending");
    expect(report.proposals).toEqual(saved.proposals);
    expect(await runner.dueDetections()).not.toContain(pass);
  }
  await db`update site_profiles set time_zone='UTC' where project_id=${p}`;
  expect(await runner.detect(await due(p))).toBe(true);
  expect((await service.report()).proposals).toEqual(saved.proposals);
}, 30_000);

test("a completed answer reaches the same saved proposal through automatic and manual analysis", async () => {
  const date = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const project = Bun.spawnSync([
    process.execPath,
    "--no-env-file",
    import.meta.dir + "/report-data.ts",
    owner.id,
    "single-miss",
    date,
  ]);
  if (project.exitCode) throw new Error(project.stderr.toString());
  const { workspaceId, projectId } = JSON.parse(project.stdout.toString()) as {
    workspaceId: string;
    projectId: string;
  };
  const service = insightService(api, owner, workspaceId, projectId);
  expect(await runner.detect(await due(projectId))).toBe(true);
  const report = await service.report();
  expect(report.answers).toBe(1);
  const item = report.proposals.find((group) =>
    group.findings.some((f) => f.rule === "repeated_omission"),
  );
  expect(item?.level).toBe("watch");
  const evidence = item!.findings[0]!.evidence[0]!;
  expect(evidence).toMatchObject({ kind: "answer", date });
  expect(evidence.answerId).toBeTruthy();
  expect(evidence.observationId).toBeTruthy();
  expect((await service.refresh()).proposals).toEqual(report.proposals);
  await db`update checks set capture=jsonb_set(capture,'{citationsComplete}','false'::jsonb)
    where id=(select check_id from answers where id=${evidence.answerId!})`;
  expect(await runner.detect(await due(projectId))).toBe(true);
  expect(
    (await service.report()).proposals.some((p) => p.level === "warning"),
  ).toBe(true);
}, 30_000);

test("accepted content findings and their evidence remain readable after a new monitoring pass", async () => {
  const { p, reader, service, gap } = await setup();
  await gap("example.org");
  const [original] = (await service.refresh()).proposals;
  const id = original!.id;
  await db`update proposals set key='content:'||id::text,status='accepted' where project_id=${p} and id=${id}`;
  await db`update findings set data=jsonb_set(data, '{rule}', '"seo_content"') where proposal_id=${id}`;
  await db`update finding_evidence set data=jsonb_set(data, '{kind}', '"keyword"') where finding_id in (select id from findings where proposal_id=${id})`;
  const saved = (await reader.report()).proposals.find(
    (item) => item.id === id,
  );
  expect(saved).toMatchObject({
    status: "accepted",
    findings: [{ rule: "seo_content", evidence: [{ kind: "keyword" }] }],
  });
  await service.refresh();
  expect(
    (await reader.report()).proposals.filter((item) => item.id === id),
  ).toEqual([saved!]);
});
