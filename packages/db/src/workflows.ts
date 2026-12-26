import { and, desc, eq, sql } from "drizzle-orm";
import {
  reconcileWorkflow,
  startWorkflow,
  type CurrentUser,
  type StartWorkflow,
  type WorkflowOperation,
  type WorkflowHistory,
} from "@repo/contracts";
import type { Database } from "./index";
import { utilityRoutes } from "./automation";
import { spendingAccess } from "./provider-access";
import { connections } from "./provider-schema";
import { matches, targets, type ProviderScope } from "./provider-targets";
import { providerVerifications } from "./verification-schema";
import { required, WorkspaceError, type Tx } from "./tenant";
import { operations, type Operation } from "./workflow-schema";

export const claimMinutes = 20;
export const maxAttempts = 5;

export async function selectedRoute(
  tx: Tx,
  scope: ProviderScope,
  input: StartWorkflow,
) {
  const catalog = await targets(tx, scope);
  const selected = (await utilityRoutes(tx, scope, catalog))[input.role];
  const route = catalog.find((t) => t.id === selected?.targetId);
  if (!selected || !route?.price)
    throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
  const [key] = await tx
    .select({ version: connections.version })
    .from(connections)
    .where(
      and(
        matches(scope, connections),
        eq(connections.id, selected.connectionId),
      ),
    );
  if (
    selected.connectionId !== input.connectionId ||
    route.model !== input.model ||
    key?.version !== input.version
  )
    throw new WorkspaceError(409, "STALE_CONNECTION");
  return route.price;
}

