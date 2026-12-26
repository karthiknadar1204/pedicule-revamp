import { sql } from "drizzle-orm";
import type { ProviderScope } from "./provider-targets";
import { required, type Tx } from "./tenant";

export function periodOf(date: Date) {
  return date.toISOString().slice(0, 7);
}

export async function projectUsage(
  tx: Tx,
  { workspaceId, projectId }: ProviderScope,
) {
  const period = periodOf(new Date());
  const { rows } = await tx.execute<{ micros: string; units: string }>(sql`
    WITH usage AS (
      SELECT u.amount_micros, u.units FROM usage_events u
      JOIN spend_holds h ON h.id=u.hold_id
      WHERE h.workspace_id=${workspaceId} AND h.project_id=${projectId} AND h.period=${period}
      UNION ALL
      SELECT cost_micros,1 FROM provider_verifications
      WHERE workspace_id=${workspaceId} AND project_id=${projectId}
      AND to_char(created_at AT TIME ZONE 'UTC','YYYY-MM')=${period}
    )
    SELECT coalesce(sum(amount_micros),0) micros, coalesce(sum(units),0) units FROM usage`);
  const result = required(rows[0]);
  return {
    period,
    spentMicros: Number(result.micros),
    spentUnits: Number(result.units),
  };
}
