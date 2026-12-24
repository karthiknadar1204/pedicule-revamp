import { expect } from "bun:test";
import { sql } from "drizzle-orm";
import type { CurrentUser } from "@repo/contracts";
import type { Database } from "../src";
import { tenant } from "../src/tenant";
import { resumeResearch } from "../src/research-health";

export async function holdWriter(
  api: Database,
  owner: CurrentUser,
  workspaceId: string,
  projectId: string,
) {
  const { scoped } = tenant(api, owner);
  const result = await scoped(workspaceId, projectId, "write", async (tx) => {
    const { rows } = await tx.execute<{ paused: boolean }>(sql`
      select pedicule.pause_research(l.id,c.search_health->>'resumedAt','low-index','Indexing has slowed down.') ? 'pausedAt' as paused
      from property_links l join content_connections c using(workspace_id,project_id)
      where (l.workspace_id,l.project_id)=(${workspaceId},${projectId}) and l.service='search' and l.unlinked_at is null`);
    return rows[0]?.paused;
  });
  expect(result).toBe(true);
  return async () => {
    const state = await scoped(workspaceId, projectId, "write", (tx) =>
      resumeResearch(tx, { workspaceId, projectId }),
    );
    expect(state.pausedAt).toBeUndefined();
    expect(state.resumedAt).toBeTruthy();
  };
}
