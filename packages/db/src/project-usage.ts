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
      UNION ALL
      SELECT spent_micros, spent_units FROM keyword_runs
      WHERE workspace_id=${workspaceId} AND project_id=${projectId} AND period=${period}
      UNION ALL
      SELECT r.spent_micros, (r.receipt is not null)::int FROM writing_runs r
      JOIN writing_grants g ON g.id=r.grant_id
      WHERE g.workspace_id=${workspaceId} AND g.project_id=${projectId} AND r.period=${period}
      UNION ALL
      SELECT a.spent_micros, (a.receipt is not null)::int FROM intelligence_calls a
      JOIN content_intelligence i ON i.id=a.analysis_id
      WHERE i.workspace_id=${workspaceId} AND i.project_id=${projectId}
        AND to_char(a.created_at AT TIME ZONE 'UTC','YYYY-MM')=${period}
      UNION ALL
      SELECT (item->>'costMicros')::bigint,coalesce((item->>'units')::int,1)
      FROM page_builds build
      JOIN article_revisions d ON d.id=build.revision_id
      JOIN content_briefs b ON b.id=d.brief_id AND b.grant_id=build.launch_id
      CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_array_length(build.report->'calls') > 0 THEN build.report->'calls'
        ELSE jsonb_build_array(jsonb_build_object('at',build.report->>'generatedAt',
          'costMicros',build.report->>'spentMicros','units',coalesce(build.report->>'spentUnits','0'))) END
      ) item WHERE b.workspace_id=${workspaceId} AND b.project_id=${projectId}
        AND left(item->>'at',7)=${period}
    )
    SELECT coalesce(sum(amount_micros),0) micros, coalesce(sum(units),0) units FROM usage`);
  const result = required(rows[0]);
  return {
    period,
    spentMicros: Number(result.micros),
    spentUnits: Number(result.units),
  };
}
