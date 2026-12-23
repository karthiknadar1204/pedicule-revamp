import {
  can,
  contentBrief,
  contentQueue,
  type CurrentUser,
  type QueueItem,
  type QueueUpdate,
  type WorkspaceRole,
} from "@repo/contracts";
import { and, eq, inArray, sql } from "drizzle-orm";
import { actions } from "./action-schema";
import { contentBriefs as briefs } from "./brief-schema";
import { updateContentAction } from "./content-action";
import { contentAuthorization } from "./content-authorization";
import { contentConnections as connections } from "./content-schema";
import type { Database } from "./index";
import { briefProgress, progress } from "./queue-progress";
import { briefResearch } from "./research-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { authorize, required, tenant, type Tx, WorkspaceError } from "./tenant";

export {
  replenishContent,
  dispatchContent,
  getDiscovery,
} from "./replenish-content";

function conflict() {
  return new WorkspaceError(409, "QUEUE_CHANGED");
}

async function ordered(tx: Tx, scope: ProviderScope, grantId: string | null) {
  const { rows } = await tx.execute<QueueItem & { position: number }>(sql`
    select b.id,b.action_id as "actionId",a.proposal_id as "proposalId",b.position,
      b.data->>'createdAt' as "createdAt",b.data->>'country' as country,
      b.data#>>'{topic,title}' as title,b.data#>>'{topic,action}' as category,
      (b.data#>>'{topic,score}')::int as score,a.revision,${progress} as phase,
      case when r.brief_id is null then 'pending'
        when r.sheet is null then 'researching'
        when (r.sheet->>'expiresAt')::timestamptz<=now() then 'expired'
        else r.sheet->>'status' end as research,
      case a.status when 'accepted' then 'selected' when 'returned' then 'dismissed'
        when 'verified' then 'live' when 'tracking' then 'measuring' else a.status end as state
    ${briefProgress}
    where b.workspace_id=${scope.workspaceId} and b.project_id=${scope.projectId} and b.grant_id=${grantId}
    order by case a.status when 'accepted' then 0 when 'paused' then 1 when 'returned' then 3 else 2 end, b.position,b.id`);
  return rows.map((row, i) => ({
    ...row,
    priority: row.state === "selected" ? i + 1 : 0,
  }));
}

async function readQueue(tx: Tx, scope: ProviderScope, role: WorkspaceRole) {
  const grant = await contentAuthorization(tx, scope);
  return contentQueue.parse({
    items: await ordered(tx, scope, grant.grantId),
    automation: grant.active
      ? "active"
      : grant.revoked && grant.grantId
        ? "revoked"
        : "inactive",
    manage: grant.active && can(role, "actions.manage"),
    control: can(role, "connections.manage"),
    repository: grant.repository?.fullName ?? null,
    grantId: grant.grantId,
  });
}

async function changeOrder(
  tx: Tx,
  scope: ProviderScope,
  item: QueueItem & { position: number },
  other: (QueueItem & { position: number }) | undefined,
) {
  if (!other || item.state !== "selected" || other.state !== "selected")
    throw conflict();
  const moved = await tx
    .update(briefs)
    .set({
      position: sql`case when id=${item.id} then ${other.position}::int else ${item.position}::int end`,
    })
    .where(
      and(matches(scope, briefs), inArray(briefs.id, [item.id, other.id])),
    );
  if (moved.rowCount !== 2) throw conflict();
  const changed = await tx
    .update(actions)
    .set({ revision: sql`revision+1` })
    .where(
      and(
        matches(scope, actions),
        inArray(actions.id, [item.actionId, other.actionId]),
      ),
    );
  if (changed.rowCount !== 2) throw conflict();
}

export function contentQueueService(
  database: Database,
  actor: CurrentUser,
  workspaceId: string,
  projectId: string,
) {
  const { scoped, audit } = tenant(database, actor);
  const scope = { workspaceId, projectId };
  function report() {
    return scoped(workspaceId, projectId, "read", async (tx, role) => {
      authorize(role, "reports.read");
      return readQueue(tx, scope, role);
    });
  }
  function brief(id: string) {
    return scoped(workspaceId, projectId, "read", async (tx, role) => {
      authorize(role, "reports.read");
      const [row] = await tx
        .select({ data: briefs.data, sheet: briefResearch.sheet })
        .from(briefs)
        .leftJoin(briefResearch, eq(briefResearch.briefId, briefs.id))
        .where(and(matches(scope, briefs), eq(briefs.id, id)));
      const { data, sheet } = required(row);
      if (!sheet) return contentBrief.parse(data);
      const research =
        Date.parse(sheet.expiresAt) <= Date.now()
          ? {
              ...sheet,
              status: "insufficient",
              reasons: [
                "Research expired. Check the sources again before writing.",
              ],
            }
          : sheet;
      return contentBrief.parse({ ...data, research });
    });
  }
  function update(input: QueueUpdate) {
    return scoped(workspaceId, projectId, "write", async (tx, role) => {
      const grant = await contentAuthorization(tx, scope);
      if ("grantId" in input) {
        authorize(role, "connections.manage");
        if (
          grant.grantId !== input.grantId ||
          grant.revoked !== (input.op === "enable")
        )
          throw conflict();
        const updated = await tx
          .update(connections)
          .set({
            queueRevokedAt: input.op === "revoke" ? new Date() : null,
            queueDueAt: new Date(),
          })
          .where(
            and(
              matches(scope, connections),
              eq(connections.launchId, input.grantId),
            ),
          );
        if (
          updated.rowCount !== 1 ||
          (input.op === "enable" &&
            !(await contentAuthorization(tx, scope)).active)
        )
          throw conflict();
      } else {
        authorize(role, "actions.manage");
        if (!grant.active) throw conflict();
        const list = await ordered(tx, scope, grant.grantId);
        const index = list.findIndex((row) => row.id === input.id);
        const item = required(list[index]);
        if (item.revision !== input.revision) throw conflict();
        if (input.op === "up" || input.op === "down") {
          await changeOrder(
            tx,
            scope,
            item,
            list[index + (input.op === "up" ? -1 : 1)],
          );
        } else await updateContentAction(tx, scope, item.actionId, input.op);
      }
      await audit(
        tx,
        workspaceId,
        projectId,
        "action.update",
        [
          "Content queue",
          input.op,
          "id" in input ? input.id : input.grantId,
        ].join(" · "),
      );
      return readQueue(tx, scope, role);
    });
  }
  return { report, brief, update };
}
