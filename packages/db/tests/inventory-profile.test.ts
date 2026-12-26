import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  defaultAutomationModel,
  modelCost,
  websiteProfile,
  type WebsiteProfile,
} from "@repo/contracts";
import {
  authSchema,
  openDatabase,
  projectModels,
  siteService,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";
import {
  day,
  inventoryService,
  verifiedSite,
  type Site,
} from "../src/inventory";
import { claimInventories } from "../src/inventory-runner";
import { finishProfile, prepareProfile } from "../src/inventory-profile";
import {
  inventories,
  type Inventory,
  type SavedInventory,
} from "../src/inventory-schema";
import { matches } from "../src/provider-targets";
import { required, tenant, type Tx } from "../src/tenant";
import type { WebsiteProfileOutcome } from "../src/website-profile";
import { projectCredential } from "./project-credential";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const raw of [config.DATABASE_URL, DATABASE_URL_UNPOOLED]) {
  if (!["127.0.0.1", "localhost"].includes(new URL(raw).hostname))
    throw new Error("Profile tests require local PostgreSQL");
}
const api = openDatabase(config);
const db = connect(DATABASE_URL_UNPOOLED, 1);
const vault = randomBytes(32).toString("base64");
const owner = {
  id: randomUUID(),
  name: "Publisher",
  email: randomUUID() + "@example.org",
  emailVerified: true,
  createdAt: new Date(),
};
const agency = workspaceService(api, owner);

beforeAll(async () => {
  await api.db.insert(authSchema.user).values(owner);
});
afterAll(async () => {
  await db`delete from "user" where id=${owner.id}`;
  await Promise.all([api.close(), db.close()]);
});

const profile = websiteProfile.parse({
  name: "Studio",
  short: "Language classes for professionals.",
  long: "",
  categories: ["Languages"],
  tags: [],
  language: "en",
  tagline: "",
  audience: "",
  problems: [],
  offerings: [],
  differentiators: [],
  writingStyle: "",
  claims: [],
});
const url = "https://studio.example.org/";
const text = "Professional language classes";
function inventory(): SavedInventory {
  const page = {
    url,
    exact: true,
    title: text,
    h1: text,
    headings: [],
    headingLevels: [],
    description: null,
    canonical: url,
    language: "en",
    brand: profile.name,
    published: null,
    modified: null,
    purpose: "home" as const,
    links: [],
    categories: [],
    navigation: [],
    structuredTypes: [],
    structuredData: [],
    text,
    wordCount: 3,
    fingerprint: randomUUID(),
  };
  return {
    id: randomUUID(),
    at: new Date().toISOString(),
    source: "bfs",
    url,
    home: page,
    pages: [{ ...page, change: "new", version: 1 }],
    truncated: false,
    removed: [],
    design: { colors: [], fonts: [], logo: null, screenshot: false },
    digest: {
      totalPages: 1,
      averageWordCount: 3,
      newestDate: null,
      oldestDate: null,
      topSections: [],
      categories: [],
      mostLinkedPages: [],
      sampleTitles: [text],
      truncated: false,
      charBudget: 6000,
      charLength: 100,
    },
  };
}

async function setup(existing: WebsiteProfile | null) {
  const workspaceId = (await agency.createWorkspace("Learning")).id;
  const projectId = (await agency.createProject(workspaceId, "Studio")).id;
  const scope = { workspaceId, projectId };
  const site = siteService(api, owner, workspaceId, projectId);
  await site.add({ url });
  await site.issue({ hostname: new URL(url).hostname, method: "dns" });
  await db`update verification_challenges set checked_at=now(),verified_at=now() where project_id=${projectId}`;
  const scoped = <T>(action: (tx: Tx) => Promise<T>) =>
    tenant(api, owner).scoped(workspaceId, projectId, "write", action);
  const snapshot = inventory();
  const [initial] = await scoped((tx) =>
    tx
      .insert(inventories)
      .values({
        ...scope,
        url,
        exclusions: [],
        snapshot,
        status: "completed",
        profile: existing,
        profileStatus: "queued",
      })
      .returning(),
  );
  const service = inventoryService(api, owner, scope);
  async function configure() {
    const key = await projectCredential(
      api,
      owner,
      workspaceId,
      projectId,
      "openai",
      vault,
    );
    await projectModels(api, owner, scope).save({
      version: 0,
      roles: {
        onboarding: {
          primary: {
            connectionId: key.id,
            model: defaultAutomationModel.model,
          },
        },
      },
    });
    return key;
  }
  const filter = matches(scope, inventories);
  async function update<T>(
    run: (
      tx: Tx,
      row: Inventory,
      site: Site,
    ) => Promise<{ change: Partial<Inventory>; request?: T }>,
  ) {
    return scoped(async (tx) => {
      const [row] = await tx
        .select()
        .from(inventories)
        .where(filter)
        .for("update");
      const result = await run(
        tx,
        required(row),
        required(await verifiedSite(tx, scope)),
      );
      if (!Object.keys(result.change).length)
        return { row: required(row), request: result.request };
      const [saved] = await tx
        .update(inventories)
        .set(result.change)
        .where(filter)
        .returning();
      return { row: required(saved), request: result.request };
    });
  }
  function prepare() {
    return update((tx, row, site) => prepareProfile(tx, row, site, vault));
  }
  function finish(outcome: WebsiteProfileOutcome) {
    return update(async (tx, row, site) => ({
      change: await finishProfile(tx, row, site, outcome),
    }));
  }
  return {
    id: required(initial).id,
    service,
    configure,
    prepare,
    finish,
    snapshot,
  };
}

