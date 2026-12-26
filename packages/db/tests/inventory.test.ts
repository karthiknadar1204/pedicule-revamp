import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { websiteInventory, websiteProfile } from "@repo/contracts";
import {
  authSchema,
  openDatabase,
  inventoryService,
  claimInventories,
  siteService,
  workspaceService,
} from "../src";
import { connect } from "../src/connection";
import { day } from "../src/inventory";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const raw of [DATABASE_URL_UNPOOLED, config.DATABASE_URL]) {
  if (!["127.0.0.1", "localhost"].includes(new URL(raw).hostname))
    throw new Error("Inventory tests require local PostgreSQL");
}
const api = openDatabase(config),
  db = connect(DATABASE_URL_UNPOOLED, 1);
const identity = () => ({
  id: randomUUID(),
  name: "Publisher",
  email: randomUUID() + "@example.org",
  emailVerified: true,
  createdAt: new Date(),
});
const owner = identity(),
  other = identity();
beforeAll(async () => {
  await api.db.insert(authSchema.user).values([owner, other]);
});
afterAll(async () => {
  await db`delete from "user" where id in (${owner.id},${other.id})`;
  await Promise.all([db.close(), api.close()]);
});
async function project() {
  const account = workspaceService(api, owner);
  const workspaceId = (await account.createWorkspace("Studio")).id;
  const projectId = (await account.createProject(workspaceId, "Site")).id;
  const scope = { workspaceId, projectId };
  const sites = siteService(api, owner, workspaceId, projectId);
  const service = inventoryService(api, owner, scope);
  const hostname = "studio.example.org";
  await sites.add({ url: "https://" + hostname + "/" });
  await sites.issue({ method: "dns", hostname });
  async function verify() {
    await db`update verification_challenges set verified_at=now(),checked_at=now(),last_error=null where project_id=${projectId}`;
  }
  return { scope, sites, service, verify };
}
test("first proof starts once, a second request reuses it, revocation hides the report and excludes the project from maintenance", async () => {
  const { scope, service, verify } = await project();
  expect(await service.get()).toBeNull();
  await expect(service.start()).rejects.toMatchObject({
    code: "SITE_UNVERIFIED",
  });
  expect(await claimInventories(api, scope)).toEqual([]);
  await verify();
  const claims = (
    await Promise.all([
      claimInventories(api, scope),
      claimInventories(api, scope),
    ])
  ).flat();
  expect(claims).toHaveLength(1);
  const [run] = claims;
  expect(await service.start()).toEqual({ id: run!.id });
  expect(websiteInventory.parse(await service.get())).toMatchObject({
    status: "running",
    attempts: 1,
  });
  const foreign = inventoryService(api, other, scope);
  await expect(foreign.get()).rejects.toMatchObject({ status: 404 });
  await expect(foreign.start()).rejects.toMatchObject({ status: 404 });
  await expect(foreign.cancel(run!.id)).rejects.toMatchObject({ status: 404 });
  await service.cancel(run!.id);
  expect((await service.get())?.status).toBe("cancelled");
  expect(await claimInventories(api, scope)).toEqual([]);
  await db`update site_inventories set next_at=now()-interval '1 hour' where project_id=${scope.projectId}`;
  await db`update verification_challenges set last_error='missing' where project_id=${scope.projectId}`;
  expect(await service.get()).toBeNull();
  expect(await claimInventories(api, scope)).toEqual([]);
  await expect(
    service.preview(run!.id, "https://studio.example.org/"),
  ).rejects.toMatchObject({ status: 404 });
});
test("a stale worker loses its delivery and the next claim resumes the saved checkpoint with the same identity", async () => {
  const { scope, service, verify } = await project();
  await verify();
  const [{ id }, other] = await Promise.all([service.start(), service.start()]);
  expect(other.id).toBe(id);
  const [first] = await claimInventories(api, scope);
  await db`update site_inventories set checkpoint=4,next_at=now()-interval '1 second' where id=${id}`;
  const [resumed] = await claimInventories(api, scope);
  expect(resumed?.delivery).not.toBe(first?.delivery);
  expect(resumed).toMatchObject({ id, checkpoint: 4 });
  expect((await service.get())?.attempts).toBe(2);
  await db`update site_inventories set attempts=5,next_at=now()-interval '1 second' where id=${id}`;
  expect(await claimInventories(api, scope)).toEqual([]);
  const failed = await service.get();
  expect(failed).toMatchObject({ status: "failed", error: "INTERRUPTED" });
  expect(Date.parse(failed!.nextAt!) - Date.now()).toBeGreaterThan(day - 5000);
  expect(await claimInventories(api, scope)).toEqual([]);
});
test("owner edits use the current revision, cannot fabricate evidence and persist through schedule and scope changes", async () => {
  const { scope, service, verify, sites } = await project();
  await verify();
  const brand = websiteProfile.parse({
    name: "Studio",
    short: "Language classes for professionals.",
    tagline: "",
    long: "",
    language: "en",
    categories: ["Education"],
    tags: [],
    problems: [],
    offerings: [],
    differentiators: [],
    writingStyle: "",
    audience: "",
    claims: [
      { url: "https://studio.example.org/", quote: "A fabricated statistic." },
    ],
  });
  const initial = await service.edit(null, brand);
  const saved = await service.get();
  expect(saved?.profile?.claims).toEqual([]);
  expect(saved?.profileLocked).toBe(true);
  await expect(service.edit(null, brand)).rejects.toMatchObject({
    code: "QUEUE_CHANGED",
  });
  const state = await sites.get();
  expect(state?.profile.description).toEqual(brand.short);
  const [scan] = await claimInventories(api, scope);
  expect(scan?.id).not.toEqual(initial.id);
  await expect(service.edit(initial.id, brand)).rejects.toMatchObject({
    code: "QUEUE_CHANGED",
  });
  await expect(service.generate(scan!.id, undefined)).rejects.toMatchObject({
    code: "PROFILE_LOCKED",
  });
  await sites.save({
    ...state!.profile,
    company: "Updated Studio",
    exclusions: ["/staff"],
  });
  expect(await service.get()).toBeNull();
  const [replacement] = await claimInventories(api, scope);
  expect(replacement!.id).not.toBe(scan!.id);
  expect(await service.get()).toMatchObject({
    profileLocked: true,
    profile: { name: "Updated Studio", claims: [] },
  });
});
