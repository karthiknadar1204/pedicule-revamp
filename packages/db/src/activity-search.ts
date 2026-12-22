import { activityPage, type ActivitySearch } from "@repo/contracts";
import { sql } from "drizzle-orm";
import type { Tx } from "./tenant";

export async function searchActivity(
  tx: Tx,
  workspaceId: string,
  filters: ActivitySearch,
) {
  const size = 25;
  const offset = (Number(filters.page ?? 1) - 1) * size;
  const { rows } = await tx.execute(sql`
    select event_id as id, project as "projectId", project_name as "projectName",
      category, actor as "actorName", label, to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "createdAt"
    from pedicule.activity_feed(
      ${workspaceId}, ${filters.projectId ?? null}, ${filters.category ?? null}, ${filters.q ?? null},
      ${filters.from ?? null}, ${filters.to ?? null}, ${offset}
    )
  `);
  return activityPage.parse({
    records: rows.slice(0, size),
    hasMore: rows.length > size,
  });
}