function accepted(result: WebsiteProfile | null): WebsiteProfileOutcome {
  const usage = {
    inputTokens: 310,
    outputTokens: 110,
    cachedTokens: 10,
    searchCalls: 0,
  };
  return {
    status: "accepted",
    responseId: "resp_" + randomUUID(),
    valid: !!result,
    profile: result,
    usage: {
      ...usage,
      costMicros: modelCost(
        defaultAutomationModel,
        { ...usage, searches: 0 },
        false,
      ),
    },
  };
}

test("an owner edit during acceptance survives with one project receipt for the pinned route", async () => {
  const { configure, service, prepare, finish, id, snapshot } =
    await setup(null);
  const key = await configure();
  const { row, request } = await prepare();
  expect(request).toBeFunction();
  const job = required(row.profileJob);
  expect(job.pin).toEqual({
    ...defaultAutomationModel,
    connectionId: key.id,
    version: key.version,
  });
  expect(job.snapshotId).toBe(snapshot.id);
  expect(JSON.stringify(job)).not.toContain(key.key);
  const edited = {
    ...profile,
    name: "Owner's school",
    short: "Coaching for adult learners.",
  };
  await service.edit(id, edited);
  const result = accepted(profile);
  const done = await finish(result);
  await finish(result);
  expect(done.row.profile).toEqual(edited);
  expect(done.row.profileLocked).toBe(true);
  expect(done.row.profileJob).toBeNull();
  expect(done.row.nextAt?.getTime()).toBe(Date.parse(snapshot.at) + 7 * day);
  await expect(service.generate(id, undefined)).rejects.toMatchObject({
    code: "PROFILE_LOCKED",
  });
  const rows =
    await db`select model,connection_id from provider_verifications where id=${job.id}`;
  expect(rows).toHaveLength(1);
  expect(rows[0]).toEqual({ model: job.pin.model, connection_id: key.id });
});

test("lost acknowledgements cannot resubmit, and revocation prevents pending receipt collection", async () => {
  const { configure, prepare, id, service } = await setup(null);
  const key = await configure();
  const before = await prepare();
  const uncertain = await prepare();
  expect(uncertain.request).toBeUndefined();
  expect(uncertain.row.profileStatus).toBe("uncertain");
  expect(uncertain.row.profileJob).toEqual(before.row.profileJob);
  await expect(service.generate(id, undefined)).rejects.toMatchObject({
    code: "QUEUE_CHANGED",
  });
  await service.generate(id, "resp_" + randomUUID());
  const resumed = await prepare();
  expect(resumed.request).toBeFunction();
  expect(resumed.row.profileAttempts).toBe(1);
  expect(resumed.row.profileJob?.id).toBe(before.row.profileJob?.id);
  await key.service.credentials.revoke(key.id, { version: key.version });
  const revoked = await prepare();
  expect(revoked.request).toBeUndefined();
  expect(revoked.row.profileStatus).toBe("uncertain");
});

test("unavailable keys and thin answers preserve existing profile and snapshot through manual regeneration", async () => {
  const { configure, service, prepare, finish, id, snapshot } =
    await setup(profile);
  const missing = await prepare();
  expect(missing.request).toBeUndefined();
  expect(missing.row.profileStatus).toBe("unavailable");
  expect(missing.row.profileAttempts).toBe(0);
  await configure();
  await service.generate(id, undefined);
  expect((await prepare()).request).toBeFunction();
  const thin = await finish(accepted(null));
  expect(thin.row.profile).toEqual(profile);
  expect(thin.row.profileError).toBe("INVALID_RESULT");
  await service.generate(id, undefined);
  expect((await prepare()).request).toBeFunction();
  const updated = { ...profile, short: "Professional language classes." };
  const done = await finish(accepted(updated));
  expect(done.row.profile).toEqual(updated);
  expect(done.row.snapshot).toEqual(snapshot);
});

test("uncharged rate limits preserve the job and price pin until all five attempts are exhausted", async () => {
  const { configure, prepare, finish, snapshot } = await setup(profile);
  await configure();
  const start = await prepare();
  const first = required(start.row.profileJob);
  const { workspaceId, projectId } = start.row;
  for (const minutes of [2, 4, 8, 16]) {
    const { row } = await finish({ status: "retry" });
    expect(row.profileError).toBe("PROVIDER_RETRY");
    expect(
      Math.round((required(row.nextAt).getTime() - Date.now()) / 60000),
    ).toBe(minutes);
    expect(await claimInventories(api, { workspaceId, projectId })).toEqual([]);
    await db`update site_inventories set next_at=now(),delivery=null where project_id=${projectId}`;
    expect(
      await claimInventories(api, { workspaceId, projectId }),
    ).toHaveLength(1);
    const resumed = await prepare();
    expect(resumed.request).toBeFunction();
    expect(resumed.row.profileJob).toMatchObject({
      id: first.id,
      pin: first.pin,
      priceId: first.priceId,
    });
  }
  const { row } = await finish({ status: "retry" });
  expect(row.profileAttempts).toBe(5);
  expect(row.profileError).toBe("RETRIES_EXHAUSTED");
  expect(row.nextAt?.getTime()).toBe(Date.parse(snapshot.at) + 7 * day);
  expect(row.profile).toEqual(profile);
  expect(
    await db`select id from provider_verifications where id=${first.id}`,
  ).toHaveLength(0);
});
