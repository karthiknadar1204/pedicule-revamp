import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import type { QuoteInput } from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  authSchema,
  libraryService,
  openDatabase,
  siteService,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";
import { spendingService } from "../src/spending";
import { setScope } from "../src/tenant";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED]) {
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Provider fixtures require local PostgreSQL");
}
const db = connect(DATABASE_URL_UNPOOLED, 1);
const api = openDatabase(config);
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
const request = () => ({ requestKey: crypto.randomUUID(), eligible: 1 });

async function project(w: string, name: string, text: string) {
  const { id: p } = await agency.createProject(w, name);
  const site = siteService(api, owner, w, p);
  const targetUrl = "https://" + p + ".invalid/";
  await site.add({ url: targetUrl });
  await site.save({
    company: name,
    market: "India",
    language: "en",
    timeZone: "UTC",
    description: "",
    exclusions: [],
    products: ["Desk"],
    subdomains: [],
    reviewed: true,
  });
  const library = libraryService(api, owner, w, p);
  const productId = (await library.products())[0]!.id;
  const buyer = await library.saveLabel("buyers", null, {
    name: "Founders",
    evidence: "",
  });
  const topic = await library.saveLabel("topics", null, {
    name: "Accounting",
    evidence: "",
  });
  const { id, revision } = await library.create({
    text,
    productId,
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
    inputTokens: 1024,
    outputTokens: 256,
    retries: 1,
    judgment: false,
    rendering: false,
    funding: "trial",
  };
  return { p, plan, service: spendingService(api, owner, w, p, vault) };
}

let w: string;
let primary: Awaited<ReturnType<typeof project>>;
let secondary: typeof primary;
beforeAll(async () => {
  await api.db.insert(authSchema.user).values([owner, viewer]);
  w = (await agency.createWorkspace("Providers")).id;
  primary = await project(w, "Reports", "How do I track expenses?");
  secondary = await project(w, "Accounts", "How do I track expenses?");
  const invitation = await agency.invite(w, {
    email: viewer.email,
    role: "viewer",
    projectIds: [primary.p],
  });
  await workspaceService(api, viewer).accept(invitation.token);
}, 30000);
afterAll(async () => {
  await db`delete from "user" where id in (${owner.id},${viewer.id})`;
  await Promise.all([db.close(), api.close()]);
});

async function outbox(holdId: string) {
  return db`select o.*,w.quantity,w.market,w.target_id from provider_outbox o
    join provider_work w on w.id=o.work_id where w.hold_id=${holdId}`;
}

test("preview prices only questions that fit the full provider request", async () => {
  const { plan, service } = await project(
    w,
    "Long questions",
    "How do I track " + "expenses ".repeat(98) + "?",
  );
  const request = { ...plan, targetIds: ["nano", "nano-search"], retries: 0 };
  const tooLarge = await service.preview(request);
  expect(tooLarge.eligible).toBe(0);
  expect(tooLarge.cost.total).toBe(0);
  expect(tooLarge.coverage.map((pair) => pair.reason)).toEqual([
    "Question exceeds the conservative input limit",
    "Question exceeds the conservative input limit",
  ]);
  expect(
    (await service.preview({ ...request, inputTokens: 4096 })).eligible,
  ).toBe(2);
}, 30000);

test("previews bind current coverage, ownership, exact counts and expiry", async () => {
  const { service, plan, p } = primary;
  const reader = spendingService(api, viewer, w, p, vault);
  await expect(reader.preview(plan)).rejects.toMatchObject({ status: 403 });
  await expect(service.preview(secondary.plan)).rejects.toMatchObject({
    status: 404,
  });
  await expect(
    service.preview({ ...plan, targetIds: ["unknown"] }),
  ).rejects.toMatchObject({ status: 404 });
  const quote = await service.preview({
    ...plan,
    markets: ["Canada", "India"],
  });
  await expect(secondary.service.quote(quote.id)).rejects.toMatchObject({
    status: 404,
  });
  await expect(service.reserve(quote.id, request())).rejects.toMatchObject({
    code: "QUOTE_CHANGED",
  });
  await service.market("nano", { market: "Canada", enabled: false });
  await expect(
    service.reserve(quote.id, { ...request(), eligible: 2 }),
  ).rejects.toMatchObject({ code: "QUOTE_CHANGED" });
  const expired = await service.preview(plan);
  await db`update spend_quotes set expires_at=now()-interval '1 second' where id=${expired.id}`;
  await expect(service.reserve(expired.id, request())).rejects.toMatchObject({
    code: "QUOTE_EXPIRED",
  });
});

test("projects compete for the last workspace trial unit with one idempotent reservation", async () => {
  await db`update funding_entitlements set limit_units=1 where workspace_id=${w} and funding='trial'`;
  const attempts = await Promise.all(
    [primary, secondary].map(async ({ service, plan }) => ({
      service,
      quote: await service.preview(plan),
      input: request(),
    })),
  );
  const results = await Promise.allSettled(
    attempts.map(({ service, quote, input }) =>
      service.reserve(quote.id, input),
    ),
  );
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const winner = results.findIndex((r) => r.status === "fulfilled");
  const { service, quote, input } = attempts[winner]!;
  expect(results[1 - winner]).toMatchObject({
    reason: { code: "BUDGET_EXCEEDED" },
  });
  const hold = await service.reserve(quote.id, input);
  expect(results[winner]).toMatchObject({ value: hold });
  await expect(
    service.reserve(quote.id, { ...input, eligible: 2 }),
  ).rejects.toMatchObject({ code: "REQUEST_CONFLICT" });
  const other = attempts[1 - winner]!;
  const trial = async () =>
    (await other.service.budgets()).find((b) => b.funding === "trial")!;
  expect((await trial()).availableUnits).toBe(0);
  expect((await trial()).availableMicros).toBe(1_000_000 - quote.cost.total);
  const jobs = await outbox(hold.id);
  expect(jobs).toHaveLength(1);
  expect(jobs[0]).toMatchObject({
    quantity: 1,
    market: "India",
    target_id: "nano",
  });
  expect(Object.keys(jobs[0]!).sort()).toEqual([
    "created_at",
    "market",
    "project_id",
    "quantity",
    "target_id",
    "work_id",
    "workspace_id",
  ]);
  await expect(
    service.budget({ funding: "trial", limitMicros: 0, limitUnits: 1 }),
  ).rejects.toMatchObject({ code: "CAP_BELOW_USAGE" });
  await service.release(hold.id);
  expect(await outbox(hold.id)).toHaveLength(0);
  expect((await trial()).availableUnits).toBe(1);
  const replacement = await other.service.reserve(other.quote.id, other.input);
  await db`update spend_holds set expires_at=now()-interval '1 second' where id=${replacement.id}`;
  expect(await trial()).toMatchObject({
    heldUnits: 0,
    heldMicros: 0,
    availableUnits: 1,
  });
  const [job] = await outbox(replacement.id);
  await expect(
    other.service.usage.begin(job!.work_id, 0),
  ).rejects.toMatchObject({ status: 409 });
});

test("revoked funding blocks new attempts while receipts and credits reconcile once", async () => {
  const { service, plan, p } = primary;
  const managed = { ...plan, funding: "managed" as const };
  await expect(service.preview(managed)).rejects.toMatchObject({
    code: "FUNDING_UNAVAILABLE",
  });
  await db`update funding_entitlements set enabled=true,limit_micros=10000,limit_units=1 where workspace_id=${w} and funding='managed'`;
  await service.budget({
    funding: "managed",
    limitMicros: 10000,
    limitUnits: 1,
  });
  const quote = await service.preview(managed);
  const hold = await service.reserve(quote.id, request());
  const [work] = await outbox(hold.id);
  const workId = work!.work_id;
  const { usage } = service;
  const reader = spendingService(api, viewer, w, p, vault);
  await expect(reader.usage.begin(workId, 0)).rejects.toMatchObject({
    status: 403,
  });
  await expect(secondary.service.usage.begin(workId, 0)).rejects.toMatchObject({
    status: 404,
  });
  await db`update funding_entitlements set limit_micros=1 where workspace_id=${w} and funding='managed'`;
  await expect(usage.begin(workId, 0)).rejects.toMatchObject({
    code: "BUDGET_EXCEEDED",
  });
  await db`update funding_entitlements set limit_micros=10000 where workspace_id=${w} and funding='managed'`;
  const first = await usage.begin(workId, 0);
  await expect(usage.begin(workId, 0)).rejects.toMatchObject({
    code: "UNRESOLVED_ATTEMPT",
  });
  await expect(service.release(hold.id)).rejects.toMatchObject({
    code: "HOLD_IN_USE",
  });
  await expect(usage.finish(hold.id)).rejects.toMatchObject({ status: 409 });
  await db`update funding_entitlements set enabled=false where workspace_id=${w} and funding='managed'`;
  const charge = {
    supplier: "openai" as const,
    account: w,
    receipt: crypto.randomUUID(),
    amountMicros: 100,
  };
  const event = await usage.charge(first.id, charge);
  expect(event).toMatchObject({ amountMicros: 100, units: 1 });
  expect((await usage.charge(first.id, charge)).id).toBe(event.id);
  await expect(usage.begin(workId, 0)).rejects.toMatchObject({
    code: "FUNDING_UNAVAILABLE",
  });
  await db`update funding_entitlements set enabled=true where workspace_id=${w} and funding='managed'`;
  const retry = await usage.begin(workId, 0);
  expect(retry.attempt).toBe(first.attempt + 1);
  await expect(usage.charge(retry.id, charge)).rejects.toMatchObject({
    status: 409,
  });
  expect(
    await usage.charge(retry.id, { ...charge, receipt: crypto.randomUUID() }),
  ).toMatchObject({ units: 0 });
  await expect(usage.begin(workId, 0)).rejects.toMatchObject({ status: 409 });
  await usage.finish(hold.id);
  expect(
    (await service.get()).holds.find((h) => h.id === hold.id)?.status,
  ).toBe("settled");
  expect(await outbox(hold.id)).toHaveLength(0);
  const credit = crypto.randomUUID();
  await usage.adjust(event.id, credit, -30);
  await usage.adjust(event.id, credit, -30);
  await usage.adjust(event.id, crypto.randomUUID(), 5);
  expect(
    (await service.budgets()).find((b) => b.funding === "managed"),
  ).toMatchObject({
    spentMicros: 175,
    spentUnits: 1,
    heldMicros: 0,
    heldUnits: 0,
    availableMicros: 9825,
    availableUnits: 0,
  });
});

test("connection versions are encrypted, project-scoped and unavailable without verification", async () => {
  const { service, plan, p } = primary;
  const key = crypto.randomUUID();
  const { credentials } = service;
  const row = await credentials.add({ supplier: "openai", key });
  const sealed = async () =>
    (await db`select sealed from provider_connections where id=${row.id}`)[0]!
      .sealed;
  const original = await sealed();
  expect(original).toBeString();
  expect(original).not.toContain(key);
  expect(JSON.stringify(await service.get())).not.toContain(key);
  expect(await secondary.service.credentials.list()).toEqual([]);
  await api.db.transaction(async (tx) => {
    await setScope(tx, viewer.id, w, p, "");
    expect(
      (await tx.execute(sql`select sealed from provider_connections`)).rows,
    ).toHaveLength(0);
  });
  const customer = {
    ...plan,
    funding: "customer" as const,
    connectionId: row.id,
  };
  await expect(service.preview(customer)).rejects.toMatchObject({
    code: "CONNECTION_UNAVAILABLE",
  });
  const rotated = await credentials.rotate(row.id, {
    version: row.version,
    key: crypto.randomUUID(),
  });
  expect(await sealed()).not.toBe(original);
  await expect(
    credentials.revoke(row.id, { version: row.version }),
  ).rejects.toMatchObject({ code: "STALE_CONNECTION" });
  await credentials.revoke(row.id, { version: rotated.version });
  expect(await sealed()).toBeNull();
  await expect(service.preview(customer)).rejects.toMatchObject({
    code: "CONNECTION_UNAVAILABLE",
  });
});
