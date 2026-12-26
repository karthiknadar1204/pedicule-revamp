import { projectCredential } from "./project-credential";
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import {
  readDatabaseConfig,
  readMigrationConfig,
  readWorkerDatabaseConfig,
} from "@repo/config";
import {
  MENTION_RULE,
  parseSuggestions,
  quoteInput,
  answer as answerSchema,
  type AssessmentInput,
  type QuoteInput,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  dispatchAssessments,
  authSchema,
  checkRunner,
  checkService,
  competitorService,
  insightService,
  libraryService,
  notificationService,
  openDatabase,
  reportService,
  siteService,
  spendingService,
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
    throw new Error("Check fixtures require local PostgreSQL");
}
const db = connect(DATABASE_URL_UNPOOLED, 1);
const api = openDatabase(config);
const worker = openDatabase(workerConfig);
const runner = checkRunner(worker);
const vault = randomBytes(32).toString("base64");

function actor(name: string) {
  const id = crypto.randomUUID();
  return {
    id,
    name,
    email: id + "@example.org",
    emailVerified: true,
    createdAt: new Date(),
  };
}

const owner = actor("Owner");
const viewer = actor("Viewer");
const agency = workspaceService(api, owner);
const question = "How do I track expenses?";

async function setup() {
  const { id: w } = await agency.createWorkspace("Checks");
  const { id: p } = await agency.createProject(w, "Accounts");
  const { id: other } = await agency.createProject(w, "Reports");
  const invitation = await agency.invite(w, {
    email: viewer.email,
    role: "viewer",
    projectIds: [p],
  });
  await workspaceService(api, viewer).accept(invitation.token);
  const targetUrl = "https://" + p + ".invalid/";
  const site = siteService(api, owner, w, p);
  await site.add({ url: targetUrl });
  await site.save({
    company: "Accounts",
    market: "India",
    language: "en",
    timeZone: "UTC",
    products: ["Desk"],
    exclusions: [],
    subdomains: [],
    description: "",
    reviewed: true,
  });
  const library = libraryService(api, owner, w, p);
  const buyer = await library.saveLabel("buyers", null, {
    name: "Founders",
    evidence: "",
  });
  const topic = await library.saveLabel("topics", null, {
    name: "Accounting",
    evidence: "",
  });
  const { id, revision } = await library.create({
    text: question,
    productId: (await library.products())[0]!.id,
    buyerId: buyer.id,
    topicId: topic.id,
    market: "India",
    language: "en",
    journey: "decision",
    intent: "Purchase",
    constraints: "",
    targetUrl,
    source: "manual",
    track: "monitoring",
    evidence: "",
  });
  await library.review({ items: [{ id, revision }], status: "approved" });
  const set = await library.freeze();
  const credential = await projectCredential(api, owner, w, p, "openai", vault);
  const plan: QuoteInput = {
    connectionId: credential.id,
    setId: set.id,
    targetIds: ["nano"],
    markets: ["India"],
    language: "en",
    repeats: 1,
    inputTokens: 4096,
    outputTokens: 512,
    retries: 0,
    judgment: false,
    rendering: false,
    funding: "customer",
  };
  return {
    w,
    p,
    plan,
    revision,
    credential,
    checks: checkService(api, owner, w, p, vault),
    reader: checkService(api, viewer, w, p, vault),
    secondary: checkService(api, owner, w, other, vault),
    spending: spendingService(api, owner, w, p, vault),
  };
}

let fixture: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  await api.db.insert(authSchema.user).values([owner, viewer]);
  fixture = await setup();
}, 30000);

beforeEach(async () => {
  await db`update check_attempts set submitted_at=submitted_at-interval '1 second'
    where workspace_id=${fixture.w} and submitted_at>now()-interval '1 second'`;
});

afterAll(async () => {
  await db`delete from "user" where id in (${owner.id},${viewer.id})`;
  await Promise.all([db.close(), api.close(), worker.close()]);
});

async function request(plan: QuoteInput) {
  const quote = await fixture.spending.preview(plan);
  const input = {
    quoteId: quote.id,
    setVersion: quote.setVersion,
    requestKey: crypto.randomUUID(),
  };
  return { input, quote };
}

async function hold(quoteId: string) {
  const { holds } = await fixture.spending.get();
  const matches = holds.filter((h) => h.quoteId === quoteId);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}

test("unsupported plans, stale versions and missing authorization create no holds", async () => {
  const { w, p, checks, reader, spending, plan } = fixture;
  const unavailable = checkService(api, owner, w, p, undefined);
  const { input } = await request(plan);
  const retry = await request({ ...plan, retries: 1 });
  expect(await unavailable.settings()).toEqual({
    customerReady: false,
    onboardingReady: false,
    scheduleReady: false,
    timeZone: "UTC",
  });
  await expect(reader.settings()).rejects.toMatchObject({ status: 403 });
  await expect(reader.start(input)).rejects.toMatchObject({ status: 403 });
  await expect(unavailable.start(input)).rejects.toMatchObject({
    code: "PROVIDER_UNAVAILABLE",
  });
  await expect(checks.start(retry.input)).rejects.toMatchObject({
    code: "UNSUPPORTED_PLAN",
  });
  await expect(
    checks.start({ ...input, setVersion: null }),
  ).rejects.toMatchObject({
    code: "QUOTE_CHANGED",
  });
  const quoteIds = [input.quoteId, retry.input.quoteId];
  expect(
    (await spending.get()).holds.filter((h) => quoteIds.includes(h.quoteId)),
  ).toHaveLength(0);
  expect(
    (await checks.list()).filter((c) => c.status === "queued"),
  ).toHaveLength(0);
});

