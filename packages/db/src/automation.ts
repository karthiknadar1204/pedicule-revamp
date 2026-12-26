import { createHash } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import {
  automationModels,
  defaultUtilityModel,
  modelRoles,
  roleLabels,
  modelSettings,
  utilityTarget,
  type CurrentUser,
  type ModelRole,
  type ModelSettings,
  type ModelSelection,
  type ModelPin,
  type ProviderTarget,
} from "@repo/contracts";
import type { Database } from "./index";
import { connections, automationSettings } from "./provider-schema";
import { matches, targets, type ProviderScope } from "./provider-targets";
import { projects } from "./workspace-schema";
import { required, tenant, authorize, WorkspaceError, type Tx } from "./tenant";

async function settings(tx: Tx, scope: ProviderScope): Promise<ModelSettings> {
  const [current] = await tx
    .select()
    .from(automationSettings)
    .where(matches(scope, automationSettings));
  if (!current) return { version: 0, roles: {} } satisfies ModelSettings;
  const roles = Object.fromEntries(
    Object.entries(current.roles).filter(([role]) =>
      Object.hasOwn(roleLabels, role),
    ),
  );
  return modelSettings.parse({ version: current.version, roles });
}
async function choices(tx: Tx, scope: ProviderScope) {
  return tx
    .select({
      connectionId: connections.id,
      supplier: connections.supplier,
      version: connections.version,
      models: connections.verifiedModels,
    })
    .from(connections)
    .where(
      and(
        matches(scope, connections),
        eq(connections.status, "verified"),
        sql`pedicule.connection_granted(${scope.workspaceId},${scope.projectId},${connections.ownerId})`,
      ),
    )
    .orderBy(desc(connections.updatedAt), desc(connections.id));
}
type Choices = Awaited<ReturnType<typeof choices>>;
function resolve(
  pool: Choices,
  selected: ModelSelection | undefined,
): ModelPin | undefined {
  const model = selected?.model ?? defaultUtilityModel.model;
  const key = pool.find(
    (k) =>
      (selected
        ? k.connectionId === selected.connectionId
        : k.supplier === defaultUtilityModel.supplier) &&
      k.models.includes(model),
  );
  if (!key) return;
  const info = automationModels.find(
    (m) => m.model === model && m.supplier === key.supplier,
  );
  if (!info) return;
  return {
    connectionId: key.connectionId,
    version: key.version,
    supplier: info.supplier,
    model,
  };
}
async function selectedModels(tx: Tx, scope: ProviderScope) {
  const { roles } = await settings(tx, scope);
  const pool = await choices(tx, scope);
  return {
    assessment: resolve(pool, roles.assessment?.primary),
    onboarding: resolve(pool, roles.onboarding?.primary),
  };
}
function targetFor(pin: ModelPin | undefined, catalog: ProviderTarget[]) {
  if (!pin) return;
  const target = catalog.find(
    (t) =>
      utilityTarget(t) &&
      t.model === pin.model &&
      t.supplier === pin.supplier &&
      t.price &&
      !t.unavailable,
  );
  if (target)
    return { connectionId: pin.connectionId, targetId: target.id, pin, target };
}
export async function assessmentRoute(
  tx: Tx,
  scope: ProviderScope,
  pinned?: ModelPin,
) {
  const pin = pinned ?? (await selectedModels(tx, scope)).assessment;
  const route = targetFor(pin, await targets(tx, scope));
  if (!route) return;
  if (
    pinned &&
    !(await choices(tx, scope)).some(
      (k) =>
        k.connectionId === pinned.connectionId &&
        k.version === pinned.version &&
        k.models.includes(pinned.model) &&
        k.supplier === pinned.supplier,
    )
  )
    return;
  const price = route.target.price!;
  const unitMicros =
    Math.ceil((price.input * 8192) / 1000000) +
    Math.ceil((price.output * 1024) / 1000000) +
    price.observation;
  const proof = createHash("sha256")
    .update(JSON.stringify([route.pin, price.id, unitMicros]))
    .digest("hex");
  return {
    ...route,
    quote: { unitMicros, model: route.target.assistant, proof },
  };
}
export async function utilityRoutes(
  tx: Tx,
  scope: ProviderScope,
  catalog: ProviderTarget[],
) {
  const plan = await selectedModels(tx, scope);
  function match(role: ModelRole) {
    const t = targetFor(plan[role], catalog);
    if (t) return { connectionId: t.connectionId, targetId: t.targetId };
  }
  return { onboarding: match("onboarding"), assessment: match("assessment") };
}
export function projectModels(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
) {
  const project = tenant(database, actor);
  function access(update?: ModelSettings) {
    return project.scoped(
      scope.workspaceId,
      scope.projectId,
      update ? "write" : "read",
      async (tx, role) => {
        authorize(role, "spend");
        required(
          (
            await tx
              .select({ id: projects.id })
              .from(projects)
              .where(
                and(
                  eq(projects.workspaceId, scope.workspaceId),
                  eq(projects.id, scope.projectId),
                ),
              )
          )[0],
        );
        if (update && !modelSettings.safeParse(update).success)
          throw new WorkspaceError(400, "INVALID_INPUT");
        const current = await settings(tx, scope);
        if (update) {
          const pool = await choices(tx, scope);
          if (current.version !== update.version)
            throw new WorkspaceError(409, "QUEUE_CHANGED");
          const catalog = await targets(tx, scope);
          for (const role of modelRoles) {
            const selected = update.roles[role];
            if (!selected) continue;
            const primary = resolve(pool, selected.primary);
            if (!primary)
              throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
            if (!targetFor(primary, catalog))
              throw new WorkspaceError(400, "INVALID_INPUT");
          }
          const next = { roles: update.roles, version: current.version + 1 };
          await tx
            .insert(automationSettings)
            .values({ ...scope, ...next })
            .onConflictDoUpdate({
              target: [
                automationSettings.workspaceId,
                automationSettings.projectId,
              ],
              set: {
                version: next.version,
                roles: sql`(${automationSettings.roles} - ARRAY['onboarding','assessment']) || ${JSON.stringify(update.roles)}::jsonb`,
              },
            });
          return next;
        }
        return current;
      },
    );
  }
  return { get: () => access(), save: (value: ModelSettings) => access(value) };
}
