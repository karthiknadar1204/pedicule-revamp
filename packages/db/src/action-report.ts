import {
  trackedAction,
  type Deployment,
  type TrackedAction,
} from "@repo/contracts";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { actions, deployments, experiments } from "./action-schema";
import { pageVersions } from "./page-schema";
import { matches, type ProviderScope } from "./provider-targets";
import type { Tx } from "./tenant";
import { deliveryState } from "./verify-delivery";

export async function assignees(tx: Tx, scope: ProviderScope) {
  const { rows } = await tx.execute<{ id: string; name: string }>(
    sql`select * from pedicule.action_owners(${scope.workspaceId},${scope.projectId})`,
  );
  return rows;
}

export async function loadActions(
  tx: Tx,
  scope: ProviderScope,
  actionId?: string,
): Promise<TrackedAction[]> {
  const rows = await tx
    .select({ action: actions, observedAt: pageVersions.observedAt })
    .from(actions)
    .leftJoin(
      pageVersions,
      and(
        matches(scope, pageVersions),
        eq(pageVersions.id, sql`(actions.inspection->>'taskId')::uuid`),
      ),
    )
    .where(
      and(
        matches(scope, actions),
        actionId ? eq(actions.id, actionId) : ne(actions.status, "returned"),
      ),
    )
    .orderBy(desc(actions.acceptedAt));
  if (!rows.length) return [];
  const attempts = await tx
    .select({
      id: deployments.id,
      actionId: deployments.actionId,
      url: deployments.url,
      publishedAt: deployments.publishedAt,
      verifiedAt: deployments.verifiedAt,
      afterId: deployments.afterId,
      proof: deployments.proof,
      startedAt: experiments.startedAt,
      endedAt: experiments.endedAt,
      readings: sql<
        Deployment["readings"]
      >`coalesce((select jsonb_agg(r.data order by r.observed_at desc) from outcome_readings r where r.experiment_id=${experiments.id}), '[]')`,
    })
    .from(deployments)
    .leftJoin(experiments, eq(experiments.deploymentId, deployments.id))
    .where(
      and(
        matches(scope, deployments),
        actionId ? eq(deployments.actionId, actionId) : undefined,
      ),
    )
    .orderBy(desc(deployments.publishedAt));
  const result: TrackedAction[] = [];
  for (const { action, observedAt } of rows) {
    const { plan, inspection, acceptedAt } = action;
    const state =
      inspection && (await deliveryState(tx, scope, inspection.taskId));
    result.push(
      trackedAction.parse({
        ...action,
        ...plan,
        acceptedAt: acceptedAt.toISOString(),
        inspection: inspection && {
          ...inspection,
          state,
          observedAt: observedAt?.toISOString() ?? null,
        },
        deployments: attempts
          .filter((d) => d.actionId === action.id)
          .map((d) => ({
            ...d,
            ...d.proof,
            publishedAt: d.publishedAt.toISOString(),
            verifiedAt: d.verifiedAt.toISOString(),
            startedAt: d.startedAt?.toISOString() ?? null,
            endedAt: d.endedAt?.toISOString() ?? null,
          })),
      }),
    );
  }
  return result;
}