test("concurrent starts and claims produce one observation, attempt and usage record", async () => {
  const { w, p, checks, reader, secondary, plan, revision } = fixture;
  const { input, quote } = await request(plan);
  const [first, second] = await Promise.all([
    checks.start(input),
    checks.start(input),
  ]);
  expect(second).toEqual(first);
  const { id } = first;
  await expect(
    checks.start({ ...input, requestKey: crypto.randomUUID() }),
  ).rejects.toMatchObject({ code: "REQUEST_CONFLICT" });
  await expect(
    checks.start({ ...input, setVersion: null }),
  ).rejects.toMatchObject({ code: "REQUEST_CONFLICT" });
  const detail = await checks.detail(id);
  expect(detail).toMatchObject({
    id,
    status: "queued",
    question,
    revision,
    setVersion: quote.setVersion,
    maximumMicros: quote.cost.total,
    costMicros: null,
    answer: null,
  });
  expect(detail.observationId).toBeString();
  expect(await hold(quote.id)).toMatchObject({ status: "reserved", units: 1 });
  expect(
    await db`select a.attempt_id from check_attempts a join observations o using (check_id) where a.check_id = ${id}`,
  ).toHaveLength(1);
  expect((await reader.list()).map((item) => item.id)).toContain(id);
  expect(await reader.detail(id)).toMatchObject({ id, question });
  await expect(checks.receipt(id)).rejects.toMatchObject({
    code: "CHECK_NOT_READY",
  });
  await expect(checks.answer(id)).rejects.toMatchObject({ status: 404 });
  await expect(
    checks.review(id, { company: false, accepted: [] }),
  ).rejects.toMatchObject({ code: "CHECK_NOT_READY" });
  await expect(reader.receipt(id)).rejects.toMatchObject({ status: 403 });
  await expect(
    reader.review(id, { company: false, accepted: [] }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(secondary.detail(id)).rejects.toMatchObject({ status: 404 });
  await api.db.transaction(async (tx) => {
    await setScope(tx, viewer.id, w, p, "");
    expect(
      (
        await tx.execute(
          sql`select raw from check_attempts where check_id=${id}`,
        )
      ).rows,
    ).toHaveLength(0);
  });
  const denied = await Promise.allSettled([
    checkRunner(api).claim(id),
    worker.db.execute(sql`select * from checks`),
  ]);
  for (const result of denied) {
    expect(result).toMatchObject({
      status: "rejected",
      reason: { cause: { code: "42501" } },
    });
  }
  expect(await runner.due()).toContain(id);
  const claims = await Promise.all([runner.claim(id), runner.claim(id)]);
  expect(claims).toContain(null);
  const job = claims.find((claim) => claim !== null)!;
  expect(job).toMatchObject({
    input: { question, market: "India", purpose: "measurement" },
    raw: null,
    receiptId: null,
    credential: { id: plan.connectionId },
  });
  expect((await checks.detail(id)).status).toBe("submitting");
  expect(await runner.due()).not.toContain(id);
  expect(await runner.key(job.credential, vault)).toBe(fixture.credential.key);
  const blocked = { state: "rejected" as const, error: "PROVIDER_UNAVAILABLE" };
  expect(await runner.record(id, job.lease, blocked)).toBe(true);
  expect(await runner.record(id, job.lease, blocked)).toBe(false);
  expect(await checks.detail(id)).toMatchObject({
    status: "failed",
    error: blocked.error,
    costMicros: null,
  });
  expect((await hold(quote.id)).status).toBe("released");
  expect(await runner.claim(id)).toBeNull();
  expect(await checks.start(input)).toEqual(first);
});

for (const rule of ["key", "market"]) {
  test(`revoking ${rule} before the first claim releases the reservation`, async () => {
    const { checks, spending, plan } = fixture;
    const { input } = await request(plan);
    const { id } = await checks.start(input);
    async function enable(enabled: boolean) {
      if (rule === "market")
        await spending.market("nano", { market: "India", enabled });
      else
        await db`update provider_connections set status=${enabled ? "verified" : "unverified"} where id=${plan.connectionId}`;
    }
    await enable(false);
    try {
      expect(await runner.claim(id)).toBeNull();
    } finally {
      await enable(true);
    }
    expect(await checks.detail(id)).toMatchObject({
      status: "failed",
      error: rule === "market" ? "AUTHORIZATION_CHANGED" : "ACCESS_REVOKED",
      costMicros: null,
    });
    expect((await hold(input.quoteId)).status).toBe("released");
    expect(await runner.claim(id)).toBeNull();
    expect(
      await db`select attempt_id from check_attempts where check_id=${id} and submitted_at is not null`,
    ).toHaveLength(0);
  });
}

test("an expired submission lease leaves the amount held and forbids another attempt", async () => {
  const { checks, spending, plan } = fixture;
  const { input, quote } = await request(plan);
  const { id } = await checks.start(input);
  const job = await runner.claim(id);
  expect(job).not.toBeNull();
  const reservation = await hold(quote.id);
  expect(reservation.status).toBe("running");
  await db`update checks set due_at=now()-interval '1 second' where id=${id}`;
  expect(await runner.due()).toContain(id);
  expect(await runner.claim(id)).toBeNull();
  expect(await runner.claim(id)).toBeNull();
  expect(await runner.due()).not.toContain(id);
  expect(
    await runner.record(id, job!.lease, {
      state: "rejected",
      error: "PROVIDER_UNAVAILABLE",
    }),
  ).toBe(false);
  expect(await checks.detail(id)).toMatchObject({
    status: "unresolved",
    error: "SUBMISSION_UNCERTAIN",
    costMicros: null,
    answer: null,
  });
  expect((await hold(quote.id)).status).toBe("running");
  await expect(spending.release(reservation.id)).rejects.toMatchObject({
    code: "HOLD_IN_USE",
  });
  expect((await spending.get()).usage).toMatchObject({
    spentUnits: 0,
    spentMicros: 0,
  });
  expect(
    await db`select id from billable_attempts where hold_id=${reservation.id}`,
  ).toHaveLength(1);
});

test("an unavailable app cannot be replaced by a model API or bought as partial coverage", async () => {
  const { spending, checks, plan } = fixture;
  const routes = await spending.targets();
  for (const id of ["app", "gemini-app", "google-overview", "google-mode"]) {
    const app = routes.find((r) => r.id === id);
    expect(app).toMatchObject({
      channel: "app",
      supplier: "dataforseo",
      login: id === "google-mode" ? "signed-out" : "unknown",
      price: null,
    });
    expect(app?.unavailable).toBeTruthy();
  }
  expect(routes.find((r) => r.id === "gemini-api")).toMatchObject({
    channel: "api",
    supplier: "google",
    search: false,
  });
  expect(routes.find((r) => r.id === "claude")?.unavailable).toBeTruthy();
  const { input, quote } = await request({
    ...plan,
    targetIds: ["nano", "app"],
  });
  expect(quote.planned).toBe(2);
  expect(quote.eligible).toBe(1);
  await expect(checks.start(input)).rejects.toMatchObject({
    code: "UNSUPPORTED_PLAN",
  });
  await expect(
    checks.start({ ...input, approvedEligible: 1 }),
  ).rejects.toMatchObject({
    code: "UNSUPPORTED_PLAN",
  });
  expect((await spending.get()).holds.some((h) => h.quoteId === quote.id)).toBe(
    false,
  );
});

test("a comparison keeps its group active until the final independent attempt ends", async () => {
  const { checks, reader, secondary, plan, spending } = fixture;
  const { input, quote } = await request({
    ...plan,
    targetIds: ["nano", "mini"],
    repeats: 2,
  });
  const [initial, duplicate] = await Promise.all([
    checks.start(input),
    checks.start(input),
  ]);
  expect(initial).toEqual(duplicate);
  const group = await checks.comparison(initial.id);
  expect(group.map((c) => [c.route.id, c.repeat])).toEqual([
    ["nano", 1],
    ["nano", 2],
    ["mini", 1],
    ["mini", 2],
  ]);
  expect(new Set(group.map((c) => c.observationId)).size).toBe(4);
  expect(new Set(group.map((c) => c.comparisonId)).size).toBe(1);
  expect(
    group.every((c) => c.promptId && c.outcome === "pending" && !c.capture),
  ).toBe(true);
  expect(group.reduce((sum, c) => sum + c.maximumMicros, 0)).toBe(
    quote.cost.total,
  );
  expect(await reader.comparison(group[3]!.id)).toEqual(group);
  await expect(secondary.comparison(initial.id)).rejects.toMatchObject({
    status: 404,
  });
  const ids = group.map((c) => c.id);
  const stored: { repeat: number }[] =
    await db`select o.repeat from observations o join checks c on c.id=o.check_id
    where c.quote_id=${quote.id} order by c.ordinal`;
  expect(stored.map((item) => item.repeat)).toEqual(
    group.map((item) => item.repeat),
  );
  const attempts = await Promise.all(ids.map((id) => runner.claim(id)));
  expect(new Set(attempts.map((j) => j!.input.attemptId)).size).toBe(4);
  const keyless = { state: "rejected" as const, error: "PROVIDER_UNAVAILABLE" };
  for (const job of attempts)
    expect(runner.key(job!.credential, vault)).toBe(fixture.credential.key);
  await runner.record(initial.id, attempts[0]!.lease, keyless);
  expect((await hold(quote.id)).status).toBe("running");
  await expect(
    spending.release((await hold(quote.id)).id),
  ).rejects.toMatchObject({ code: "HOLD_IN_USE" });
  await Promise.all(
    ids
      .slice(1)
      .map((id, i) => runner.record(id, attempts[i + 1]!.lease, keyless)),
  );
  expect((await hold(quote.id)).status).toBe("released");
  expect(
    (await checks.comparison(initial.id)).every((c) => c.outcome === "failed"),
  ).toBe(true);
});

test("withdrawing live verification prevents a queued supplier call", async () => {
  const { checks, plan } = fixture;
  const { input } = await request(plan);
  const { id } = await checks.start(input);
  const [old] =
    await db`select verified_at::text from provider_capabilities where id='nano'`;
  await db`update provider_capabilities set verified_at=null where id='nano'`;
  try {
    expect(await runner.claim(id)).toBeNull();
    expect(await checks.detail(id)).toMatchObject({
      outcome: "unsupported",
      error: "ROUTE_UNAVAILABLE",
    });
  } finally {
    await db`update provider_capabilities set verified_at=${old!.verified_at} where id='nano'`;
  }
});

test("settling one check can proceed while another charge references its hold", async () => {
  const { checks, plan } = fixture;
  const { input } = await request({ ...plan, repeats: 2 });
  const { id } = await checks.start(input);
  const [first, second] = await checks.comparison(id);
  const jobs = await Promise.all([
    runner.claim(first!.id),
    runner.claim(second!.id),
  ]);
  const reservation = await hold(input.quoteId);
  await db.begin(async (tx) => {
    await tx`select id from spend_holds where id=${reservation.id} for key share`;
    await worker.db.transaction(async (connection) => {
      await connection.execute(sql`set local lock_timeout = '2s'`);
      const { rows } = await connection.execute(sql`
        select pedicule.record_response(${id},${jobs[0]!.lease},'rejected',null,null,'PROVIDER_UNAVAILABLE') as saved
      `);
      expect(rows[0]?.saved).toBe(true);
    });
  });
  expect((await hold(input.quoteId)).status).toBe("running");
  await runner.record(second!.id, jobs[1]!.lease, {
    state: "rejected",
    error: "PROVIDER_UNAVAILABLE",
  });
  expect((await hold(input.quoteId)).status).toBe("released");
});

test("a charge above its estimate is recorded and independent jobs continue", async () => {
  const { checks, plan } = fixture;
  const { input } = await request({ ...plan, repeats: 2 });
  const { id } = await checks.start(input);
  const [first, second] = await checks.comparison(id);
  const job = await runner.claim(first!.id);
  const amount = first!.maximumMicros + 1;
  await db`insert into usage_events(workspace_id, project_id, hold_id, attempt_id, supplier, account, receipt, amount_micros, units)
    select workspace_id, project_id, hold_id, id, 'openai', ${"connection:" + plan.connectionId}, gen_random_uuid()::text, ${amount}, 1
    from billable_attempts where id=${job!.input.attemptId}`;
  await runner.record(first!.id, job!.lease, {
    state: "unknown",
    error: "SUBMISSION_UNCERTAIN",
  });
  const next = await runner.claim(second!.id);
  expect(next!.credential!.id).toBe(plan.connectionId);
  await runner.record(second!.id, next!.lease, {
    state: "rejected",
    error: "PROVIDER_UNAVAILABLE",
  });
  expect(
    (await fixture.spending.get()).usage.spentMicros,
  ).toBeGreaterThanOrEqual(amount);
  expect((await hold(input.quoteId)).status).toBe("running");
});

async function authorizeMonitoring() {
  await verifyMonitoring(fixture.w, fixture.p);
}

async function verifyMonitoring(w: string, p: string) {
  await agency.updateProject(w, p, { scheduled: true });
  const profile = await siteService(api, owner, w, p).issue({
    hostname: p + ".invalid",
    method: "dns",
  });
  const challenge = profile.domains[0]!.challenge!;
  await db`update verification_challenges set verified_at=now(),checked_at=now() where id=${challenge.id}`;
}

async function approveSchedule(missed: "fresh" | "skip") {
  const { plan } = fixture;
  const { input, quote } = await request({
    ...plan,
    targetIds: ["nano", "mini"],
    repeats: 2,
  });
  return {
    ...input,
    setVersion: quote.setVersion!,
    timing: {
      time: "09:30",
      timeZone: "Asia/Kolkata",
      weekday: null,
      cadence: "daily" as const,
    },
    missed,
  };
}

async function due(id: string, minutes: number) {
  await db`update schedules set next_due_at=date_trunc('second',now())-${minutes}*interval '1 minute',
    timing=jsonb_set(timing,'{time}',to_jsonb(to_char((now()-${minutes}*interval '1 minute') at time zone (timing->>'timeZone'),'HH24:MI')))
    where id=${id}`;
}
test("two scanners race for one window, preserve missed dates and resume with fresh work", async () => {
  const { checks, reader, secondary, spending } = fixture;
  const input = await approveSchedule("fresh");
  await expect(checks.createSchedule(input)).rejects.toMatchObject({
    code: "MONITORING_REQUIRED",
  });
  await authorizeMonitoring();
  await expect(reader.createSchedule(input)).rejects.toMatchObject({
    status: 403,
  });
  await expect(
    checks.createSchedule({ ...input, setVersion: input.setVersion + 1 }),
  ).rejects.toMatchObject({ code: "QUOTE_CHANGED" });
  const created = await checks.createSchedule(input);
  expect(created).toMatchObject({
    status: "active",
    planned: 4,
    occurrences: [],
  });
  expect(created.nextDueAt).toContain("T04:00:00");
  expect(await checks.createSchedule(input)).toEqual(created);
  await expect(
    checks.start({
      quoteId: input.quoteId,
      setVersion: input.setVersion,
      requestKey: crypto.randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "REQUEST_CONFLICT" });
  await expect(
    secondary.updateSchedule(created.id, { action: "cancel" }),
  ).rejects.toMatchObject({ status: 404 });
  const count = (await spending.get()).holds.length;
  await due(created.id, 0);
  const [forged] =
    await db`select pedicule.take_window(id,next_due_at,next_due_at+interval '1 minute') as claimed from schedules where id=${created.id}`;
  expect(forged!.claimed).toBe(false);
  const results = await Promise.all([
    runner.scanSchedules(),
    runner.scanSchedules(),
  ]);
  expect(results.sort()).toEqual([0, 1]);
  const current = (await checks.schedules())[0]!;
  expect(current.occurrences).toHaveLength(1);
  const first = current.occurrences[0]!;
  expect(first).toMatchObject({
    status: "started",
    progress: { planned: 4, pending: 4 },
  });
  expect((await spending.get()).holds.length).toBe(count + 1);
  await expect(reader.cancel(first.checkId!, false)).rejects.toMatchObject({
    status: 403,
  });
  await expect(secondary.progress(first.checkId!)).rejects.toMatchObject({
    status: 404,
  });
  const job = await runner.claim(first.checkId!);
  expect(job).not.toBeNull();
  expect(await checks.cancel(first.checkId!, false)).toMatchObject({
    planned: 4,
    canceled: 3,
    pending: 1,
    partial: true,
    finishedAt: null,
  });
  await runner.record(first.checkId!, job!.lease, {
    state: "rejected",
    error: "OPENAI_429",
  });
  expect(await checks.progress(first.checkId!)).toMatchObject({
    planned: 4,
    canceled: 4,
    pending: 0,
    spentMicros: 0,
    finishedAt: expect.any(String),
  });
  const paused = await checks.updateSchedule(created.id, { action: "pause" });
  expect(paused.nextDueAt).toBeNull();
  expect(await runner.scanSchedules()).toBe(0);
  const resumed = await checks.updateSchedule(created.id, { action: "resume" });
  expect(Date.parse(resumed.nextDueAt!)).toBeGreaterThan(Date.now());
  await due(created.id, 3);
  expect(await runner.scanSchedules()).toBe(1);
  const late = (await checks.schedules())[0]!.occurrences.find(
    (o) => o.checkId !== first.checkId,
  )!;
  expect(late.status).toBe("late");
  expect(late.startedAt! > late.dueAt).toBe(true);
  expect(late.checkId).not.toBe(first.checkId);
  await checks.cancel(late.checkId!, false);
  const closed = await checks.updateSchedule(created.id, { action: "cancel" });
  expect(closed.status).toBe("canceled");
  expect(closed.occurrences).toHaveLength(2);
  await expect(
    checks.updateSchedule(created.id, { action: "resume" }),
  ).rejects.toMatchObject({ code: "SCHEDULE_CANCELED" });
  expect((await reader.comparison(first.checkId!)).length).toBe(4);
});

test("skipped windows and revoked monitoring create no new hold", async () => {
  const { checks, w, p, spending } = fixture;
  await authorizeMonitoring();
  const s = await checks.createSchedule(await approveSchedule("skip"));
  const before = (await spending.get()).holds.length;
  await due(s.id, 5);
  expect(await runner.scanSchedules()).toBe(1);
  expect((await checks.schedules())[0]!.occurrences[0]).toMatchObject({
    status: "missed",
    checkId: null,
  });
  await agency.updateProject(w, p, { scheduled: false });
  await due(s.id, 0);
  expect(await runner.scanSchedules()).toBe(1);
  expect((await checks.schedules())[0]).toMatchObject({
    status: "paused",
    reason: "MONITORING_REQUIRED",
  });
  expect((await spending.get()).holds.length).toBe(before);
  await expect(
    checks.updateSchedule(s.id, { action: "resume" }),
  ).rejects.toMatchObject({ code: "MONITORING_REQUIRED" });
  await checks.updateSchedule(s.id, { action: "cancel" });
});

test("market groups keep one reservation after the start deadline and bound rate-limit retries", async () => {
  const { checks, plan } = fixture;
  const { input } = await request({
    ...plan,
    markets: ["India", "Canada"],
    repeats: 2,
  });
  const { id } = await checks.start(input);
  const rows = await checks.comparison(id);
  expect(rows.map((r) => [r.market, r.repeat])).toEqual([
    ["India", 1],
    ["India", 2],
    ["Canada", 1],
    ["Canada", 2],
  ]);
  const first = await runner.claim(id);
  expect(first).toBeTruthy();
  await db`update spend_holds set expires_at=now()-interval '1 minute' where quote_id=${input.quoteId}`;
  let token = first!.lease;
  for (const delay of [30, 90]) {
    expect(
      await runner.record(id, token, {
        state: "rejected",
        error: "OPENAI_429",
      }),
    ).toBe(true);
    const [scheduled] =
      await db`select ceil(extract(epoch from due_at-now()))::int delay from checks where id=${id}`;
    expect(scheduled!.delay).toBe(delay);
    expect(await runner.claim(id)).toBeNull();
    await db`update checks set due_at=now() where id=${id}`;
    const retry = await runner.claim(id);
    expect(retry?.input.attemptId).toBe(first!.input.attemptId);
    token = retry!.lease;
  }
  await runner.record(id, token, { state: "rejected", error: "OPENAI_429" });
  expect((await checks.detail(id)).outcome).toBe("failed");
  expect(await checks.cancel(id, false)).toMatchObject({
    planned: 4,
    failed: 1,
    canceled: 3,
    pending: 0,
  });
  expect((await hold(input.quoteId)).status).toBe("released");
});

test("a custom schedule advances by local calendar days through a clock change", async () => {
  const { checks } = fixture;
  await authorizeMonitoring();
  const input = await approveSchedule("skip");
  const schedule = await checks.createSchedule({
    ...input,
    timing: {
      cadence: "custom",
      time: "10:00",
      timeZone: "America/New_York",
      weekday: null,
      intervalDays: 14,
    },
  });
  await db`update schedules set next_due_at='2025-03-03T15:00:00Z' where id=${schedule.id}`;
  const [rejected] =
    await db`select pedicule.take_window(id,next_due_at,next_due_at+interval '1 day') as taken from schedules where id=${schedule.id}`;
  expect(rejected!.taken).toBe(false);
  expect(await runner.scanSchedules()).toBe(1);
  const [result] = await checks.schedules();
  expect(result!.nextDueAt).toBe("2025-03-17T14:00:00.000Z");
  expect(result!.occurrences[0]!.status).toBe("missed");
  await checks.updateSchedule(schedule.id, { action: "cancel" });
});

test("a schedule records actual costs and pauses on lost key access", async () => {
  const { checks, plan } = fixture;
  await authorizeMonitoring();
  const { quote, input } = await request(plan);
  const timing = {
    cadence: "weekly" as const,
    weekday: 1,
    time: "10:00",
    timeZone: "America/New_York",
  };
  const item = await checks.createSchedule({
    ...input,
    setVersion: quote.setVersion!,
    timing,
    missed: "fresh",
  });
  await db`update schedules set next_due_at='2025-03-03T15:00:00Z' where id=${item.id}`;
  expect(await runner.scanSchedules()).toBe(1);
  const [history] = await checks.schedules();
  expect(history!.nextDueAt).toBe("2025-03-10T14:00:00.000Z");
  expect(history!.occurrences[0]!.status).toBe("missed");
  await checks.updateSchedule(item.id, { action: "cancel" });
  const scheduled = await checks.createSchedule(await approveSchedule("fresh"));
  await due(scheduled.id, 0);
  expect(await runner.scanSchedules()).toBe(1);
  const { occurrences } = (await checks.schedules())[0]!;
  const job = occurrences[0]!.checkId!;
  await runner.claim(job);
  await checks.cancel(job, false);
  const amount = (await checks.detail(job)).maximumMicros + 1;
  await db`select pedicule.end_check(${job},'failed','OUTPUT_LIMIT',${amount})`;
  expect((await checks.schedules())[0]).toMatchObject({
    status: "active",
    reason: null,
  });
  expect((await checks.progress(job)).spentMicros).toBe(amount);
  await due(scheduled.id, 4);
  await db`update provider_connections set status='unverified' where id=${plan.connectionId}`;
  try {
    expect(await runner.scanSchedules()).toBe(1);
    expect(
      (await checks.schedules())[0]!.occurrences.find(
        (o) => o.status === "blocked",
      ),
    ).toMatchObject({ reason: "CONNECTION_UNAVAILABLE", checkId: null });
  } finally {
    await db`update provider_connections set status='verified' where id=${plan.connectionId}`;
  }
  await checks.updateSchedule(scheduled.id, { action: "cancel" });
});

async function analyzeRetained(count: number) {
  const pending = await runner.dueAnalyses();
  expect(pending).toHaveLength(count);
  for (const job of pending) {
    const results = await Promise.all([
      runner.analyze(job),
      runner.analyze(job),
    ]);
    expect(results.sort()).toEqual([false, true]);
  }
  expect(await runner.dueAnalyses()).toEqual([]);
}

test("retained answers preserve reviewed versions when an OpenAI connection becomes unavailable", async () => {
  const { w, p, checks, reader, secondary, spending, plan } = fixture;
  const catalog = libraryService(api, owner, w, p);
  const rival = {
    name: "GitHub Pages",
    aliases: [],
    exclusions: [],
    domains: ["pages.github.com"],
    confirmed: true,
    evidence: "Developer documentation",
  };
  const rivalId = (await catalog.saveRival(null, rival)).id;
  await catalog.saveProduct((await catalog.products())[0]!.id, {
    aliases: ["Website"],
    exclusions: [],
    evidence: "Review this term",
  });
  const set = await catalog.freeze();
  const { input } = await request({ ...plan, setId: set.id, repeats: 2 });
  const { id } = await checks.start(input);
  const group = await checks.comparison(id);
  const url =
    "https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages?utm_source=openai";
  const query = "GitHub Pages official documentation what is GitHub Pages";
  const text =
    "GitHub Pages is GitHub’s static site hosting service that publishes a website directly from a GitHub repository (using HTML, CSS, and JavaScript, optionally via a build process). ([docs.github.com](" +
    url +
    "))";
  const saved = [
    {
      text,
      inputTokens: 8488,
      outputTokens: 94,
      searchCalls: 1,
      searches: [{ type: "search", queries: [query], urls: [url] }],
      bodyLinks: [url],
      citations: [
        {
          url,
          title: "What is GitHub Pages?",
          start: text.indexOf("[docs.github.com]"),
          end: text.length - 1,
        },
      ],
    },
    {
      text: "GitHub Pages is a service that lets you publish your website directly from a GitHub repository for free.",
      inputTokens: 35,
      outputTokens: 25,
      searchCalls: 0,
      searches: [],
      bodyLinks: [],
      citations: [],
    },
  ];
  const ids: string[] = [];
  for (const [index, answer] of saved.entries()) {
    const check = group[index]!;
    const answerId = crypto.randomUUID();
    const data = {
      ...answer,
      observedModel: check.model,
      observedAt: check.createdAt,
      region: null,
      cachedTokens: null,
      entities: [rival.name],
    };
    await db`insert into answers(workspace_id,project_id,check_id,id,data)
      values (${w},${p},${check.id},${answerId},${JSON.stringify(data)}::text::jsonb)`;
    expect(answerSchema.parse(await checks.answer(answerId))).toEqual({
      id: answerId,
      ...data,
    });
    await db`update checks set outcome='answered' where id=${check.id}`;
    await db`select pedicule.end_check(${check.id},'completed',null,0)`;
    ids.push(answerId);
  }
  const first = ids[0]!;
  const second = ids[1]!;
  const before = await spending.get();
  const service = checks.analysis;
  expect(await service.history(first)).toMatchObject({
    pending: true,
    versions: [],
    canAssess: true,
  });
  await expect(secondary.analysis.history(first)).rejects.toMatchObject({
    status: 404,
  });
  await expect(checkRunner(api).dueAnalyses()).rejects.toMatchObject({
    cause: { code: "42501" },
  });
  await analyzeRetained(2);
  const original = (await service.history(first)).versions[0]!;
  expect(original).toMatchObject({
    revision: 1,
    rule: MENTION_RULE,
    queryState: "captured",
    queries: [query],
    assessment: "none",
  });
  expect(
    original.sources.map((source) => [source.role, source.firstCitation]),
  ).toEqual([
    ["returned", false],
    ["cited", true],
    ["linked", false],
  ]);
  expect(original.mentions.map((hit) => hit.quote)).toEqual([
    "GitHub Pages",
    "website",
  ]);
  expect((await service.history(second)).versions[0]!.queryState).toBe(
    "no_search",
  );
  expect(await reader.analysis.history(first)).toMatchObject({
    canAssess: false,
    versions: [original],
  });
  const hit = original.mentions[1]!;
  expect(hit.review).toBe("common_word");
  const review = {
    name: hit.name,
    start: hit.start,
    end: hit.end,
    accept: false,
  };
  const edit = {
    requestKey: crypto.randomUUID(),
    scope: "answer" as const,
    review,
  };
  await expect(reader.analysis.reanalyze(first, edit)).rejects.toMatchObject({
    status: 403,
  });
  await expect(
    service.reanalyze(first, { ...edit, review: { ...review, start: 0 } }),
  ).rejects.toMatchObject({ code: "REVIEW_CHANGED" });
  const duplicate = await Promise.all([
    service.reanalyze(first, edit),
    service.reanalyze(first, edit),
  ]);
  expect(duplicate).toEqual([{ queued: 1 }, { queued: 1 }]);
  await expect(service.reanalyze(second, edit)).rejects.toMatchObject({
    code: "REQUEST_CONFLICT",
  });
  await expect(
    service.reanalyze(first, { ...edit, requestKey: crypto.randomUUID() }),
  ).rejects.toMatchObject({ code: "ANALYSIS_PENDING" });
  await analyzeRetained(1);
  const reviewed = (await service.history(first)).versions[0]!;
  expect(reviewed.mentions.map((m) => m.quote)).toEqual(["GitHub Pages"]);
  await catalog.saveRival(rivalId, { ...rival, aliases: ["GitHub"] });
  const refresh = {
    requestKey: crypto.randomUUID(),
    scope: "comparison" as const,
  };
  expect(await service.reanalyze(first, refresh)).toEqual({ queued: 2 });
  await analyzeRetained(2);
  expect(await service.reanalyze(first, refresh)).toEqual({ queued: 2 });
  const updated = (await service.history(first)).versions[0]!;
  expect(updated.mentions.map((m) => m.quote)).toEqual([
    "GitHub Pages",
    "GitHub",
    "GitHub",
  ]);
  expect(updated.sources).toEqual(original.sources);
  expect(
    (await service.history(second)).versions.map((v) => v.revision),
  ).toEqual([2, 1]);
  await db`update provider_connections set status='unverified' where id=${plan.connectionId}`;
  const assess: AssessmentInput = {
    requestKey: crypto.randomUUID(),
    revision: 3,
  };
  await expect(reader.analysis.assess(first, assess)).rejects.toMatchObject({
    status: 403,
  });
  await expect(
    service.assess(first, { ...assess, revision: 1 }),
  ).rejects.toMatchObject({ code: "REVIEW_CHANGED" });
  const denied = await service.assess(first, assess);
  expect(await service.assess(first, assess)).toEqual(denied);
  expect(denied.versions[0]).toMatchObject({
    revision: 3,
    assessment: "denied",
    error: "CONNECTION_UNAVAILABLE",
    costMicros: null,
    mentions: updated.mentions,
    judgments: [
      { name: rival.name, tone: "unknown", recommended: null, excerpt: null },
    ],
  });
  await db`update provider_connections set status='verified' where id=${plan.connectionId}`;
  expect(denied.versions.slice(1)).toEqual([reviewed, original]);
  expect((await spending.get()).holds).toEqual(before.holds);
  expect((await checks.answer(first)).text).toBe(text);
});

test("topic variations use one project key request and only selected unique questions become drafts", async () => {
  const { w, p, checks, reader } = fixture;
  const library = libraryService(api, owner, w, p);
  const catalog = await library.get();
  const variation = {
    productId: catalog.products[0]!.id,
    topicId: catalog.topics[0]!.id,
    buyerId: catalog.buyers[0]!.id,
    count: 3,
  };
  const plan = quoteInput.parse({
    purpose: "onboarding",
    connectionId: fixture.plan.connectionId,
    variation,
    targetIds: ["nano"],
    markets: ["India"],
    language: "en",
    repeats: 1,
    inputTokens: 8192,
    outputTokens: 3072,
    retries: 0,
    judgment: false,
    rendering: false,
    funding: "customer",
  });
  await expect(
    request({
      ...plan,
      variation: { ...variation, topicId: crypto.randomUUID() },
    }),
  ).rejects.toMatchObject({ status: 404 });
  const { input, quote } = await request(plan);
  expect(quote).toMatchObject({
    planned: 1,
    eligible: 1,
    cost: { total: 5479 },
    setVersion: null,
  });
  const { id } = await checks.start(input);
  const claim = (await runner.claim(id))!;
  expect(claim.input).toMatchObject({
    variation,
    search: false,
    purpose: "onboarding",
  });
  expect(JSON.parse(claim.input.question)).toEqual({
    company: catalog.company,
    buyer: catalog.buyers[0]!.name,
    product: catalog.products[0]!.name,
    topic: catalog.topics[0]!.name,
  });
  const text = JSON.stringify({
    items: [
      { question, specificity: "general" },
      {
        question: "How do founders track monthly expenses across offices?",
        specificity: "niche",
      },
      {
        question: "Which expense tools support startup teams?",
        specificity: "mid",
      },
    ],
  });
  const proposals = parseSuggestions(
    claim.input.variation,
    claim.input.question,
    text,
  );
  const receipt = crypto.randomUUID();
  expect(
    await runner.record(id, claim.lease, {
      state: "final",
      id: receipt,
      raw: JSON.stringify({ id: receipt, text }),
    }),
  ).toBe(true);
  await db`update checks set due_at=now()-interval '1 second' where id=${id}`;
  const analysis = (await runner.claim(id))!;
  expect(
    await runner.complete(id, analysis.lease, {
      outcome: "answered",
      error: null,
      costMicros: 225,
      capture: null,
      proposals,
      answer: {
        text,
        observedModel: claim.input.model,
        region: null,
        observedAt: new Date().toISOString(),
        inputTokens: 500,
        cachedTokens: 0,
        outputTokens: 100,
        searchCalls: 0,
        searches: [],
        citations: [],
        bodyLinks: [],
        entities: [],
      },
    }),
  ).toBe(true);
  expect((await checks.detail(id)).proposals).toEqual(proposals);
  const choice = { company: false, accepted: [0, 1] };
  await expect(reader.review(id, choice)).rejects.toMatchObject({
    status: 403,
  });
  await expect(
    checks.review(id, { ...choice, company: true }),
  ).rejects.toMatchObject({ code: "INVALID_SELECTION" });
  expect(await checks.review(id, choice)).toEqual({ imported: 1 });
  await expect(checks.review(id, choice)).rejects.toMatchObject({
    code: "ALREADY_REVIEWED",
  });
  const after = await library.get();
  expect(after.products).toEqual(catalog.products);
  expect(after.topics).toEqual(catalog.topics);
  expect(after.buyers).toEqual(catalog.buyers);
  expect(after.prompts).toHaveLength(catalog.prompts.length + 1);
  expect(
    after.prompts.find((q) => q.text === proposals.items[1]!.question),
  ).toMatchObject({
    specificity: "niche",
    status: "draft",
    source: "variant",
    topicId: variation.topicId,
    buyerId: variation.buyerId,
    productId: variation.productId,
  });
});

for (const [supplier, target, model, amount] of [
  ["anthropic", "claude", "claude-haiku-4-5-20251001", 6656],
  ["google", "gemini-api", "gemini-3.1-flash-lite", 1792],
  ["perplexity", "perplexity", "perplexity/sonar", 2304],
  ["openrouter", "router", "openai/gpt-5.4-mini", 5376],
  ["dataforseo", "app", "Web app", 4000],
  ["dataforseo", "gemini-app", "Web app", 4000],
  ["dataforseo", "google-overview", "Google Search", 4000],
] as const) {
  test(
    "verified project keys unlock " + target + " only for the paying project",
    async () => {
      const { w, p, checks, plan, spending } = fixture;
      const other = await agency.createProject(w, "Unconnected");
      const isolated = spendingService(api, owner, w, other.id, vault);
      const all = checkService(api, owner, w, p, vault);
      const collector = supplier === "dataforseo";
      const key =
        (collector ? "login@example.org:" : "") +
        randomBytes(32).toString("base64url");
      const saved = await spending.credentials.add({ supplier, key });
      expect(saved.status).toBe("unverified");
      expect(JSON.stringify(saved)).not.toContain(key);
      const otherProvider = {
        ...plan,
        targetIds: [target],
        markets: collector ? ["United States"] : plan.markets,
      };
      const customer = {
        ...otherProvider,
        funding: "customer" as const,
        connectionId: saved.id,
      };
      await expect(spending.preview(customer)).rejects.toMatchObject({
        code: "CONNECTION_UNAVAILABLE",
      });
      await db`update provider_connections set status='verified', verified_models=jsonb_build_array(${model}::text) where id=${saved.id}`;
      expect(
        (await isolated.targets()).find((t) => t.id === target)?.price,
      ).toBeNull();
      expect((await all.settings()).customerReady).toBeTrue();
      expect((await spending.preview(otherProvider)).eligible).toBe(0);
      expect(
        (await spending.preview({ ...customer, targetIds: ["nano"] })).eligible,
      ).toBe(0);
      if (collector) {
        expect(
          (await spending.preview({ ...customer, markets: ["India"] }))
            .eligible,
        ).toBe(0);
        expect(
          (await spending.preview({ ...customer, targetIds: ["google-mode"] }))
            .eligible,
        ).toBe(0);
      }
      const { quote, input } = await request(customer);
      expect(quote).toMatchObject({
        eligible: 1,
        connectionVersion: 1,
        cost: { total: amount },
      });
      const { id } = await checks.start(input);
      const job = await runner.claim(id);
      expect(job?.input).toMatchObject({
        funding: "customer",
        model,
        maximumMicros: amount,
        route: {
          supplier,
          id: target,
          login: collector ? "unknown" : "api-key",
        },
      });
      expect(runner.key(job!.credential, vault)).toBe(key);
      if (collector) {
        const [lease] =
          await db`select extract(epoch from due_at-clock_timestamp())::int remaining from checks where id=${id}`;
        expect(lease.remaining).toBeGreaterThan(
          target === "google-overview" ? 280 : 130,
        );
        expect(lease.remaining).toBeLessThanOrEqual(
          target === "google-overview" ? 300 : 150,
        );
      }
      await runner.record(id, job!.lease, {
        state: "rejected",
        error: "PROVIDER_UNAVAILABLE",
      });
      expect((await hold(quote.id)).status).toBe("released");
      await spending.credentials.revoke(saved.id, { version: saved.version });
      expect(
        (await spending.targets()).find((t) => t.id === target)?.price,
      ).toBeNull();
    },
    30000,
  );
}

function answerData(text: string) {
  return {
    text,
    inputTokens: 40,
    outputTokens: 22,
    cachedTokens: null,
    region: null,
    searchCalls: 0,
    searches: [],
    bodyLinks: [],
    citations: [],
    observedModel: null,
    observedAt: new Date().toISOString(),
    entities: [],
  };
}

async function retain(w: string, p: string, id: string, text: string) {
  const answerId = crypto.randomUUID();
  const data = answerData(text);
  await db`insert into answers(workspace_id,project_id,check_id,id,data)
    values (${w},${p},${id},${answerId},${JSON.stringify(data)}::text::jsonb)`;
  await db`update checks set outcome='answered' where id=${id}`;
  await db`select pedicule.end_check(${id},'completed',null,0)`;
  await analyzeRetained(1);
  return answerId;
}

test("automatic assessments bind the reviewed batch, project credential and future selection to the owner", async () => {
  const { checks, reader, secondary, spending, plan, w, p } = await setup();
  const auto = checks.analysis.automation;
  await expect(
    checkService(
      api,
      owner,
      w,
      crypto.randomUUID(),
      vault,
    ).analysis.automation.overview(),
  ).rejects.toMatchObject({ status: 404 });
  async function measure(text: string) {
    const quote = await spending.preview(plan);
    const { id } = await checks.start({
      quoteId: quote.id,
      setVersion: quote.setVersion,
      requestKey: crypto.randomUUID(),
    });
    return retain(w, p, id, text);
  }
  const rival = "GitHub Pages";
  const text = "GitHub Pages is a great choice for a static website.";
  const saved = await measure(text);
  await measure("Keep a copy of your records.");
  await expect(reader.analysis.automation.overview()).rejects.toMatchObject({
    status: 403,
  });
  const options = async () =>
    (await auto.overview()).options.find((r) => r.funding === "customer")!;
  expect((await options()).eligible).toBe(0);
  await libraryService(api, owner, w, p).saveRival(null, {
    name: rival,
    aliases: [],
    domains: ["pages.github.com"],
    exclusions: [],
    confirmed: true,
    evidence: "Developer documentation",
  });
  const option = await options();
  expect(option.eligible).toBe(1);
  const batch = {
    mode: "saved",
    funding: "customer",
    quantity: 1,
    selection: option.selection,
    requestKey: crypto.randomUUID(),
  } as const;
  await expect(
    auto.approve({ ...batch, selection: "a".repeat(64) }),
  ).rejects.toMatchObject({ code: "QUOTE_CHANGED" });
  await expect(reader.analysis.automation.approve(batch)).rejects.toMatchObject(
    { status: 403 },
  );
  await expect(
    secondary.analysis.automation.approve(batch),
  ).rejects.toMatchObject({ code: "CONNECTION_UNAVAILABLE" });
  const result = await auto.approve(batch);
  expect(await auto.approve(batch)).toEqual(result);
  expect((await auto.overview()).approvals).toMatchObject([
    { pending: 1, completed: 0, spentMicros: 0 },
  ]);
  expect(await dispatchAssessments(api, vault)).toBe(0);
  await analyzeRetained(1);
  await expect(
    checks.analysis.assess(saved, {
      revision: 2,
      requestKey: crypto.randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "ANALYSIS_PENDING" });
  await Promise.all([
    dispatchAssessments(api, vault),
    dispatchAssessments(api, vault),
  ]);
  const history = await checks.analysis.history(saved);
  expect(history.versions).toMatchObject([
    { revision: 2, assessment: "pending" },
    { revision: 1, assessment: "none" },
  ]);
  expect((await options()).eligible).toBe(0);
  const jobs =
    await db`select id from checks where project_id=${p} and input->>'purpose'='assessment'`;
  expect(jobs).toHaveLength(1);
  const assessmentId = String(jobs[0]!.id);
  const job = (await runner.claim(assessmentId))!;
  expect(job.input).toMatchObject({
    purpose: "assessment",
    funding: "customer",
    search: false,
  });
  expect(job.input.question).toContain(rival);
  const id = crypto.randomUUID();
  expect(
    await runner.record(assessmentId, job.lease, {
      state: "final",
      id,
      raw: JSON.stringify({ id }),
    }),
  ).toBe(true);
  await db`update checks set due_at=now() where id=${assessmentId}`;
  const completion = (await runner.claim(assessmentId))!;
  const judgment = {
    name: rival,
    tone: "positive" as const,
    recommended: true,
    excerpt: text,
    model: job.input.model,
  };
  const { id: originalId, ...answer } = await checks.answer(saved);
  expect(originalId).toBe(saved);
  expect(
    await runner.complete(assessmentId, completion.lease, {
      outcome: "answered",
      capture: null,
      costMicros: 157,
      answer: { ...answer, judgments: [judgment] },
      proposals: null,
      error: null,
    }),
  ).toBe(true);
  expect((await checks.analysis.history(saved)).versions[0]?.judgments).toEqual(
    [judgment],
  );
  expect((await auto.overview()).approvals[0]).toMatchObject({
    completed: 1,
    pending: 0,
    spentMicros: 157,
  });
  expect((await auto.overview()).evidence).toMatchObject([
    { judgment, revision: 2 },
  ]);
  const future = {
    ...batch,
    mode: "future",
    requestKey: crypto.randomUUID(),
    selection: null,
    proof: option.quote.proof,
  } as const;
  await expect(
    auto.approve({ ...future, proof: undefined }),
  ).rejects.toMatchObject({
    code: "QUOTE_CHANGED",
  });
  await auto.approve(future);
  await expect(
    auto.approve({ ...future, requestKey: crypto.randomUUID() }),
  ).rejects.toMatchObject({ code: "ASSESSMENT_ACTIVE" });
  await measure("Please retain receipts.");
  const one = await measure("I recommend Accounts. Accounts is great.");
  const two = await measure("I recommend Accounts.");
  expect((await checks.analysis.history(one)).versions[0]?.assessment).toBe(
    "pending",
  );
  expect((await checks.analysis.history(two)).versions[0]?.assessment).toBe(
    "none",
  );
  expect((await auto.overview()).approvals[0]).toMatchObject({
    pending: 1,
    mode: "future",
  });
  await expect(
    secondary.analysis.automation.stop(future.requestKey),
  ).rejects.toMatchObject({ status: 404 });
  await auto.stop(future.requestKey);
  expect(await dispatchAssessments(api, vault)).toBe(0);
  expect((await auto.overview()).approvals[0]).toMatchObject({
    stopped: true,
    skipped: 1,
    pending: 0,
  });
  for (const answerId of [one, two])
    expect(
      (await checks.analysis.history(answerId)).versions[0]?.assessment,
    ).toBe("none");
  expect((await options()).eligible).toBe(2);

  await verifyMonitoring(w, p);
  const quote = await spending.preview(plan);
  const schedule = await checks.createSchedule({
    quoteId: quote.id,
    requestKey: crypto.randomUUID(),
    setVersion: quote.setVersion!,
    timing: { time: "10:30", timeZone: "UTC", weekday: null, cadence: "daily" },
    missed: "fresh",
  });
  const approval = await auto.approve({
    ...future,
    requestKey: crypto.randomUUID(),
  });
  await due(schedule.id, 0);
  expect(await runner.scanSchedules()).toBe(1);
  const occurrence = (await checks.schedules())[0]!.occurrences[0]!;
  const scheduled = await retain(
    w,
    p,
    occurrence.checkId!,
    "I recommend Accounts.",
  );
  expect(await dispatchAssessments(api, vault)).toBe(1);
  expect(
    (await checks.analysis.history(scheduled)).versions[0]?.assessment,
  ).toBe("pending");
  expect(await dispatchAssessments(api, vault)).toBe(0);
  expect((await options()).eligible).toBe(2);
  await auto.approve({
    ...batch,
    requestKey: crypto.randomUUID(),
    selection: (await options()).selection,
    quantity: 2,
  });
  await analyzeRetained(2);
  const queued = await db<{ id: string }[]>`
    select id from checks where project_id=${p} and input->>'purpose'='assessment' and status='queued'`;
  expect(queued).toHaveLength(1);
  await spending.credentials.revoke(plan.connectionId, { version: 1 });
  expect((await auto.overview()).approvals[0]).toMatchObject({
    stopped: true,
    skipped: 2,
    pending: 0,
    spentMicros: 0,
    errors: ["CONNECTION_UNAVAILABLE"],
  });
  expect(await dispatchAssessments(api, vault)).toBe(0);
  expect(await runner.claim(queued[0]!.id)).toBeNull();
  expect(
    (await auto.overview()).approvals.find((row) => row.id === approval.id),
  ).toMatchObject({
    stopped: true,
    skipped: 1,
    unknown: 0,
    pending: 0,
    spentMicros: 0,
    errors: ["ACCESS_REVOKED"],
  });
}, 30000);

test("assessment dispatch refuses missing model pins and changed prices without charging a replacement key", async () => {
  const { checks, spending, plan, w, p } = await setup();
  const auto = checks.analysis.automation;
  const quote = await spending.preview(plan);
  const measurement = await checks.start({
    quoteId: quote.id,
    setVersion: quote.setVersion,
    requestKey: crypto.randomUUID(),
  });
  await retain(w, p, measurement.id, "I recommend Accounts.");
  async function approve() {
    const option = (await auto.overview()).options[0]!;
    return auto.approve({
      mode: "saved",
      funding: "customer",
      requestKey: crypto.randomUUID(),
      quantity: 1,
      selection: option.selection,
      proof: option.quote.proof,
    });
  }
  for (const stale of ["legacy", "price"]) {
    const approval = await approve();
    if (stale === "legacy") {
      await db`update assessment_approvals set model_pin=null where project_id=${p} and id=${approval.id}`;
      await projectCredential(api, owner, w, p, "openai", vault);
    } else {
      await db`update assessment_approvals set unit_micros=unit_micros-1 where project_id=${p} and id=${approval.id}`;
    }
    expect(await dispatchAssessments(api, vault)).toBe(1);
    expect((await auto.overview()).approvals[0]).toMatchObject({
      id: approval.id,
      stopped: true,
      skipped: 1,
      pending: 0,
      spentMicros: 0,
      errors: ["QUOTE_CHANGED"],
    });
    expect(
      await db`select id from checks where project_id=${p} and input->>'purpose'='assessment'`,
    ).toHaveLength(0);
  }
  const selected = (await spending.get()).automation!.assessment!;
  await approve();
  const replacement = await projectCredential(
    api,
    owner,
    w,
    p,
    "openai",
    vault,
  );
  expect((await spending.get()).automation?.assessment?.connectionId).toBe(
    replacement.id,
  );
  expect(await dispatchAssessments(api, vault)).toBe(1);
  const [scheduled] = await db<
    { id: string }[]
  >`select id from checks where project_id=${p} and input->>'purpose'='assessment'`;
  const job = (await runner.claim(scheduled!.id))!;
  expect(job.credential?.id).toBe(selected.connectionId);
  await runner.record(scheduled!.id, job.lease, {
    state: "rejected",
    error: "OPENAI_401",
  });
}, 30000);

test("manual assessment requires the current quote proof before creating a paid check", async () => {
  const { w, p, plan, checks, spending } = await setup();
  const quote = await spending.preview(plan);
  const { id } = await checks.start({
    quoteId: quote.id,
    setVersion: quote.setVersion,
    requestKey: crypto.randomUUID(),
  });
  const answer = await retain(w, p, id, "I recommend Accounts.");
  const request = { requestKey: crypto.randomUUID(), revision: 1 };
  const stale = (await checks.analysis.history(answer)).quote!;
  const replacement = await projectCredential(
    api,
    owner,
    w,
    p,
    "openai",
    vault,
  );
  const current = (await checks.analysis.history(answer)).quote!;
  expect(current.proof).not.toBe(stale.proof);
  const holds = (await spending.get()).holds;
  for (const proof of [undefined, "", stale.proof]) {
    await expect(
      checks.analysis.assess(answer, { ...request, proof }),
    ).rejects.toMatchObject({ code: "QUOTE_CHANGED" });
  }
  expect((await spending.get()).holds).toEqual(holds);
  const submitted = await checks.analysis.assess(answer, {
    ...request,
    proof: current.proof,
  });
  expect(submitted.versions[0]?.assessment).toBe("pending");
  expect(await checks.analysis.assess(answer, request)).toEqual(submitted);
  await expect(
    checks.analysis.assess(answer, {
      ...request,
      requestKey: crypto.randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "ALREADY_ASSESSED" });
  const rows = await db<
    { id: string }[]
  >`select id from checks where project_id=${p} and input->>'purpose'='assessment'`;
  expect(rows).toHaveLength(1);
  const job = (await runner.claim(rows[0]!.id))!;
  expect(job.credential?.id).toBe(replacement.id);
  await runner.record(rows[0]!.id, job.lease, {
    state: "rejected",
    error: "OPENAI_401",
  });
}, 30000);

test("owned product reanalysis updates cached metrics, rival comparisons, insights and report editions while preserving the original", async () => {
  const { w, p, plan, checks, spending } = await setup();
  const reports = reportService(api, owner, w, p);
  const notices = notificationService(api, owner, w, p, {
    email: false,
    slack: false,
  });
  const insights = insightService(api, owner, w, p);
  const library = libraryService(api, owner, w, p);
  const quote = await spending.preview(plan);
  const { id } = await checks.start({
    quoteId: quote.id,
    setVersion: quote.setVersion,
    requestKey: crypto.randomUUID(),
  });
  const answer = await retain(w, p, id, "I recommend **PocketLedger**.");
  const before = await reports.report({});
  const original = (await notices.refresh()).reports[0]!;
  expect(original.mentioned).toBe(0);
  expect(before.metrics.mentionRate.numerator).toBe(0);
  expect((await insights.refresh()).proposals).toHaveLength(1);
  await reports.rebuild(before.filters);
  await library.saveProduct((await library.products())[0]!.id, {
    aliases: ["PocketLedger"],
    exclusions: [],
    evidence: "Product alias",
  });
  await checks.analysis.reanalyze(answer, {
    requestKey: crypto.randomUUID(),
    scope: "comparison",
  });
  await analyzeRetained(1);
  const after = await reports.report({});
  expect(after.snapshotId).not.toBe(before.snapshotId);
  expect(after.metrics.mentionRate).toMatchObject({
    numerator: 1,
    denominator: 1,
  });
  expect(after.metrics.shareOfVoice).toMatchObject({
    numerator: 1,
    denominator: 1,
  });
  expect(
    (await reports.get(before.snapshotId)).metrics.mentionRate.numerator,
  ).toBe(0);
  const competitors = competitorService(api, owner, w, p);
  for (const mode of ["current", "original"] as const) {
    const comparison = await competitors.report(after.snapshotId, mode);
    expect(comparison.answers).toMatchObject([
      {
        customer: true,
        mentions: [
          {
            name: "Accounts",
            product: "Desk",
            quote: "PocketLedger",
            recommended: true,
          },
        ],
      },
    ]);
  }
  expect((await insights.refresh()).proposals).toHaveLength(0);
  const corrected = await notices.refresh();
  expect(corrected.reports).toMatchObject([
    { groupId: original.groupId, revision: 2, mentioned: 1 },
    original,
  ]);
  await checks.analysis.assess(answer, {
    requestKey: crypto.randomUUID(),
    revision: 2,
    proof: (await checks.analysis.history(answer)).quote!.proof,
  });
  const [assessment] =
    await db`select input->>'question' as content from checks where project_id=${p} and input->>'purpose'='assessment'`;
  expect(JSON.parse(assessment!.content)).toMatchObject({
    items: [{ name: "Accounts", matched: "PocketLedger", recommended: true }],
  });
}, 30000);

test("a receipt survives a PostgreSQL lock timeout and a new worker settles the saved response once", async () => {
  const { checks, plan, spending } = await setup();
  const quote = await spending.preview(plan);
  const { id } = await checks.start({
    quoteId: quote.id,
    setVersion: quote.setVersion,
    requestKey: crypto.randomUUID(),
  });
  const writer = openDatabase({ ...workerConfig, DATABASE_POOL_MAX: 1 });
  const submitter = checkRunner(writer);
  const job = (await submitter.claim(id))!;
  const receipt = crypto.randomUUID();
  const text = "Use Accounts to track expenses.";
  const raw = JSON.stringify({ id: receipt, text });
  try {
    await writer.db.execute(sql`set lock_timeout = '25ms'`);
    const { saved } = await db.begin(async (tx) => {
      await tx`select id from checks where id=${id} for update`;
      const released = once(writer.db.$client, "release");
      const saved = submitter.record(id, job.lease, {
        state: "final",
        id: receipt,
        raw,
      });
      const [error] = await released;
      expect(error).toMatchObject({ code: "55P03" });
      return { saved };
    });
    expect(await saved).toBe(true);
  } finally {
    await writer.close();
  }
  expect(await checks.receipt(id)).toBe(raw);
  await db`update checks set due_at=now() where id=${id}`;
  const recovered = (await runner.claim(id))!;
  expect(recovered).toMatchObject({
    receiptId: receipt,
    raw,
    input: { attemptId: job.input.attemptId },
  });
  expect(recovered.lease).not.toBe(job.lease);
  const result = {
    outcome: "answered" as const,
    costMicros: 225,
    capture: null,
    proposals: null,
    error: null,
    answer: answerData(JSON.parse(recovered.raw!).text),
  };
  expect(await runner.complete(id, recovered.lease, result)).toBe(true);
  expect(await runner.complete(id, recovered.lease, result)).toBe(false);
  expect(await runner.claim(id)).toBeNull();
  expect(await checks.detail(id)).toMatchObject({
    status: "completed",
    answer: { text },
  });
  const charges = await db<{ receipt: string; units: number }[]>`
    select receipt, units from usage_events where attempt_id=${job.input.attemptId}`;
  expect(charges).toEqual([{ receipt, units: 1 }]);
  const [analysisId] = await runner.dueAnalyses();
  expect(analysisId).toBeDefined();
  const analysisWriter = openDatabase({
    ...workerConfig,
    DATABASE_POOL_MAX: 1,
  });
  try {
    await analysisWriter.db.execute(sql`set lock_timeout = '25ms'`);
    const { saved } = await db.begin(async (tx) => {
      await tx`select id from analysis_versions where id=${analysisId!} for update`;
      const loaded = once(analysisWriter.db.$client, "release");
      const saved = checkRunner(analysisWriter).analyze(analysisId!);
      await loaded;
      const [error] = await once(analysisWriter.db.$client, "release");
      expect(error).toMatchObject({ code: "55P03" });
      return { saved };
    });
    expect(await saved).toBe(true);
    expect(await runner.analyze(analysisId!)).toBe(false);
    expect(await runner.dueAnalyses()).toEqual([]);
    expect(
      await db<
        typeof charges
      >`select receipt,units from usage_events where attempt_id=${job.input.attemptId}`,
    ).toEqual(charges);
  } finally {
    await analysisWriter.close();
  }
}, 15000);

test("one comparison binds five project keys and isolates revocation, failures and charges", async () => {
  const { checks, reader, secondary, spending, plan, w, p } = await setup();
  const assigned = new Map([["nano", plan.connectionId]]);
  for (const [target, supplier] of [
    ["claude", "anthropic"],
    ["gemini-api", "google"],
    ["perplexity", "perplexity"],
    ["google-overview", "dataforseo"],
  ] as const) {
    const { id } = await projectCredential(api, owner, w, p, supplier, vault);
    assigned.set(target, id);
  }
  const grouped = quoteInput.parse({
    ...plan,
    markets: ["United States"],
    targetIds: [...assigned.keys()],
    targetConnections: Object.fromEntries([...assigned].slice(1)),
  });
  await expect(
    spending.preview({
      ...grouped,
      targetConnections: { claude: fixture.plan.connectionId },
    }),
  ).rejects.toMatchObject({ status: 404 });
  const quote = await spending.preview(grouped);
  expect(quote).toMatchObject({ planned: 5, eligible: 5 });
  expect(quote.cost.total).toBe(
    quote.coverage.reduce((total, c) => total + c.cost.total, 0),
  );
  for (const [target, id] of assigned)
    expect(quote.targetConnections?.[target]).toMatchObject({ id, version: 1 });
  const input = {
    quoteId: quote.id,
    setVersion: quote.setVersion,
    requestKey: crypto.randomUUID(),
  };
  const { id } = await checks.start(input);
  expect(await checks.start(input)).toEqual({ id });
  const rows = await reader.comparison(id);
  expect(rows.map((r) => r.route.id)).toEqual(grouped.targetIds);
  expect(new Set(rows.map((r) => r.comparisonId)).size).toBe(1);
  await expect(secondary.comparison(id)).rejects.toMatchObject({ status: 404 });
  await spending.credentials.revoke(plan.connectionId, { version: 1 });
  expect(await runner.claim(id)).toBeNull();
  expect(await checks.detail(id)).toMatchObject({
    status: "failed",
    error: "ACCESS_REVOKED",
  });
  const shared = crypto.randomUUID();
  for (const row of rows.slice(1)) {
    const job = (await runner.claim(row.id))!;
    expect(job.credential).toMatchObject({
      id: assigned.get(row.route.id),
      version: 1,
    });
    if (row.route.id === "gemini-api") {
      await runner.record(row.id, job.lease, {
        state: "rejected",
        error: "PROVIDER_UNAVAILABLE",
      });
      continue;
    }
    expect(
      await runner.record(row.id, job.lease, {
        state: "final",
        id: shared,
        raw: JSON.stringify({ id: shared }),
      }),
    ).toBe(true);
    await db`update checks set due_at=now()-interval '1 second' where id=${row.id}`;
    const received = (await runner.claim(row.id))!;
    expect(
      await runner.complete(row.id, received.lease, {
        outcome: "answered",
        error: null,
        costMicros: 75,
        capture: null,
        proposals: null,
        answer: answerData("Record expenses when they occur."),
      }),
    ).toBe(true);
  }
  const saved = await checks.comparison(id);
  expect(saved.map((r) => r.status)).toEqual([
    "failed",
    "completed",
    "failed",
    "completed",
    "completed",
  ]);
  expect(saved.filter((r) => r.answer)).toHaveLength(3);
  expect(await checks.progress(id)).toMatchObject({
    planned: 5,
    pending: 0,
    partial: true,
    spentMicros: 225,
  });
  const state = await spending.get();
  expect(state.usage).toMatchObject({ spentMicros: 225, spentUnits: 3 });
  expect(state.holds).toHaveLength(1);
  expect(state.holds[0]).toMatchObject({ status: "settled", units: 5 });
}, 30000);

test("a grouped quote refuses changed keys and scheduled approvals stop on revocation", async () => {
  const { checks, spending, plan, w, p } = await setup();
  await verifyMonitoring(w, p);
  const key = await projectCredential(api, owner, w, p, "anthropic", vault);
  const grouped = quoteInput.parse({
    ...plan,
    targetIds: ["nano", "claude"],
    targetConnections: { claude: key.id },
  });
  const { id: quoteId, setVersion } = await spending.preview(grouped);
  const requestKey = crypto.randomUUID();
  const schedule = await checks.createSchedule({
    quoteId,
    setVersion: setVersion!,
    requestKey,
    missed: "fresh",
    timing: {
      time: "09:30",
      timeZone: "Asia/Kolkata",
      weekday: null,
      cadence: "daily",
    },
  });
  await due(schedule.id, 0);
  await runner.scanSchedules();
  const started = (await checks.schedules())[0]!.occurrences[0]!;
  expect(started).toMatchObject({
    status: "started",
    progress: { planned: 2, pending: 2 },
  });
  const previous = await spending.preview(grouped);
  await spending.credentials.revoke(key.id, { version: key.version });
  await expect(
    checks.start({
      quoteId: previous.id,
      setVersion,
      requestKey: crypto.randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "CONNECTION_UNAVAILABLE" });
  const second = (await checks.comparison(started.checkId!))[1]!;
  expect(await runner.claim(second.id)).toBeNull();
  expect(await checks.detail(second.id)).toMatchObject({
    error: "ACCESS_REVOKED",
  });
  expect((await checks.schedules())[0]).toMatchObject({
    status: "paused",
    reason: "ACCESS_REVOKED",
  });
  const job = (await runner.claim(started.checkId!))!;
  expect(job.credential?.id).toBe(plan.connectionId);
  await runner.record(started.checkId!, job.lease, {
    state: "rejected",
    error: "PROVIDER_UNAVAILABLE",
  });
  await expect(
    checks.updateSchedule(schedule.id, { action: "resume" }),
  ).rejects.toMatchObject({ code: "CONNECTION_UNAVAILABLE" });
  expect((await spending.get()).holds).toHaveLength(1);
}, 30000);

test("a hard payment or access failure stops only the failed key in a grouped schedule", async () => {
  const { checks, spending, plan, w, p } = await setup();
  await verifyMonitoring(w, p);
  const second = await projectCredential(api, owner, w, p, "openai", vault);
  const quote = await spending.preview({
    ...plan,
    targetIds: ["nano", "nano-search", "mini"],
    targetConnections: { mini: second.id },
    repeats: 2,
  });
  const schedule = await checks.createSchedule({
    quoteId: quote.id,
    setVersion: quote.setVersion!,
    requestKey: crypto.randomUUID(),
    missed: "fresh",
    timing: {
      time: "09:30",
      timeZone: "Asia/Kolkata",
      weekday: null,
      cadence: "daily",
    },
  });
  await due(schedule.id, 0);
  await runner.scanSchedules();
  const occurrence = (await checks.schedules())[0]!.occurrences[0]!;
  const rows = await checks.comparison(occurrence.checkId!);
  expect(rows.map((r) => r.route.id)).toEqual([
    "nano",
    "nano",
    "nano-search",
    "nano-search",
    "mini",
    "mini",
  ]);
  const first = (await runner.claim(rows[0]!.id))!;
  expect(first.credential?.id).toBe(plan.connectionId);
  await runner.record(rows[0]!.id, first.lease, {
    state: "rejected",
    error: "OPENAI_402",
  });
  expect((await checks.schedules())[0]).toMatchObject({
    status: "paused",
    reason: "OPENAI_402",
    nextDueAt: null,
  });
  for (const row of rows.slice(1, 4)) {
    expect(await runner.claim(row.id)).toBeNull();
    expect(await checks.detail(row.id)).toMatchObject({
      status: "failed",
      error: "ACCOUNT_PAUSED",
    });
  }
  const peer = (await runner.claim(rows[4]!.id))!;
  expect(peer.credential?.id).toBe(second.id);
  await runner.record(rows[4]!.id, peer.lease, {
    state: "rejected",
    error: "OPENAI_401",
  });
  expect(await runner.claim(rows[5]!.id)).toBeNull();
  expect(await checks.detail(rows[5]!.id)).toMatchObject({
    error: "ACCOUNT_PAUSED",
  });
  expect(
    await db`select a.check_id from check_attempts a join checks c on c.id=a.check_id
    where c.project_id=${p} and a.submitted_at is not null`,
  ).toHaveLength(2);
  expect((await spending.get()).usage.spentUnits).toBe(0);
}, 30000);
