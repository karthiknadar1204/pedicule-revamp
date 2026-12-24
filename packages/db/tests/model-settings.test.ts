import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  defaultAutomationModel,
  defaultUtilityModel,
  modelRoles,
  routerModel,
  type ModelPin,
  type ModelRole,
  type Supplier,
} from "@repo/contracts";
import { eq } from "drizzle-orm";
import {
  authSchema,
  openDatabase,
  projectModels,
  workspaceService,
} from "../src";
import {
  assessmentRoute,
  modelPins,
  pinnedKey,
  requirePins,
  utilityRoutes,
} from "../src/automation";
import { connect } from "../src/connection";
import { connections } from "../src/provider-schema";
import { targets, type ProviderScope } from "../src/provider-targets";
import { tenant, type Tx } from "../src/tenant";
import { sealSecret } from "../src/vault";
import { projectCredential } from "./project-credential";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED]) {
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Model selection tests require isolated local PostgreSQL");
}
const db = connect(DATABASE_URL_UNPOOLED, 1);
const api = openDatabase(config);
const vault = randomBytes(32).toString("base64");
const user = (name: string) => {
  const id = randomUUID();
  return {
    id,
    name,
    email: id + "@example.org",
    emailVerified: true,
    createdAt: new Date(),
  };
};
const owner = user("Owner");
const other = user("Outside owner");
const admin = user("Admin");
const viewer = user("Viewer");
const agency = workspaceService(api, owner);

beforeAll(async () => {
  await api.db.insert(authSchema.user).values([owner, other, admin, viewer]);
});
afterAll(async () => {
  await db`delete from "user" where id in (${owner.id},${other.id},${admin.id},${viewer.id})`;
  await Promise.all([db.close(), api.close()]);
});

async function project(name: string) {
  const workspaceId = (await agency.createWorkspace(name)).id;
  const projectId = (await agency.createProject(workspaceId, name)).id;
  return { workspaceId, projectId };
}
function credential(scope: ProviderScope, supplier: Supplier) {
  return projectCredential(
    api,
    owner,
    scope.workspaceId,
    scope.projectId,
    supplier,
    vault,
  );
}
function scoped<T>(scope: ProviderScope, action: (tx: Tx) => Promise<T>) {
  return tenant(api, owner).scoped(
    scope.workspaceId,
    scope.projectId,
    "read",
    action,
  );
}
function pins(scope: ProviderScope, roles: ModelRole[]) {
  return scoped(scope, (tx) => modelPins(tx, scope, roles));
}
function secret(scope: ProviderScope, pin: ModelPin) {
  return scoped(scope, (tx) => pinnedKey(tx, scope, pin, vault));
}

const unavailable = { code: "CONNECTION_UNAVAILABLE", status: 409 };

test("owners select distinct verified credentials for writing, fallback, onboarding and assessments", async () => {
  const scope = await project("Roles");
  const service = projectModels(api, owner, scope);
  expect(await service.get()).toEqual({ version: 0, roles: {} });
  expect(await pins(scope, modelRoles)).toEqual({});
  expect(() => requirePins({}, ["writing"])).toThrow("CONNECTION_UNAVAILABLE");
  const first = await credential(scope, "openai");
  const before = await pins(scope, modelRoles);
  for (const role of modelRoles) {
    const route =
      role === "onboarding" || role === "assessment"
        ? defaultUtilityModel
        : defaultAutomationModel;
    expect(before[role]).toEqual([
      { ...route, connectionId: first.id, version: 1 },
    ]);
  }
  const anthropic = await credential(scope, "anthropic");
  const google = await credential(scope, "google");
  const primary = { connectionId: anthropic.id, model: "claude-sonnet-4-6" };
  const fallback = {
    connectionId: first.id,
    model: defaultAutomationModel.model,
  };
  const judgment = { connectionId: google.id, model: "gemini-3.1-flash-lite" };
  const roles = {
    writing: { primary, fallback },
    assessment: { primary: judgment },
    onboarding: { primary },
  };
  expect(await service.save({ version: 0, roles })).toEqual({
    version: 1,
    roles,
  });
  const saved = await service.get();
  expect(saved).toEqual({ version: 1, roles });
  const plan = await pins(scope, ["writing", "assessment", "onboarding"]);
  expect(plan.writing).toEqual([
    { ...primary, supplier: "anthropic", version: 1 },
    { ...fallback, supplier: "openai", version: 1 },
  ]);
  expect(await secret(scope, plan.writing![0]!)).toBe(anthropic.key);
  expect(await secret(scope, plan.writing![1]!)).toBe(first.key);
  const actions = await scoped(scope, async (tx) =>
    utilityRoutes(tx, scope, await targets(tx, scope)),
  );
  expect(actions).toEqual({
    assessment: { connectionId: google.id, targetId: "gemini-api" },
    onboarding: { connectionId: anthropic.id, targetId: "sonnet" },
  });
  expect(
    (await scoped(scope, (tx) => assessmentRoute(tx, scope)))?.pin,
  ).toEqual(plan.assessment![0]);
  const later = await credential(scope, "openai");
  expect(
    (await pins(scope, ["writing", "extraction"])).extraction![0]!.connectionId,
  ).toBe(later.id);
  expect((await pins(scope, ["writing"])).writing).toEqual(plan.writing);
  expect(await secret(scope, before.writing![0]!)).toBe(first.key);
  await first.service.credentials.revoke(first.id, { version: first.version });
  await expect(secret(scope, plan.writing![1]!)).rejects.toMatchObject(
    unavailable,
  );
  expect((await pins(scope, ["writing"])).writing).toEqual([plan.writing![0]!]);
  await expect(service.save(saved)).rejects.toMatchObject(unavailable);
});

