import { sql } from "drizzle-orm";
import type { ConnectedRepository } from "@repo/contracts";
import type { ProviderScope } from "./provider-targets";
import { required, type Tx } from "./tenant";

export async function contentAuthorization(
  tx: Tx,
  { workspaceId: w, projectId: p }: ProviderScope,
) {
  const { rows } = await tx.execute<{
    repository: ConnectedRepository | null;
    grantId: string | null;
    authorizedAt: Date | null;
    revoked: boolean;
    active: boolean;
    requireApproval: boolean;
  }>(sql`select c.repository,t.id as "grantId",t.created_at as "authorizedAt",
       coalesce(c.require_approval,false) as "requireApproval",
       c.queue_revoked_at is not null as revoked,pedicule.content_authorized(${w},${p}) as active
    from projects p left join content_connections c on (c.workspace_id,c.project_id)=(p.workspace_id,p.id)
    left join tasks t on t.id=c.launch_id and t.status='completed' and t.kind='content_launch'
    where p.workspace_id=${w} and p.id=${p}`);
  return required(rows[0]);
}

export async function activeContentAction(
  tx: Tx,
  { workspaceId: w, projectId: p }: ProviderScope,
  actionId: string,
) {
  const { rows } =
    await tx.execute(sql`select 1 from content_briefs b join content_connections c
    on (c.workspace_id,c.project_id,c.launch_id)=(b.workspace_id,b.project_id,b.grant_id)
    where b.workspace_id=${w} and b.project_id=${p} and b.action_id=${actionId}
      and pedicule.content_authorized(${w},${p})`);
  return rows.length === 1;
}
