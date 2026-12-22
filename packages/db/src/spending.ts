import { schedules } from "./schedule-schema";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  can,
  type CurrentUser,
  type QuoteInput,
  type SpendHold,
  type SpendQuote,
  type ReserveInput,
  type MarketInput,
  type BudgetInput,
  type ProviderState,
  type WorkspaceRole,
} from "@repo/contracts";
import { and, count, desc, eq, inArray, lte } from "drizzle-orm";
import type { Database } from "./index";
import {
  balances,
  deadline,
  lockBudget,
  periodOf,
  updateBudget,
} from "./budgets";
import {
  holds,
  marketRules,
  providerOutbox,
  providerWork,
  quotes,
  entitlements,
} from "./provider-schema";
import { projects } from "./workspace-schema";
import { promptSets, setMembers } from "./library-schema";
import {
  estimate,
  matches,
  targets,
  type ProviderScope,
} from "./provider-targets";
import { credentialService, usableConnection } from "./provider-credentials";
import { authorize, required, tenant, WorkspaceError, type Tx } from "./tenant";
import { ledger } from "./usage";

type Hold = typeof holds.$inferSelect;
type Quote = typeof quotes.$inferSelect;

function publicHold(hold: Hold): SpendHold {
  const {
    id,
    quoteId,
    requestKey,
    funding,
    amountMicros,
    units,
    status,
    createdAt,
    expiresAt,
  } = hold;
  const expired = status === "reserved" && expiresAt.getTime() <= Date.now();
  return {
    id,
    quoteId,
    requestKey,
    funding,
    amountMicros,
    units,
    status: expired ? "released" : status,
    createdAt: createdAt.toISOString(),
    expiresAt: expiresAt.toISOString(),
  };
}
function publicQuote(row: Quote): SpendQuote {
  return { id: row.id, ...row.data, expiresAt: row.expiresAt.toISOString() };
}

export async function clearOutbox(tx: Tx, scope: ProviderScope, ids: string[]) {
  if (!ids.length) return;
  const work = tx
    .select({ id: providerWork.id })
    .from(providerWork)
    .where(
      and(matches(scope, providerWork), inArray(providerWork.holdId, ids)),
    );
  await tx
    .delete(providerOutbox)
    .where(
      and(matches(scope, providerOutbox), inArray(providerOutbox.workId, work)),
    );
}

export function spendingAccess(
  database: Database,
  actor: CurrentUser,
  workspaceId: string,
  projectId: string,
) {
  const { scoped } = tenant(database, actor);
  return function access<T>(
    mode: "reports.read" | "spend.read" | "spend.write",
    action: (tx: Tx, role: WorkspaceRole) => Promise<T>,
  ) {
    return scoped(
      workspaceId,
      projectId,
      mode === "spend.write" ? "write" : "read",
      async (tx, role) => {
        const [project] = await tx
          .select({ id: projects.id })
          .from(projects)
          .where(
            and(
              eq(projects.workspaceId, workspaceId),
              eq(projects.id, projectId),
            ),
          );
        required(project);
        authorize(role, mode === "reports.read" ? "reports.read" : "spend");
        return action(tx, role);
      },
    );
  };
}

