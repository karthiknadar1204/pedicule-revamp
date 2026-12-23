import type { BudgetBalance, BudgetInput, Funding } from "@repo/contracts";
import { and, eq, sql } from "drizzle-orm";
import { budgets, entitlements } from "./provider-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { required, setScope, WorkspaceError, type Tx } from "./tenant";

export function periodOf(date: Date) {
  return date.toISOString().slice(0, 7);
}

export function deadline(date: Date, minutes: number) {
  const next = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
  return new Date(Math.min(date.getTime() + minutes * 60000, next));
}

function initial(funding: Funding): BudgetInput {
  const trial = funding === "trial";
  return {
    funding,
    limitMicros: trial ? 1000000 : 0,
    limitUnits: trial ? 100 : 0,
  };
}

export async function lockBudget(
  tx: Tx,
  scope: ProviderScope,
  funding: Funding,
  period: string,
) {
  await tx.execute(
    sql`select pedicule.lock_entitlement(${scope.workspaceId},${funding})`,
  );
  await tx
    .insert(budgets)
    .values({ ...scope, ...initial(funding), period })
    .onConflictDoNothing();
  const [budget] = await tx
    .select()
    .from(budgets)
    .where(
      and(
        matches(scope, budgets),
        eq(budgets.funding, funding),
        eq(budgets.period, period),
      ),
    )
    .for("update");
  return required(budget);
}

type Usage = {
  funding: Funding;
  local: boolean;
  spent: string;
  observations: string;
  held: string;
  pending: string;
};

export async function balances(
  tx: Tx,
  scope: ProviderScope,
  actorId: string,
  period: string,
  requireCoverage?: Funding,
): Promise<BudgetBalance[]> {
  const { workspaceId, projectId } = scope;
  const allowances = await tx
    .select()
    .from(entitlements)
    .where(eq(entitlements.workspaceId, workspaceId))
    .orderBy(entitlements.funding);
  const caps = await tx
    .select()
    .from(budgets)
    .where(and(matches(scope, budgets), eq(budgets.period, period)));
  await setScope(tx, actorId, workspaceId, "portfolio", "");
  const { rows } = await tx.execute<Usage>(sql`
    WITH totals AS (
      SELECT h.id,h.funding,h.project_id=${projectId} AS local,h.amount_micros,h.units,
        h.status='running' OR (h.status='reserved' AND h.expires_at>clock_timestamp()) AS active,
        coalesce(sum(u.amount_micros),0) AS spent,coalesce(sum(u.units),0) AS observations
      FROM spend_holds h LEFT JOIN usage_events u ON u.hold_id=h.id
      WHERE h.workspace_id=${workspaceId} AND h.period=${period}
      GROUP BY h.id
      UNION ALL
      SELECT id,'customer',project_id=${projectId},spent_micros+reserved_micros,
        spent_units+reserved_units,true,spent_micros,spent_units
      FROM keyword_runs WHERE workspace_id=${workspaceId} AND period=${period}
      UNION ALL
      SELECT r.id,'trial',g.project_id=${projectId},r.spent_micros+r.reserved_micros,
        (r.receipt is not null or r.reserved_micros>0)::int,true,r.spent_micros,(r.receipt is not null)::int
      FROM writing_runs r JOIN writing_grants g ON g.id=r.grant_id
      WHERE g.workspace_id=${workspaceId} AND r.period=${period}
      UNION ALL
      SELECT i.id,'trial',i.project_id=${projectId},
       CASE WHEN i.stopped_at IS NULL AND i.expires_at>now() THEN i.limit_micros ELSE coalesce(sum(a.spent_micros+a.reserved_micros),0) END,
       CASE WHEN i.stopped_at IS NULL AND i.expires_at>now() THEN i.limit_units ELSE count(a.id) FILTER (WHERE a.status<>'rejected') END,
       true,coalesce(sum(a.spent_micros),0),count(a.id) FILTER (WHERE a.spent_micros>0)
      FROM content_intelligence i LEFT JOIN intelligence_calls a ON a.analysis_id=i.id
      WHERE i.workspace_id=${workspaceId} AND i.period=${period} GROUP BY i.id
    )
    SELECT funding,local,sum(spent) AS spent,sum(observations) AS observations,
      sum(CASE WHEN active THEN greatest(0,amount_micros-spent) ELSE 0 END) AS held,
      sum(CASE WHEN active THEN greatest(0,units-observations) ELSE 0 END) AS pending
    FROM totals GROUP BY funding,local`);
  await setScope(tx, actorId, workspaceId, projectId, "");
  return allowances.map(({ funding, enabled, limitMicros, limitUnits }) => {
    const cap = caps.find((b) => b.funding === funding) ?? initial(funding);
    const usage = rows.filter((u) => u.funding === funding);
    const local = usage.find((u) => u.local);
    const spentMicros = Number(local?.spent ?? 0),
      spentUnits = Number(local?.observations ?? 0);
    const heldMicros = Number(local?.held ?? 0),
      heldUnits = Number(local?.pending ?? 0);
    const funds = usage.reduce(
      (left, u) => left - Number(u.spent) - Number(u.held),
      limitMicros,
    );
    const units = usage.reduce(
      (left, u) => left - Number(u.observations) - Number(u.pending),
      limitUnits,
    );
    if (
      requireCoverage === funding &&
      (funds < 0 ||
        units < 0 ||
        spentMicros + heldMicros > cap.limitMicros ||
        spentUnits + heldUnits > cap.limitUnits)
    )
      throw new WorkspaceError(409, "BUDGET_EXCEEDED");
    return {
      funding,
      enabled,
      period,
      currency: "USD",
      limitMicros: cap.limitMicros,
      limitUnits: cap.limitUnits,
      spentMicros,
      spentUnits,
      heldMicros,
      heldUnits,
      availableMicros: enabled
        ? Math.max(
            0,
            Math.min(funds, cap.limitMicros - spentMicros - heldMicros),
          )
        : 0,
      availableUnits: enabled
        ? Math.max(0, Math.min(units, cap.limitUnits - spentUnits - heldUnits))
        : 0,
    };
  });
}

export async function updateBudget(
  tx: Tx,
  scope: ProviderScope,
  actorId: string,
  input: BudgetInput,
) {
  const period = periodOf(new Date());
  const { funding, limitMicros, limitUnits } = input;
  await lockBudget(tx, scope, funding, period);
  await tx
    .update(budgets)
    .set({ limitMicros, limitUnits })
    .where(
      and(
        matches(scope, budgets),
        eq(budgets.funding, funding),
        eq(budgets.period, period),
      ),
    );
  const result = required(
    (await balances(tx, scope, actorId, period)).find(
      (b) => b.funding === funding,
    ),
  );
  if (!result.enabled) throw new WorkspaceError(409, "FUNDING_UNAVAILABLE");
  if (
    result.spentMicros + result.heldMicros > limitMicros ||
    result.spentUnits + result.heldUnits > limitUnits
  )
    throw new WorkspaceError(409, "CAP_BELOW_USAGE");
  return result;
}
