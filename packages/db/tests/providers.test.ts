import { projectCredential } from "./project-credential";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  monitoringEndpoint,
  verificationBody,
  type QuoteInput,
} from "@repo/contracts";
import { verificationTargets } from "../src/verify-provider";
import { providerVerifications } from "../src/verification-schema";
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
import { authorize, required, setScope, tenant } from "../src/tenant";
import { modelPins, pinnedKey } from "../src/automation";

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
  const credential = await projectCredential(api, owner, w, p, "openai", vault);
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
    funding: "customer",
    connectionId: credential.id,
  };
  return { p, plan, service: credential.service, key: credential.key };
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

test("project keys remain independent across concurrent idempotent reservations", async () => {
  async function writingKey(actor: typeof owner, projectId: string) {
    const scope = { workspaceId: w, projectId };
    return tenant(api, actor).scoped(w, projectId, "read", async (tx, role) => {
      authorize(role, "spend");
      const routes = await modelPins(tx, scope, ["writing"]);
      return pinnedKey(tx, scope, required(routes.writing?.[0]), vault);
    });
  }
  expect(await writingKey(owner, primary.p)).toBe(primary.key);
  expect(await writingKey(owner, secondary.p)).toBe(secondary.key);
  await expect(writingKey(viewer, primary.p)).rejects.toMatchObject({
    status: 403,
  });
  const attempts = await Promise.all(
    [primary, secondary].map(async ({ service, plan }) => ({
      service,
      quote: await service.preview(plan),
      input: request(),
    })),
  );
  const results = await Promise.all(
    attempts.map(({ service, quote, input }) =>
      service.reserve(quote.id, input),
    ),
  );
  expect(results).toHaveLength(2);
  const [{ service, quote, input }, other] = [
    attempts[0]!,
    attempts[1]!,
  ] as const;
  const hold = await service.reserve(quote.id, input);
  expect(hold).toEqual(results[0]!);
  await expect(
    service.reserve(quote.id, { ...input, eligible: 2 }),
  ).rejects.toMatchObject({ code: "REQUEST_CONFLICT" });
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
  await service.release(hold.id);
  expect(await outbox(hold.id)).toHaveLength(0);
  const replacement = await other.service.reserve(other.quote.id, other.input);
  await db`update spend_holds set expires_at=now()-interval '1 second' where id=${replacement.id}`;
  const [job] = await outbox(replacement.id);
  await expect(
    other.service.usage.begin(job!.work_id, 0),
  ).rejects.toMatchObject({ status: 409 });
});

test("provider usage and adjustments reconcile once across retries", async () => {
  const { service, plan, p } = primary;
  const quote = await service.preview(plan);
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
  const first = await usage.begin(workId, 0);
  await expect(usage.begin(workId, 0)).rejects.toMatchObject({
    code: "UNRESOLVED_ATTEMPT",
  });
  await expect(service.release(hold.id)).rejects.toMatchObject({
    code: "HOLD_IN_USE",
  });
  await expect(usage.finish(hold.id)).rejects.toMatchObject({ status: 409 });
  const charge = {
    supplier: "openai" as const,
    account: w,
    receipt: crypto.randomUUID(),
    amountMicros: 100,
  };
  const event = await usage.charge(first.id, charge);
  expect(event).toMatchObject({ amountMicros: 100, units: 1 });
  expect((await usage.charge(first.id, charge)).id).toBe(event.id);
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
  expect((await service.get()).usage).toMatchObject({
    spentMicros: 175,
    spentUnits: 1,
  });
  expect((await secondary.service.get()).usage).toMatchObject({
    spentMicros: 0,
    spentUnits: 0,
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
  expect((await secondary.service.credentials.list()).map((c) => c.id)).toEqual(
    [secondary.plan.connectionId],
  );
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
  await expect(
    credentials.rotate(row.id, {
      version: row.version,
      key: crypto.randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  expect(await sealed()).toBe(original);
  expect(await credentials.list()).toContainEqual(row);
  await expect(
    credentials.revoke(row.id, { version: row.version + 1 }),
  ).rejects.toMatchObject({ code: "STALE_CONNECTION" });
  await credentials.revoke(row.id, { version: row.version });
  expect(await sealed()).toBeNull();
  await expect(service.preview(customer)).rejects.toMatchObject({
    code: "CONNECTION_UNAVAILABLE",
  });
});

test("catalog targets resolve to supported requests and isolate router search proofs", async () => {
  const { service, p } = primary;
  const catalog = await service.targets();
  const key = crypto.randomUUID();
  await api.db.transaction(async (tx) => {
    await setScope(tx, owner.id, w, p, "");
    for (const target of catalog) {
      if (target.channel === "app") continue;
      const { model, supplier, search } = target;
      expect(monitoringEndpoint(supplier, model, key)).not.toBeNull();
      expect(verificationBody(supplier, model, search)).not.toBeNull();
      const routed = target.channel === "router";
      const candidates = await verificationTargets(
        tx,
        supplier,
        routed ? target.id : undefined,
      );
      expect(candidates).toContainEqual(
        expect.objectContaining({ model, search: routed && search }),
      );
      if (routed) expect(candidates).toHaveLength(1);
    }
    await expect(
      verificationTargets(tx, "openrouter", "merge-gpt"),
    ).rejects.toMatchObject({ code: "CONNECTION_UNAVAILABLE" });
    await expect(
      verificationTargets(tx, "google", "nano"),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
});

test("verification receipts count towards project usage and exclude other projects and viewers", async () => {
  const { service, p, plan } = primary;
  const before = (await service.get()).usage;
  const other = (await secondary.service.get()).usage;
  const receipt = {
    workspaceId: w,
    projectId: p,
    connectionId: plan.connectionId,
    version: 1,
    supplier: "openai",
    model: "gpt-5.4-nano-2026-03-17",
    search: false,
    inputTokens: 8,
    outputTokens: 1,
    cachedTokens: 0,
    searches: 0,
    costMicros: 3,
  } as const;
  await api.db.transaction(async (tx) => {
    await setScope(tx, owner.id, w, p, "");
    await tx.insert(providerVerifications).values(receipt);
    expect(await tx.select().from(providerVerifications)).toContainEqual(
      expect.objectContaining(receipt),
    );
    await setScope(tx, viewer.id, w, p, "");
    expect(await tx.select().from(providerVerifications)).toEqual([]);
  });
  await expect(
    api.db.transaction(async (tx) => {
      await setScope(tx, owner.id, w, p, "");
      await tx
        .insert(providerVerifications)
        .values({ ...receipt, connectionId: secondary.plan.connectionId });
    }),
  ).rejects.toThrow();
  expect((await service.get()).usage).toMatchObject({
    spentMicros: before.spentMicros + 3,
    spentUnits: before.spentUnits + 1,
  });
  expect((await secondary.service.get()).usage).toEqual(other);
});
