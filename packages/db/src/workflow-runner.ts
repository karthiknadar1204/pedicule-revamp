import { createHmac } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { WorkflowEvent, WorkflowOperation } from "@repo/contracts";
import type { Database } from "./index";
import { connections, priceVersions } from "./provider-schema";
import { openCredential } from "./provider-credentials";
import { matches } from "./provider-targets";
import { operations, type Operation } from "./workflow-schema";
import { providerVerifications } from "./verification-schema";
import { setScope, WorkspaceError, type Tx } from "./tenant";
import { claimMinutes, maxAttempts, selectedRoute } from "./workflows";
import type {
  WorkflowProvider,
  ProviderOutcome,
  ProviderCall,
} from "./workflow-provider";

type Stage = WorkflowOperation["stage"];
type Identity = { workspaceId: string; projectId: string; actorId: string };
type Wake = { at: string; event: WorkflowEvent };
type Change = Partial<typeof operations.$inferInsert>;
type Update = (change: Change) => Promise<void>;
const minute = 60_000;
const lease = claimMinutes * minute;

function terminal(
  status: "failed" | "uncertain" | "completed",
  error: string | null,
): Change {
  return { status, error, nextAt: null, claim: null };
}
function blocked(op: Operation, reason: string) {
  return terminal(
    op.submittedAt && op.stage !== "finish" ? "uncertain" : "failed",
    reason,
  );
}

async function locked<T>(
  database: Database,
  event: WorkflowEvent,
  fn: (tx: Tx, op: Operation, actorId: string, save: Update) => Promise<T>,
) {
  return database.db.transaction(async (tx) => {
    const { rows } = await tx.execute<Identity>(
      sql`select * from pedicule.workflow_scope(${event.id})`,
    );
    const identity = rows[0];
    if (!identity) return;
    const { workspaceId, projectId, actorId } = identity;
    await setScope(tx, actorId, workspaceId, projectId, "");
    const where = and(
      matches(identity, operations),
      eq(operations.id, event.id),
      eq(operations.generation, event.generation),
      eq(operations.connectionId, event.resource),
    );
    const [op] = await tx.select().from(operations).where(where).for("update");
    if (!op || (!op.nextAt && op.status !== "uncertain")) return;
    return fn(tx, op, actorId, async (change) => {
      await tx
        .update(operations)
        .set({ ...change, updatedAt: new Date() })
        .where(where);
    });
  });
}

