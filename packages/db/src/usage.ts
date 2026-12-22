import type { Supplier } from "@repo/contracts";
import { and, eq, desc, sql } from "drizzle-orm";
import { balances, lockBudget, periodOf } from "./budgets";
import {
  billableAttempts,
  holds,
  providerWork,
  usageEvents,
  quotes,
} from "./provider-schema";
import { matches, type Estimate, type ProviderScope } from "./provider-targets";
import { required, WorkspaceError, type Tx } from "./tenant";

type Hold = typeof holds.$inferSelect;
type Receipt = {
  supplier: Supplier;
  account: string;
  receipt: string;
  amountMicros: number;
};
type Event = typeof usageEvents.$inferInsert;

function checkMoney(amount: number) {
  if (!Number.isSafeInteger(amount) || Math.abs(amount) > 10000000000)
    throw new WorkspaceError(400, "INVALID_AMOUNT");
}

export function ledger(
  scope: ProviderScope,
  actorId: string,
  write: <T>(action: (tx: Tx) => Promise<T>) => Promise<T>,
  recheck: (tx: Tx, hold: Hold) => Promise<Estimate>,
  clearOutbox: (tx: Tx, scope: ProviderScope, ids: string[]) => Promise<void>,
) {
  async function findHold(tx: Tx, id: string) {
    const [row] = await tx
      .select()
      .from(holds)
      .where(and(matches(scope, holds), eq(holds.id, id)));
    return required(row);
  }

  function begin(workId: string, slot: number) {
    return write(async (tx) => {
      const [item] = await tx
        .select()
        .from(providerWork)
        .where(and(matches(scope, providerWork), eq(providerWork.id, workId)));
      const work = required(item);
      if (!Number.isInteger(slot) || slot < 0 || slot >= work.quantity)
        throw new WorkspaceError(400, "INVALID_SLOT");
      const hold = await findHold(tx, work.holdId);
      if (
        hold.ownerId !== actorId ||
        !["reserved", "running"].includes(hold.status)
      )
        throw new WorkspaceError(409, "HOLD_UNAVAILABLE");
      await lockBudget(tx, scope, hold.funding, hold.period);
      const terms = await recheck(tx, hold);
      await balances(tx, scope, actorId, hold.period, hold.funding);
      const [overrun] = await tx
        .select({ id: usageEvents.id })
        .from(usageEvents)
        .innerJoin(
          billableAttempts,
          eq(billableAttempts.id, usageEvents.attemptId),
        )
        .innerJoin(providerWork, eq(providerWork.id, billableAttempts.workId))
        .where(
          and(
            eq(usageEvents.holdId, hold.id),
            sql`${usageEvents.amountMicros} > ${providerWork.attemptMicros}`,
          ),
        )
        .limit(1);
      if (overrun) throw new WorkspaceError(409, "BUDGET_EXCEEDED");
      const [previous] = await tx
        .select({ attempt: billableAttempts.attempt, charge: usageEvents.id })
        .from(billableAttempts)
        .leftJoin(usageEvents, eq(usageEvents.attemptId, billableAttempts.id))
        .where(
          and(
            matches(scope, billableAttempts),
            eq(billableAttempts.workId, workId),
            eq(billableAttempts.slot, slot),
          ),
        )
        .orderBy(desc(billableAttempts.attempt))
        .limit(1);
      if (previous && !previous.charge)
        throw new WorkspaceError(409, "UNRESOLVED_ATTEMPT");
      const attempt = (previous?.attempt ?? 0) + 1;
      if (attempt > terms.plan.retries + 1)
        throw new WorkspaceError(409, "RETRY_LIMIT");
      const now = new Date();
      if (hold.expiresAt <= now || hold.period !== periodOf(now))
        throw new WorkspaceError(409, "HOLD_EXPIRED");
      const [row] = await tx
        .insert(billableAttempts)
        .values({ ...scope, holdId: hold.id, workId, slot, attempt })
        .returning();
      await tx
        .update(holds)
        .set({ status: "running" })
        .where(eq(holds.id, hold.id));
      return required(row);
    });
  }

  async function append(tx: Tx, event: Event) {
    const [added] = await tx
      .insert(usageEvents)
      .values(event)
      .onConflictDoNothing()
      .returning();
    if (added) return added;
    const [prior] = await tx
      .select()
      .from(usageEvents)
      .where(
        and(
          matches(scope, usageEvents),
          eq(usageEvents.supplier, event.supplier),
          eq(usageEvents.account, event.account),
          eq(usageEvents.receipt, event.receipt),
        ),
      );
    if (
      !prior ||
      prior.holdId !== event.holdId ||
      prior.amountMicros !== event.amountMicros ||
      prior.attemptId !== (event.attemptId ?? null) ||
      prior.adjustmentFor !== (event.adjustmentFor ?? null)
    )
      throw new WorkspaceError(409, "RECEIPT_CONFLICT");
    return prior;
  }

  function charge(attemptId: string, receipt: Receipt) {
    return write(async (tx) => {
      checkMoney(receipt.amountMicros);
      if (
        receipt.amountMicros < 0 ||
        !receipt.account.trim() ||
        !receipt.receipt.trim()
      )
        throw new WorkspaceError(400, "INVALID_RECEIPT");
      const [record] = await tx
        .select({
          attempt: billableAttempts,
          target: providerWork.targetId,
          terms: quotes.data,
        })
        .from(billableAttempts)
        .innerJoin(providerWork, eq(providerWork.id, billableAttempts.workId))
        .innerJoin(holds, eq(holds.id, billableAttempts.holdId))
        .innerJoin(quotes, eq(quotes.id, holds.quoteId))
        .where(
          and(
            matches(scope, billableAttempts),
            eq(billableAttempts.id, attemptId),
          ),
        );
      const { attempt, target, terms } = required(record);
      if (
        terms.targets.find((t) => t.id === target)?.supplier !==
        receipt.supplier
      )
        throw new WorkspaceError(409, "RECEIPT_CONFLICT");
      return append(tx, {
        ...scope,
        ...receipt,
        attemptId,
        holdId: attempt.holdId,
        units: attempt.attempt === 1 ? 1 : 0,
      });
    });
  }

  function adjust(eventId: string, receipt: string, amountMicros: number) {
    return write(async (tx) => {
      checkMoney(amountMicros);
      if (!receipt.trim() || !amountMicros)
        throw new WorkspaceError(400, "INVALID_RECEIPT");
      const [row] = await tx
        .select()
        .from(usageEvents)
        .where(and(matches(scope, usageEvents), eq(usageEvents.id, eventId)));
      const event = required(row);
      if (event.adjustmentFor)
        throw new WorkspaceError(409, "INVALID_ADJUSTMENT");
      const entry = await append(tx, {
        ...scope,
        holdId: event.holdId,
        supplier: event.supplier,
        account: event.account,
        receipt,
        amountMicros,
        units: 0,
        adjustmentFor: eventId,
      });
      const [sum] = await tx
        .select({ total: sql<string>`sum(${usageEvents.amountMicros})` })
        .from(usageEvents)
        .where(
          and(
            matches(scope, usageEvents),
            eq(usageEvents.adjustmentFor, eventId),
          ),
        );
      if (event.amountMicros + Number(sum?.total) < 0)
        throw new WorkspaceError(409, "INVALID_ADJUSTMENT");
      return entry;
    });
  }

  function finish(holdId: string) {
    return write(async (tx) => {
      const hold = await findHold(tx, holdId);
      if (hold.status === "settled") return;
      if (hold.status !== "running")
        throw new WorkspaceError(409, "HOLD_UNAVAILABLE");
      const [pending] = await tx
        .select({ id: billableAttempts.id })
        .from(billableAttempts)
        .leftJoin(usageEvents, eq(usageEvents.attemptId, billableAttempts.id))
        .where(
          and(
            matches(scope, billableAttempts),
            eq(billableAttempts.holdId, holdId),
            sql`${usageEvents.id} is null`,
          ),
        )
        .limit(1);
      if (pending) throw new WorkspaceError(409, "UNRESOLVED_ATTEMPT");
      await tx
        .update(holds)
        .set({ status: "settled" })
        .where(eq(holds.id, holdId));
      await clearOutbox(tx, scope, [holdId]);
    });
  }
  return { begin, charge, adjust, finish };
}
