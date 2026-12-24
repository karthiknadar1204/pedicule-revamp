import { createHash } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import {
  automationModels,
  defaultAutomationModel,
  defaultUtilityModel,
  isUtility,
  modelRoles,
  modelSettings,
  supportsRole,
  utilityTarget,
  type CurrentUser,
  type ModelRole,
  type ModelSettings,
  type ModelSelection,
  type ModelPin,
  type ModelPins,
  type ProviderTarget,
} from "@repo/contracts";
import type { Database } from "./index";
import { connections, automationSettings } from "./provider-schema";
import { openCredential } from "./provider-credentials";
import { matches, targets, type ProviderScope } from "./provider-targets";
import { projects } from "./workspace-schema";
import { required, tenant, authorize, WorkspaceError, type Tx } from "./tenant";

async function settings(tx: Tx, scope: ProviderScope) {
  const [current] = await tx
    .select()
    .from(automationSettings)
    .where(matches(scope, automationSettings));
  return modelSettings.parse(
    current
      ? { version: current.version, roles: current.roles }
      : { version: 0, roles: {} },
  );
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
  role: ModelRole,
  selected: ModelSelection | undefined,
): ModelPin | undefined {
  const fallback = isUtility(role)
    ? defaultUtilityModel
    : defaultAutomationModel;
  const model = selected?.model ?? fallback.model;
  const key = pool.find(
    (k) =>
      (selected
        ? k.connectionId === selected.connectionId
        : k.supplier === fallback.supplier) && k.models.includes(model),
  );
  if (!key) return;
  const info = automationModels.find(
    (m) => m.model === model && m.supplier === key.supplier,
  );
  if (!info || !supportsRole(role, info)) return;
  if (
    role === "research" &&
    ["openrouter", "merge", "concentrate"].includes(info.supplier) &&
    !key.models.includes("search:" + model)
  )
    return;
  return {
    connectionId: key.connectionId,
    version: key.version,
    supplier: info.supplier,
    model,
  };
}
function pins(
  pool: Choices,
  roles: ModelSettings["roles"],
  requested: readonly ModelRole[],
) {
  const result: ModelPins = {};
  for (const role of requested) {
    const selected = roles[role];
    const primary = resolve(pool, role, selected?.primary);
    if (!primary) continue;
    const backup = selected?.fallback && resolve(pool, role, selected.fallback);
    result[role] = backup ? [primary, backup] : [primary];
  }
  return result;
}
export async function modelPins(
  tx: Tx,
  scope: ProviderScope,
  roles: readonly ModelRole[],
) {
  const config = await settings(tx, scope);
  return pins(await choices(tx, scope), config.roles, roles);
}
export function requirePins(plan: ModelPins, roles: readonly ModelRole[]) {
  for (const role of roles)
    if (!plan[role]?.length)
      throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
  return plan;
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
  const pin =
    pinned ?? (await modelPins(tx, scope, ["assessment"])).assessment?.[0];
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
  const plan = await modelPins(tx, scope, ["assessment", "onboarding"]);
  function match(role: "assessment" | "onboarding") {
    const t = targetFor(plan[role]?.[0], catalog);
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
        const pool = await choices(tx, scope);
        if (update) {
          if (current.version !== update.version)
            throw new WorkspaceError(409, "QUEUE_CHANGED");
          const catalog = await targets(tx, scope);
          for (const role of modelRoles) {
            const selected = update.roles[role];
            if (!selected) continue;
            const primary = resolve(pool, role, selected.primary);
            if (!primary)
              throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
            if (
              isUtility(role) &&
              (!targetFor(primary, catalog) || selected.fallback)
            )
              throw new WorkspaceError(400, "INVALID_INPUT");
            if (selected.fallback) {
              const second = resolve(pool, role, selected.fallback);
              if (!second)
                throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
              if (
                primary.connectionId === second.connectionId &&
                primary.model === second.model
              )
                throw new WorkspaceError(400, "INVALID_INPUT");
            }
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
              set: next,
            });
          return next;
        }
        return current;
      },
    );
  }
  return { get: () => access(), save: (value: ModelSettings) => access(value) };
}
export async function pinnedKey(
  tx: Tx,
  scope: ProviderScope,
  pin: ModelPin,
  vault: string | undefined,
) {
  const [key] = await tx
    .select()
    .from(connections)
    .where(
      and(
        matches(scope, connections),
        eq(connections.id, pin.connectionId),
        eq(connections.version, pin.version),
        eq(connections.status, "verified"),
        sql`pedicule.connection_granted(${scope.workspaceId},${scope.projectId},${connections.ownerId})`,
      ),
    );
  if (
    !key ||
    key.supplier !== pin.supplier ||
    !key.verifiedModels.includes(pin.model)
  )
    throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
  return openCredential(key, vault);
}
