import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  defaultAutomationModel,
  defaultUtilityModel,
  type ModelPin,
  type Supplier,
} from "@repo/contracts";
import { eq } from "drizzle-orm";
import {
  authSchema,
  openDatabase,
  projectModels,
  workspaceService,
} from "../src";
import { assessmentRoute, utilityRoutes } from "../src/automation";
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
async function assessment(scope: ProviderScope, pin?: ModelPin) {
  const route = await scoped(scope, (tx) => assessmentRoute(tx, scope, pin));
  return route?.pin;
}

const unavailable = { code: "CONNECTION_UNAVAILABLE", status: 409 };

test("each utility uses its selected verified project connection", async () => {
  const scope = await project("Roles");
  const service = projectModels(api, owner, scope);
  expect(await service.get()).toEqual({ version: 0, roles: {} });
  expect(await assessment(scope)).toBeUndefined();
  const first = await credential(scope, "openai");
  expect(await assessment(scope)).toEqual({
    ...defaultUtilityModel,
    connectionId: first.id,
    version: 1,
  });
  const anthropic = await credential(scope, "anthropic");
  const google = await credential(scope, "google");
  const primary = { connectionId: anthropic.id, model: "claude-sonnet-4-6" };
  const judgment = { connectionId: google.id, model: "gemini-3.1-flash-lite" };
  const roles = {
    assessment: { primary: judgment },
    onboarding: { primary },
  };
  expect(await service.save({ version: 0, roles })).toEqual({
    version: 1,
    roles,
  });
  expect(await service.get()).toEqual({ version: 1, roles });
  await credential(scope, "openai");
  const actions = await scoped(scope, async (tx) =>
    utilityRoutes(tx, scope, await targets(tx, scope)),
  );
  expect(actions).toEqual({
    assessment: { connectionId: google.id, targetId: "gemini-api" },
    onboarding: { connectionId: anthropic.id, targetId: "sonnet" },
  });
  expect(await assessment(scope)).toEqual({
    ...judgment,
    supplier: "google",
    version: 1,
  });
  await expect(service.save({ version: 0, roles: {} })).rejects.toMatchObject({
    code: "QUEUE_CHANGED",
  });
  await expect(
    service.save({
      version: 1,
      roles: { assessment: { primary: { ...primary, model: judgment.model } } },
    }),
  ).rejects.toMatchObject(unavailable);
  expect(await service.get()).toEqual({ version: 1, roles });
  await service.save({ version: 1, roles: {} });
  expect(await service.get()).toEqual({ version: 2, roles: {} });
});

test("utility preferences preserve unrelated previous settings on a migrated project", async () => {
  const scope = await project("Migrated");
  const key = await credential(scope, "openai");
  const primary = { connectionId: key.id, model: defaultUtilityModel.model };
  const legacy = { writing: { primary } };
  const service = projectModels(api, owner, scope);
  await db`insert into model_settings (workspace_id,project_id,roles,version) values (${scope.workspaceId},${scope.projectId},${JSON.stringify(legacy)}::text::jsonb,3)`;
  expect(await service.get()).toEqual({ version: 3, roles: {} });
  const roles = { assessment: { primary } };
  await service.save({ version: 3, roles });
  const [saved] =
    await db`select roles from model_settings where project_id = ${scope.projectId}`;
  expect(saved.roles).toEqual({ ...legacy, ...roles });
  expect(await service.get()).toEqual({ version: 4, roles });
});

test("project and workspace boundaries apply to settings and pinned credentials", async () => {
  const scope = await project("Scoped models");
  const second = {
    ...scope,
    projectId: (await agency.createProject(scope.workspaceId, "Other project"))
      .id,
  };
  const outside = await project("Other workspace");
  const key = await credential(scope, "openai");
  const primary = { connectionId: key.id, model: defaultAutomationModel.model };
  const update = { version: 0, roles: { assessment: { primary } } };
  const service = projectModels(api, owner, scope);
  await service.save(update);
  const pin = (await assessment(scope))!;
  for (const sibling of [second, outside]) {
    const models = projectModels(api, owner, sibling);
    await credential(sibling, "openai");
    expect(await models.get()).toEqual({ version: 0, roles: {} });
    await expect(models.save(update)).rejects.toMatchObject(unavailable);
    expect(await assessment(sibling, pin)).toBeUndefined();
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
  expect(
    await assessment(scope, { ...pin, supplier: "google" }),
  ).toBeUndefined();
  expect(await assessment(scope, { ...pin, model: "unknown" })).toBeUndefined();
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
    roles: { assessment: { primary } },
  });
  const pin = (await assessment(scope))!;
  expect(pin.connectionId).toBe(shared.id);
  await agency.removeMember(workspaceId, admin.id);
  expect(await assessment(scope, pin)).toBeUndefined();
  expect(await assessment(scope)).toBeUndefined();
});

test("rotation and revocation stop old receipts from reading a replacement account", async () => {
  const scope = await project("Version pins");
  const { workspaceId, projectId } = scope;
  const first = await credential(scope, "openai");
  const primary = { connectionId: first.id, model: defaultUtilityModel.model };
  const service = projectModels(api, owner, scope);
  await service.save({
    version: 0,
    roles: { assessment: { primary } },
  });
  const original = (await assessment(scope))!;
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
  expect(
    await scoped(scope, (tx) => assessmentRoute(tx, scope, original)),
  ).toBeUndefined();
  const rotated = (await assessment(scope))!;
  expect(rotated).toEqual({ ...original, version: 2 });
  await expect(
    first.service.credentials.revoke(first.id, { version: 1 }),
  ).rejects.toMatchObject({ code: "STALE_CONNECTION" });
  await first.service.credentials.revoke(first.id, { version: 2 });
  await credential(scope, "openai");
  expect(await assessment(scope, rotated)).toBeUndefined();
  expect(await assessment(scope)).toBeUndefined();
  await expect(
    service.save({ version: 1, roles: { assessment: { primary } } }),
  ).rejects.toMatchObject(unavailable);
});