function wake(op: Operation, when: Date): Wake {
  return {
    at: when.toISOString(),
    event: {
      id: op.id,
      resource: op.connectionId,
      generation: op.generation + 1,
    },
  };
}
async function waitForTurn(tx: Tx, op: Operation) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${op.connectionId}, 2))`,
  );
  const [busy] = await tx
    .select({ id: operations.id })
    .from(operations)
    .where(
      and(
        matches(op, operations),
        eq(operations.connectionId, op.connectionId),
        sql`${operations.id} <> ${op.id}`,
        sql`(${operations.status}='running' or
       (${op.stage} <> 'collect' and ${operations.stage}='collect' and ${operations.nextAt} is not null))`,
      ),
    )
    .limit(1);
  return !!busy;
}
async function wait(op: Operation, save: Update, when: Date, change: Change) {
  const next = wake(op, when);
  await save({
    ...change,
    generation: next.event.generation,
    status: "waiting",
    nextAt: when,
    claim: null,
  });
  return next;
}
function delay(op: Operation, save: Update) {
  const when = new Date(Date.now() + Math.min(16, 2 ** op.attempts) * minute);
  return wait(op, save, when, { error: "PROVIDER_RETRY", submittedAt: null });
}
async function interrupted(database: Database, event: WorkflowEvent) {
  return locked(database, event, async (_tx, op, _actor, save) => {
    if (!op.nextAt || op.nextAt.getTime() + (op.claim ? 0 : lease) > Date.now())
      return;
    if (op.stage === "submit" && op.submittedAt) {
      await save(terminal("uncertain", "RECEIPT_REQUIRED"));
      return;
    }
    if (op.attempts >= maxAttempts && op.stage !== "finish") {
      await save(blocked(op, "RETRIES_EXHAUSTED"));
      return;
    }
    const next = wake(op, new Date());
    await save({
      status: "queued",
      generation: next.event.generation,
      nextAt: new Date(),
      claim: null,
      error: op.stage === "finish" ? op.error : "WORKER_INTERRUPTED",
    });
    return next.event;
  });
}

export async function dueWorkflows(database: Database, id?: string) {
  const due = await database.db.execute<WorkflowEvent & { expired: boolean }>(
    sql`select * from pedicule.due_workflows(${id ?? null})`,
  );
  const settled = await Promise.allSettled(
    due.rows.map(({ expired, ...event }) =>
      expired ? interrupted(database, event) : event,
    ),
  );
  const events: WorkflowEvent[] = [];
  for (const item of settled) {
    if (item.status === "fulfilled") {
      if (item.value) events.push(item.value);
    } else console.warn(JSON.stringify({ event: "workflow_recovery_failed" }));
  }
  return events;
}

async function credential(
  tx: Tx,
  op: Operation,
  vault: string | undefined,
): Promise<ProviderCall> {
  const [row] = await tx
    .select({ key: connections, rates: priceVersions.rates })
    .from(connections)
    .innerJoin(priceVersions, eq(priceVersions.id, op.priceId))
    .where(
      and(
        matches(op, connections),
        eq(connections.id, op.connectionId),
        eq(connections.status, "verified"),
        eq(connections.version, op.version),
        sql`pedicule.connection_granted(${op.workspaceId},${op.projectId},${connections.ownerId})`,
      ),
    )
    .for("share", { of: connections });
  if (!row?.key.verifiedModels.includes(op.model) || !vault)
    throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
  if (!op.submittedAt) {
    const current = await selectedRoute(tx, op, op);
    if (current.id !== op.priceId)
      throw new WorkspaceError(409, "PRICE_CHANGED");
  }
  const proof = createHmac("sha256", vault)
    .update(
      JSON.stringify([
        op.id,
        op.projectId,
        op.workspaceId,
        op.connectionId,
        op.version,
        op.role,
        op.model,
        op.priceId,
      ]),
    )
    .digest("hex");
  return {
    operationId: op.id,
    proof,
    key: openCredential(row.key, vault),
    model: op.model,
    supplier: row.key.supplier,
    price: { id: op.priceId, ...row.rates },
  };
}

async function record(
  tx: Tx,
  op: Operation,
  save: Update,
  call: ProviderCall,
  result: ProviderOutcome,
) {
  if (result.status === "accepted") {
    const { searchCalls, ...usage } = result.usage;
    await tx.insert(providerVerifications).values({
      id: op.id,
      workspaceId: op.workspaceId,
      projectId: op.projectId,
      connectionId: op.connectionId,
      version: op.version,
      model: op.model,
      supplier: call.supplier,
      search: false,
      searches: searchCalls,
      ...usage,
    });
    await save({
      stage: "finish",
      responseId: result.responseId,
      error: result.valid ? null : "INVALID_RESULT",
    });
    return;
  }
  if (result.status === "pending") {
    if (!op.submittedAt || Date.now() - op.submittedAt.getTime() >= lease) {
      await save({
        ...terminal("uncertain", "RECEIPT_REQUIRED"),
        responseId: result.responseId,
      });
      return;
    }
    return wait(op, save, new Date(Date.now() + 5000), {
      stage: "collect",
      responseId: result.responseId,
      error: null,
    });
  }
  if (op.stage === "collect" || result.status === "uncertain") {
    await save(terminal("uncertain", "RECEIPT_REQUIRED"));
    return;
  }
  if (result.status === "retry" && op.attempts < maxAttempts)
    return delay(op, save);
  await save({
    ...terminal(
      "failed",
      result.status === "retry" ? "RETRIES_EXHAUSTED" : "PROVIDER_REJECTED",
    ),
    submittedAt: null,
  });
}

export function workflowRunner(
  database: Database,
  vault: string | undefined,
  provider: WorkflowProvider,
) {
  async function run(
    event: WorkflowEvent,
    runId: string,
    stage: Stage,
  ): Promise<Wake | null> {
    const call = await locked(
      database,
      event,
      async (tx, op, actorId, save) => {
        if (op.stage !== stage || !op.nextAt) return;
        if (op.claim ? op.claim !== runId : op.nextAt.getTime() > Date.now())
          return;
        if (stage === "finish") {
          await save(
            terminal(
              op.error === "INVALID_RESULT" ? "failed" : "completed",
              op.error === "INVALID_RESULT" ? op.error : null,
            ),
          );
          return;
        }
        if (stage === "submit" && op.submittedAt) {
          await save(terminal("uncertain", "RECEIPT_REQUIRED"));
          return;
        }
        if (actorId !== op.requesterId) {
          await save(blocked(op, "AUTHORIZATION_CHANGED"));
          return;
        }
        if (!op.claim && (await waitForTurn(tx, op))) {
          return {
            deferred: await wait(op, save, new Date(Date.now() + 5000), {
              error: null,
            }),
          };
        }
        let input: ProviderCall;
        try {
          input = await credential(tx, op, vault);
        } catch (error) {
          if (!(error instanceof WorkspaceError)) throw error;
          await save(blocked(op, "CONNECTION_UNAVAILABLE"));
          return;
        }
        const attempts =
          op.claim || stage === "collect" ? op.attempts : op.attempts + 1;
        await save({
          claim: runId,
          status: "running",
          nextAt: new Date(Date.now() + lease),
          attempts,
          error: null,
          submittedAt: stage === "submit" ? new Date() : op.submittedAt,
        });
        return { input, responseId: op.responseId };
      },
    );
    if (!call) return null;
    if (call.deferred) return call.deferred;
    if (stage === "probe") {
      const result = await provider.probe(call.input);
      const next = await locked(
        database,
        event,
        async (_tx, op, _actor, save) => {
          if (op.claim !== runId || op.stage !== "probe") return;
          if (result === "ready") {
            await save({ stage: op.mode === "access" ? "finish" : "submit" });
            return;
          }
          if (result === "retry" && op.attempts < maxAttempts)
            return delay(op, save);
          await save(
            terminal(
              "failed",
              result === "retry" ? "RETRIES_EXHAUSTED" : "PROVIDER_REJECTED",
            ),
          );
        },
      );
      return next ?? null;
    }
    const outcome =
      stage === "submit"
        ? await provider.submit(call.input)
        : await provider.recover(call.input, call.responseId!);
    const next = await locked(database, event, async (tx, op, _actor, save) => {
      if (op.stage !== stage) return;
      if (op.status === "uncertain" && outcome.status === "accepted") {
        return record(
          tx,
          op,
          (change) =>
            save({
              ...change,
              ...terminal(
                outcome.valid ? "completed" : "failed",
                outcome.valid ? null : "INVALID_RESULT",
              ),
            }),
          call.input,
          outcome,
        );
      }
      if (
        op.claim !== runId &&
        !(op.status === "uncertain" && outcome.status === "pending")
      )
        return;
      return record(tx, op, save, call.input, outcome);
    });
    return next ?? null;
  }
  return { run };
}
