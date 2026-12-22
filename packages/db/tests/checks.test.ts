import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  readDatabaseConfig,
  readMigrationConfig,
  readWorkerDatabaseConfig,
} from "@repo/config";
import type { QuoteInput } from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  authSchema,
  checkRunner,
  checkService,
  libraryService,
  openDatabase,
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
  await api.db.insert(authSchema.user).values([owner, viewer]);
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
  const plan: QuoteInput = {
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
    funding: "trial",
  };
  return {
    w,
    p,
    plan,
    revision,
    checks: checkService(api, owner, w, p, vault, true),
    reader: checkService(api, viewer, w, p, vault, true),
    secondary: checkService(api, owner, w, other, vault, true),
    spending: spendingService(api, owner, w, p, vault),
  };
}

let fixture: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  fixture = await setup();
}, 30000);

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
  const unavailable = checkService(api, owner, w, p, vault, false);
  const { input } = await request(plan);
  const retry = await request({ ...plan, retries: 1 });
  expect(await unavailable.settings()).toEqual({
    platformReady: false,
    customerReady: true,
    onboardingReady: false,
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

test("concurrent starts and claims produce one observation, attempt and budget hold", async () => {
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
  await expect(checkRunner(api).claim(id)).rejects.toMatchObject({
    cause: { code: "42501" },
  });
  await expect(
    Promise.resolve(worker.db.execute(sql`select * from checks`)),
  ).rejects.toMatchObject({
    cause: { code: "42501" },
  });
  expect(await runner.due()).toContain(id);
  const claims = await Promise.all([runner.claim(id), runner.claim(id)]);
  expect(claims).toContain(null);
  const job = claims.find((claim) => claim !== null)!;
  expect(job).toMatchObject({
    input: { question, market: "India", purpose: "measurement" },
    raw: null,
    receiptId: null,
    credential: null,
  });
  expect((await checks.detail(id)).status).toBe("submitting");
  expect(await runner.due()).not.toContain(id);
  expect(await runner.key(job.credential, undefined, vault)).toBeNull();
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

for (const rule of ["funding", "market", "budget"]) {
  test(`revoking ${rule} before the first claim releases the reservation`, async () => {
    const { w, checks, spending, plan } = fixture;
    const { input } = await request(plan);
    const { id } = await checks.start(input);
    async function enable(enabled: boolean) {
      if (rule === "market")
        await spending.market("nano", { market: "India", enabled });
      else if (rule === "budget")
        await db`update spend_budgets set limit_units=${enabled ? 100 : 0} where workspace_id=${w} and funding='trial'`;
      else
        await db`update funding_entitlements set enabled=${enabled} where workspace_id=${w} and funding='trial'`;
    }
    await enable(false);
    try {
      expect(await runner.claim(id)).toBeNull();
    } finally {
      await enable(true);
    }
    expect(await checks.detail(id)).toMatchObject({
      status: "failed",
      error: "AUTHORIZATION_CHANGED",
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
  expect(
    (await spending.budgets()).find((b) => b.funding === "trial"),
  ).toMatchObject({
    heldUnits: 1,
    heldMicros: quote.cost.total,
    spentUnits: 0,
    spentMicros: 0,
  });
  expect(
    await db`select id from billable_attempts where hold_id=${reservation.id}`,
  ).toHaveLength(1);
});