function controls(row: Operation, supplier: string) {
  const active = row.nextAt !== null;
  return {
    canCancel: active && row.submittedAt === null && row.stage !== "finish",
    canRetry: row.status === "failed" && row.submittedAt === null,
    canReconcile: row.status === "uncertain" && supplier === "openai",
  };
}
export function workflowService(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
) {
  const access = spendingAccess(
    database,
    actor,
    scope.workspaceId,
    scope.projectId,
  );
  const scoped = matches(scope, operations);

  async function history(): Promise<Omit<WorkflowHistory, "service">> {
    return access("spend.read", async (tx) => {
      const rows = await tx
        .select({
          op: operations,
          supplier: connections.supplier,
          cost: providerVerifications.costMicros,
        })
        .from(operations)
        .innerJoin(
          connections,
          and(
            matches(scope, connections),
            eq(operations.connectionId, connections.id),
          ),
        )
        .leftJoin(
          providerVerifications,
          and(
            matches(scope, providerVerifications),
            eq(providerVerifications.id, operations.id),
          ),
        )
        .where(scoped)
        .orderBy(
          desc(
            sql`${operations.nextAt} is not null or ${operations.status}='uncertain'`,
          ),
          desc(operations.updatedAt),
          desc(operations.id),
        )
        .limit(100);
      const running = sql`(claim is not null and next_at > now())`;
      const pending = sql`(next_at is not null and not ${running} and attempts < ${maxAttempts})`;
      const failed = sql`(status='failed' and attempts >= ${maxAttempts} and created_at >= now() - interval '7 days')`;
      const [queue] = await tx
        .select({
          pending: sql<number>`(count(*) filter(where ${pending}))::int`,
          inFlight: sql<number>`(count(*) filter(where ${running}))::int`,
          wedged: sql<number>`(count(*) filter(where next_at is not null and not ${running} and attempts >= ${maxAttempts}))::int`,
          failed: sql<number>`(count(*) filter(where ${failed}))::int`,
          failedKinds: sql<
            WorkflowOperation["mode"][]
          >`coalesce(array_agg(distinct mode order by mode) filter(where ${failed}),'{}')`,
          oldestPendingMinutes: sql<
            number | null
          >`max(greatest(0, round(extract(epoch from (now()-next_at))/60))) filter(where ${pending})::int`,
        })
        .from(operations)
        .where(and(scoped, sql`(next_at is not null or ${failed})`));
      const items = rows.map(({ op, supplier, cost }) => ({
        id: op.id,
        mode: op.mode,
        role: op.role,
        model: op.model,
        stage: op.stage,
        status: op.status,
        attempts: op.attempts,
        responseId: op.responseId,
        costMicros: cost,
        error: op.error,
        createdAt: op.createdAt.toISOString(),
        updatedAt: op.updatedAt.toISOString(),
        nextAt: op.nextAt?.toISOString() ?? null,
        stalled:
          op.nextAt !== null &&
          op.nextAt.getTime() + (op.claim ? 0 : claimMinutes * 60000) <=
            Date.now(),
        ...controls(op, supplier),
      }));
      return { queue: required(queue), operations: items };
    });
  }
  function start(input: StartWorkflow) {
    return access("spend.write", async (tx) => {
      const parsed = startWorkflow.safeParse(input);
      if (!parsed.success) throw new WorkspaceError(400, "INVALID_INPUT");
      const [prior] = await tx
        .select()
        .from(operations)
        .where(and(scoped, eq(operations.requestKey, input.requestKey)));
      if (prior) {
        if (
          prior.requesterId !== actor.id ||
          prior.role !== input.role ||
          prior.mode !== input.mode ||
          prior.connectionId !== input.connectionId ||
          prior.version !== input.version ||
          prior.model !== input.model
        )
          throw new WorkspaceError(409, "REQUEST_CONFLICT");
        return { id: prior.id };
      }
      const price = await selectedRoute(tx, scope, input);
      const [created] = await tx
        .insert(operations)
        .values({
          ...scope,
          ...parsed.data,
          requesterId: actor.id,
          priceId: price.id,
        })
        .onConflictDoNothing()
        .returning({ id: operations.id });
      if (!created) throw new WorkspaceError(409, "REQUEST_CONFLICT");
      return created;
    });
  }
  function change(
    id: string,
    command: "cancel" | "retry" | "reconcile",
    responseId?: string,
  ) {
    return access("spend.write", async (tx) => {
      const where = and(scoped, eq(operations.id, id));
      const { op, supplier } = required(
        (
          await tx
            .select({ op: operations, supplier: connections.supplier })
            .from(operations)
            .innerJoin(
              connections,
              and(
                matches(scope, connections),
                eq(connections.id, operations.connectionId),
              ),
            )
            .where(where)
            .for("update", { of: operations })
        )[0],
      );
      const { canCancel, canRetry, canReconcile } = controls(op, supplier);
      const now = new Date();
      const change = {
        updatedAt: now,
        generation: op.generation + 1,
        claim: null,
        error: null,
      };
      if (command === "cancel" && canCancel) {
        await tx
          .update(operations)
          .set({ ...change, status: "cancelled", nextAt: null })
          .where(where);
      } else if (command === "retry" && canRetry) {
        const price = await selectedRoute(tx, scope, op);
        if (price.id !== op.priceId)
          throw new WorkspaceError(409, "QUEUE_CHANGED");
        const retried = await tx
          .update(operations)
          .set({ ...change, status: "queued", nextAt: now })
          .where(
            and(
              where,
              sql`not exists (select from workflow_operations other where other.connection_id=${op.connectionId} and other.model=${op.model} and other.mode=${op.mode} and other.status in ('queued','running','waiting','uncertain'))`,
            ),
          )
          .returning({ id: operations.id });
        if (!retried.length) throw new WorkspaceError(409, "REQUEST_CONFLICT");
      } else if (command === "reconcile" && canReconcile) {
        const parsed = reconcileWorkflow.safeParse({ responseId });
        if (!parsed.success) throw new WorkspaceError(400, "INVALID_INPUT");
        await tx
          .update(operations)
          .set({
            ...change,
            stage: "collect",
            responseId: parsed.data.responseId,
            status: "queued",
            nextAt: now,
          })
          .where(where);
      } else throw new WorkspaceError(409, "QUEUE_CHANGED");
      return { id };
    });
  }
  return {
    history,
    list: async () => (await history()).operations,
    start,
    cancel: (id: string) => change(id, "cancel"),
    retry: (id: string) => change(id, "retry"),
    reconcile: (id: string, responseId: string) =>
      change(id, "reconcile", responseId),
  };
}

export async function observeWorkflows(database: Database, revision: string) {
  await database.registerBuild(revision);
  await database.db.execute(
    sql`update api_builds set workflow_observed_at=clock_timestamp() where revision=${revision}`,
  );
}

export async function workflowRevision(database: Database, revision: string) {
  const { rows } = await database.db.execute<{ revision: string }>(sql`
    select revision from api_builds where workflow_observed_at>now()-interval '150 seconds'
    order by (revision=${revision}) desc,workflow_observed_at desc limit 1`);
  return rows[0]?.revision;
}