test("a stale settings writer cannot overwrite another selection or silently preserve removed preferences", async () => {
  const scope = await project("Concurrent edits");
  const service = projectModels(api, owner, scope);
  const first = await credential(scope, "openai");
  const primary = {
    connectionId: first.id,
    model: defaultAutomationModel.model,
  };
  const results = await Promise.allSettled(
    ["design", "planning"].map((role) =>
      service.save({ version: 0, roles: { [role]: { primary } } }),
    ),
  );
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(results.find((r) => r.status === "rejected")).toMatchObject({
    reason: { code: "QUEUE_CHANGED" },
  });
  const saved = await service.get();
  expect(saved.version).toBe(1);
  expect(Object.keys(saved.roles)).toHaveLength(1);
  await expect(service.save({ version: 0, roles: {} })).rejects.toMatchObject({
    code: "QUEUE_CHANGED",
  });
  expect(await service.get()).toEqual(saved);
  expect(await service.save({ version: 1, roles: {} })).toEqual({
    version: 2,
    roles: {},
  });
  expect(await service.get()).toEqual({ version: 2, roles: {} });
});

test("unsupported roles, model/credential mismatches and invalid fallbacks never change the saved settings", async () => {
  const scope = await project("Validation");
  const service = projectModels(api, owner, scope);
  const key = await credential(scope, "openai");
  const primary = { connectionId: key.id, model: defaultAutomationModel.model };
  const pending = await key.service.credentials.add({
    supplier: "openai",
    key: randomUUID(),
  });
  const unsupported = { ...primary, model: "claude-sonnet-4-6" };
  const malformed = { design: { primary }, unknown: { primary } };
  await expect(
    service.save({ version: 0, roles: malformed }),
  ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  for (const input of [
    { primary: unsupported },
    { primary: { ...primary, connectionId: pending.id } },
    { primary, fallback: unsupported },
    { primary, fallback: { ...primary, connectionId: randomUUID() } },
  ])
    await expect(
      service.save({ version: 0, roles: { design: input } }),
    ).rejects.toMatchObject(unavailable);
  await expect(
    service.save({
      version: 0,
      roles: { writing: { primary, fallback: primary } },
    }),
  ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  await expect(
    service.save({
      version: 0,
      roles: {
        assessment: {
          primary,
          fallback: { ...primary, model: defaultUtilityModel.model },
        },
      },
    }),
  ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  expect(await service.get()).toEqual({ version: 0, roles: {} });
});

test("research requires a verified routed search capability on the selected key", async () => {
  const scope = await project("Search verification");
  const service = projectModels(api, owner, scope);
  const router = await credential(scope, "openrouter");
  const primary = { connectionId: router.id, model: routerModel };
  for (const role of ["onboarding", "assessment", "research"]) {
    await expect(
      service.save({ version: 0, roles: { [role]: { primary } } }),
    ).rejects.toMatchObject(unavailable);
  }
  const gateway = await credential(scope, "merge");
  const otherGateway = await credential(scope, "merge");
  const selection = { connectionId: gateway.id, model: routerModel };
  const select = (connectionId: string) =>
    service.save({
      version: 0,
      roles: { research: { primary: { ...selection, connectionId } } },
    });
  await expect(select(gateway.id)).rejects.toMatchObject(unavailable);
  await tenant(api, owner).scoped(
    scope.workspaceId,
    scope.projectId,
    "write",
    async (tx) => {
      await tx
        .update(connections)
        .set({ verifiedModels: [routerModel, "search:" + routerModel] })
        .where(eq(connections.id, gateway.id));
    },
  );
  await expect(select(otherGateway.id)).rejects.toMatchObject(unavailable);
  await select(gateway.id);
  expect((await pins(scope, ["research"])).research).toEqual([
    { ...selection, supplier: "merge", version: 1 },
  ]);
});

test("project and workspace boundaries apply to settings, pinned keys and fallback credentials", async () => {
  const scope = await project("Scoped models");
  const second = {
    ...scope,
    projectId: (await agency.createProject(scope.workspaceId, "Other project"))
      .id,
  };
  const outside = await project("Other workspace");
  const key = await credential(scope, "openai");
  const primary = { connectionId: key.id, model: defaultAutomationModel.model };
  const update = { version: 0, roles: { repair: { primary } } };
  const service = projectModels(api, owner, scope);
  await service.save(update);
  const pin = (await pins(scope, ["repair"])).repair![0]!;
  for (const sibling of [second, outside]) {
    const models = projectModels(api, owner, sibling);
    const local = await credential(sibling, "openai");
    expect(await models.get()).toEqual({ version: 0, roles: {} });
    await expect(models.save(update)).rejects.toMatchObject(unavailable);
    await expect(
      models.save({
        version: 0,
        roles: {
          writing: {
            primary: { ...primary, connectionId: local.id },
            fallback: primary,
          },
        },
      }),
    ).rejects.toMatchObject(unavailable);
    await expect(secret(sibling, pin)).rejects.toMatchObject(unavailable);
  }
  const mismatched = projectModels(api, owner, {
    workspaceId: scope.workspaceId,
    projectId: outside.projectId,
  });
  await expect(mismatched.get()).rejects.toMatchObject({ status: 404 });
  await expect(
    mismatched.save({ version: 0, roles: {} }),
  ).rejects.toMatchObject({
    status: 404,
  });
  await expect(projectModels(api, other, scope).get()).rejects.toMatchObject({
    status: 404,
  });
  await expect(
    projectModels(api, other, scope).save(update),
  ).rejects.toMatchObject({ status: 404 });
  await expect(
    secret(scope, { ...pin, supplier: "google" }),
  ).rejects.toMatchObject(unavailable);
  await expect(
    secret(scope, { ...pin, model: "unknown" }),
  ).rejects.toMatchObject(unavailable);
});

test("members may supply a credential but only the owner can select it and removal invalidates its grant", async () => {
  const scope = await project("Admin grants");
  const { workspaceId, projectId } = scope;
  for (const [actor, role] of [
    [admin, "admin"],
    [viewer, "viewer"],
  ] as const) {
    const invitation = await agency.invite(workspaceId, {
      email: actor.email,
      role,
      projectIds: [projectId],
    });
    await workspaceService(api, actor).accept(invitation.token);
    const models = projectModels(api, actor, scope);
    await expect(models.get()).rejects.toMatchObject({ status: 403 });
    await expect(models.save({ version: 0, roles: {} })).rejects.toMatchObject({
      status: 403,
    });
  }
  const shared = await projectCredential(
    api,
    admin,
    workspaceId,
    projectId,
    "openai",
    vault,
  );
  const primary = {
    connectionId: shared.id,
    model: defaultAutomationModel.model,
  };
  await projectModels(api, owner, scope).save({
    version: 0,
    roles: { discovery: { primary } },
  });
  const pin = (await pins(scope, ["discovery"])).discovery![0]!;
  expect(await secret(scope, pin)).toBe(shared.key);
  await agency.removeMember(workspaceId, admin.id);
  await expect(secret(scope, pin)).rejects.toMatchObject(unavailable);
  expect(await pins(scope, ["discovery"])).toEqual({});
});

test("rotation and revocation stop old receipts from reading a replacement account", async () => {
  const scope = await project("Version pins");
  const { workspaceId, projectId } = scope;
  const first = await credential(scope, "openai");
  const primary = { connectionId: first.id, model: defaultUtilityModel.model };
  const service = projectModels(api, owner, scope);
  await service.save({
    version: 0,
    roles: { assessment: { primary }, visual: { primary } },
  });
  const original = (await pins(scope, ["assessment"])).assessment![0]!;
  const next = randomUUID();
  const context = Buffer.from(
    JSON.stringify([workspaceId, projectId, first.id, owner.id, "openai", 2]),
  );
  await tenant(api, owner).scoped(
    workspaceId,
    projectId,
    "write",
    async (tx) => {
      await tx
        .update(connections)
        .set({
          version: 2,
          sealed: sealSecret(context, next, vault),
          masked: "••••" + next.slice(-4),
        })
        .where(eq(connections.id, first.id));
    },
  );
  await expect(secret(scope, original)).rejects.toMatchObject(unavailable);
  expect(
    await scoped(scope, (tx) => assessmentRoute(tx, scope, original)),
  ).toBeUndefined();
  const rotated = (await pins(scope, ["visual"])).visual![0]!;
  expect(rotated).toEqual({ ...original, version: 2 });
  expect(await secret(scope, rotated)).toBe(next);
  await expect(
    first.service.credentials.revoke(first.id, { version: 1 }),
  ).rejects.toMatchObject({ code: "STALE_CONNECTION" });
  await first.service.credentials.revoke(first.id, { version: 2 });
  await credential(scope, "openai");
  await expect(secret(scope, rotated)).rejects.toMatchObject(unavailable);
  expect(await pins(scope, ["assessment", "visual"])).toEqual({});
  await expect(
    service.save({ version: 1, roles: { visual: { primary } } }),
  ).rejects.toMatchObject(unavailable);
});