export function spendingService(
  database: Database,
  actor: CurrentUser,
  workspaceId: string,
  projectId: string,
  vaultKey: string | undefined,
) {
  const scope = { workspaceId, projectId };
  const access = spendingAccess(database, actor, workspaceId, projectId);
  const credentials = credentialService(
    database,
    actor,
    workspaceId,
    projectId,
    vaultKey,
  );
  async function get(): Promise<ProviderState> {
    const state = await access("reports.read", async (tx, role) => {
      const owner = can(role, "spend");
      const recent = owner
        ? await tx
            .select()
            .from(holds)
            .where(matches(scope, holds))
            .orderBy(desc(holds.createdAt))
            .limit(100)
        : [];
      const sets = owner
        ? await tx
            .select({
              id: promptSets.id,
              version: promptSets.version,
              actorName: promptSets.actorName,
              createdAt: promptSets.createdAt,
              count: count(),
            })
            .from(promptSets)
            .innerJoin(
              setMembers,
              and(
                matches(scope, setMembers),
                eq(setMembers.setId, promptSets.id),
              ),
            )
            .where(matches(scope, promptSets))
            .groupBy(
              promptSets.workspaceId,
              promptSets.projectId,
              promptSets.id,
            )
            .orderBy(desc(promptSets.version))
        : [];
      return {
        manager: can(role, "connections.manage"),
        targets: await targets(tx, scope),
        sets: sets.map((s) => ({
          ...s,
          createdAt: s.createdAt.toISOString(),
        })),
        budgets: owner
          ? await balances(tx, scope, actor.id, periodOf(new Date()))
          : [],
        holds: recent.map(publicHold),
      };
    });
    const { manager, ...data } = state;
    return {
      ...data,
      vaultReady: !!vaultKey,
      connections: manager ? await credentials.list() : [],
    };
  }

  function market(id: string, { market, enabled }: MarketInput) {
    return access("spend.write", async (tx) => {
      const target = required(
        (await targets(tx, scope)).find((t) => t.id === id),
      );
      if (target.unavailable || !target.markets.includes(market))
        throw new WorkspaceError(400, "INVALID_MARKET");
      if (enabled)
        await tx
          .delete(marketRules)
          .where(
            and(
              matches(scope, marketRules),
              eq(marketRules.targetId, id),
              eq(marketRules.market, market),
            ),
          );
      else
        await tx
          .insert(marketRules)
          .values({ ...scope, targetId: id, market })
          .onConflictDoNothing();
      return required((await targets(tx, scope)).find((t) => t.id === id));
    });
  }

  async function getQuote(tx: Tx, id: string) {
    const [quote] = await tx
      .select()
      .from(quotes)
      .where(and(matches(scope, quotes), eq(quotes.id, id)));
    return required(quote);
  }

  async function calculate(
    tx: Tx,
    plan: QuoteInput,
    assessmentId: string | undefined,
  ) {
    if ((plan.funding === "customer") !== !!plan.connectionId)
      throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
    const connection = plan.connectionId
      ? await usableConnection(tx, scope, plan.connectionId, vaultKey)
      : null;
    const [grant] = await tx
      .select()
      .from(entitlements)
      .where(
        and(
          eq(entitlements.workspaceId, workspaceId),
          eq(entitlements.funding, plan.funding),
        ),
      );
    if (!grant?.enabled) throw new WorkspaceError(409, "FUNDING_UNAVAILABLE");
    return estimate(tx, scope, plan, connection, assessmentId);
  }

  async function recheck(tx: Tx, quote: Quote) {
    const current = await calculate(
      tx,
      quote.data.plan,
      quote.data.assessmentId,
    );
    if (current.connectionVersion !== quote.data.connectionVersion)
      throw new WorkspaceError(409, "CONNECTION_UNAVAILABLE");
    if (!isDeepStrictEqual(current, quote.data))
      throw new WorkspaceError(409, "QUOTE_CHANGED");
  }

  function preview(plan: QuoteInput) {
    return access("spend.write", async (tx) => {
      const data = await calculate(tx, plan, undefined);
      const [quote] = await tx
        .insert(quotes)
        .values({
          ...scope,
          creatorId: actor.id,
          setId: plan.setId,
          data,
          expiresAt: deadline(new Date(), 10),
        })
        .returning();
      return publicQuote(required(quote));
    });
  }

  async function reserveIn(
    tx: Tx,
    quoteId: string,
    { requestKey, eligible }: ReserveInput,
    paid: boolean,
  ) {
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([actor.id, quoteId, eligible]))
      .digest("hex");
    const [prior] = await tx
      .select()
      .from(holds)
      .where(and(matches(scope, holds), eq(holds.requestKey, requestKey)));
    if (prior) {
      if (paid || prior.fingerprint !== fingerprint)
        throw new WorkspaceError(409, "REQUEST_CONFLICT");
      return publicHold(prior);
    }
    const [scheduled] = await tx
      .select({ id: schedules.id })
      .from(schedules)
      .where(and(matches(scope, schedules), eq(schedules.quoteId, quoteId)));
    if (scheduled) throw new WorkspaceError(409, "REQUEST_CONFLICT");
    const quote = await getQuote(tx, quoteId);
    const { plan, cost, coverage } = quote.data;
    if (quote.creatorId !== actor.id || quote.data.eligible !== eligible)
      throw new WorkspaceError(409, "QUOTE_CHANGED");
    if (quote.expiresAt.getTime() <= Date.now())
      throw new WorkspaceError(409, "QUOTE_EXPIRED");
    const period = periodOf(new Date());
    await lockBudget(tx, scope, plan.funding, period);
    await recheck(tx, quote);
    const expired = await tx
      .update(holds)
      .set({ status: "released" })
      .where(
        and(
          matches(scope, holds),
          eq(holds.status, "reserved"),
          lte(holds.expiresAt, new Date()),
        ),
      )
      .returning({ id: holds.id });
    await clearOutbox(
      tx,
      scope,
      expired.map((row) => row.id),
    );
    const balance = required(
      (await balances(tx, scope, actor.id, period)).find(
        (b) => b.funding === plan.funding,
      ),
    );
    if (
      cost.total > balance.availableMicros ||
      eligible > balance.availableUnits
    )
      throw new WorkspaceError(409, "BUDGET_EXCEEDED");
    const now = new Date();
    if (quote.expiresAt <= now || periodOf(now) !== period)
      throw new WorkspaceError(409, "QUOTE_EXPIRED");
    const [hold] = await tx
      .insert(holds)
      .values({
        ...scope,
        quoteId,
        ownerId: actor.id,
        requestKey,
        fingerprint,
        period,
        funding: plan.funding,
        status: "reserved",
        amountMicros: cost.total,
        units: eligible,
        expiresAt: deadline(now, 15),
      })
      .onConflictDoNothing()
      .returning();
    if (!hold) throw new WorkspaceError(409, "REQUEST_CONFLICT");
    const batches = coverage
      .filter((item) => !item.reason)
      .map((item) => ({
        ...scope,
        holdId: hold.id,
        targetId: item.targetId,
        market: item.market,
        quantity: item.count,
        attemptMicros: (item.cost.total - item.cost.retries) / item.count,
      }));
    const jobs = await tx
      .insert(providerWork)
      .values(batches)
      .returning({ workId: providerWork.id });
    await tx
      .insert(providerOutbox)
      .values(jobs.map((job) => ({ ...scope, ...job })));
    return publicHold(hold);
  }

  async function assessmentQuote(
    tx: Tx,
    plan: QuoteInput,
    assessmentId: string,
  ) {
    const data = await calculate(tx, plan, assessmentId);
    if (data.eligible !== 1)
      throw new WorkspaceError(409, "PROVIDER_UNAVAILABLE");
    const [result] = await tx
      .insert(quotes)
      .values({
        ...scope,
        creatorId: actor.id,
        setId: plan.setId,
        data,
        expiresAt: deadline(new Date(), 10),
      })
      .returning();
    return required(result);
  }

  function reserve(quoteId: string, input: ReserveInput) {
    return access("spend.write", (tx) => reserveIn(tx, quoteId, input, false));
  }

  function release(id: string) {
    return access("spend.write", async (tx) => {
      const [row] = await tx
        .select()
        .from(holds)
        .where(and(matches(scope, holds), eq(holds.id, id)))
        .for("update");
      const hold = required(row);
      if (hold.status === "released") return publicHold(hold);
      if (hold.status !== "reserved")
        throw new WorkspaceError(409, "HOLD_IN_USE");
      await tx
        .update(holds)
        .set({ status: "released" })
        .where(and(matches(scope, holds), eq(holds.id, id)));
      await clearOutbox(tx, scope, [id]);
      return publicHold({ ...hold, status: "released" });
    });
  }

  return {
    get,
    credentials,
    market,
    preview,
    reserve,
    recheck,
    assessmentQuote,
    reserveCheck: (
      tx: Tx,
      quoteId: string,
      requestKey: string,
      eligible: number,
    ) => reserveIn(tx, quoteId, { requestKey, eligible }, true),
    release,
    targets: () => access("reports.read", (tx) => targets(tx, scope)),
    budgets: () =>
      access("spend.read", (tx) =>
        balances(tx, scope, actor.id, periodOf(new Date())),
      ),
    budget: (input: BudgetInput) =>
      access("spend.write", (tx) => updateBudget(tx, scope, actor.id, input)),
    quote: (id: string) =>
      access("spend.read", async (tx) => publicQuote(await getQuote(tx, id))),
    usage: ledger(
      scope,
      actor.id,
      (action) => access("spend.write", action),
      async (tx, hold) => {
        const quote = await getQuote(tx, hold.quoteId);
        await recheck(tx, quote);
        return quote.data;
      },
      clearOutbox,
    ),
  };
}
