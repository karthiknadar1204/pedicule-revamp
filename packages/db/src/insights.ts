import { createHash, randomUUID } from "node:crypto";
import {
  insightReport,
  type CurrentUser,
  type DetectedProposal,
  type DetectionResult,
  type InsightReport,
  type InsightReview,
  type Proposal,
} from "@repo/contracts";
import { and, eq, isNull, sql } from "drizzle-orm";
import { detectInsights, insightPeriod } from "./detect-insights";
import type { Database } from "./index";
import {
  detectionPasses as passes,
  findingEvidence,
  findings,
  proposals,
} from "./insight-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { refreshOutcomes } from "./outcomes";
import {
  authorize,
  required,
  setScope,
  tenant,
  WorkspaceError,
  type Tx,
} from "./tenant";
import { projects } from "./workspace-schema";

async function saveGroups(
  tx: Tx,
  scope: ProviderScope,
  passId: string,
  groups: DetectedProposal[],
  status: "accepted" | "open",
) {
  if (!groups.length) return [];
  const saved = await tx
    .insert(proposals)
    .values(
      groups.map((group, position) => {
        const { key, findings: items, ...data } = group;
        return {
          ...scope,
          key,
          status,
          position,
          passId,
          evidencePassId: passId,
          data,
          digest: createHash("sha256")
            .update(JSON.stringify([data, items]))
            .digest("hex"),
        };
      }),
    )
    .onConflictDoUpdate({
      target: [proposals.workspaceId, proposals.projectId, proposals.key],
      set: {
        passId,
        position: sql`excluded.position`,
        data: sql`excluded.data`,
        digest: sql`excluded.digest`,
        evidencePassId: sql`case when proposals.digest=excluded.digest then proposals.evidence_pass_id else excluded.pass_id end`,
        revision: sql`proposals.revision + (proposals.digest<>excluded.digest)::int`,
      },
    })
    .returning({
      id: proposals.id,
      position: proposals.position,
      evidencePassId: proposals.evidencePassId,
    });
  const details: (typeof findings.$inferInsert)[] = [];
  const sources: (typeof findingEvidence.$inferInsert)[] = [];
  for (const savedGroup of saved) {
    if (savedGroup.evidencePassId !== passId) continue;
    const group = groups[savedGroup.position]!;
    for (const [position, { evidence, ...data }] of group.findings.entries()) {
      const id = randomUUID();
      details.push({
        ...scope,
        id,
        position,
        data,
        passId,
        proposalId: savedGroup.id,
      });
      for (const [index, item] of evidence.entries())
        sources.push({ ...scope, findingId: id, position: index, data: item });
    }
  }
  for (let i = 0; i < details.length; i += 500)
    await tx.insert(findings).values(details.slice(i, i + 500));
  for (let i = 0; i < sources.length; i += 500)
    await tx.insert(findingEvidence).values(sources.slice(i, i + 500));
  return saved;
}

async function runPass(tx: Tx, scope: ProviderScope, passId: string) {
  const result: DetectionResult = await detectInsights(tx, scope);
  const { proposals: groups, ...summary } = result;
  await saveGroups(tx, scope, passId, groups, "open");
  await refreshOutcomes(tx, scope);
  const done = await tx
    .update(passes)
    .set({ summary, analyzedAt: sql`clock_timestamp()` })
    .where(
      and(
        matches(scope, passes),
        eq(passes.id, passId),
        isNull(passes.analyzedAt),
      ),
    );
  if (done.rowCount !== 1) throw new Error("Detection pass expired");
}

async function refreshPass(tx: Tx, scope: ProviderScope) {
  const { rows } = await tx.execute<{ id: string }>(sql`
    insert into detection_passes(workspace_id,project_id) values (${scope.workspaceId},${scope.projectId})
    on conflict(workspace_id,project_id) where analyzed_at is null do update set due_at=now() returning id
  `);
  const passId = required(rows[0]).id;
  await runPass(tx, scope, passId);
  return passId;
}

export async function saveContentProposal(
  tx: Tx,
  scope: ProviderScope,
  group: DetectedProposal,
): Promise<Proposal> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    select id from detection_passes where workspace_id=${scope.workspaceId}
    and project_id=${scope.projectId} and analyzed_at is not null order by analyzed_at desc limit 1
  `);
  const passId = rows[0]?.id ?? (await refreshPass(tx, scope));
  const [saved] = await saveGroups(tx, scope, passId, [group], "accepted");
  return {
    ...group,
    id: required(saved).id,
    status: "accepted",
    revision: 1,
    duplicateOf: null,
  };
}

export async function processDetection(db: Database["db"], id: string) {
  const result = await db.transaction(async (tx) => {
    const { rows } = await tx.execute<ProviderScope>(sql`
      select workspace_id as "workspaceId",project_id as "projectId" from pedicule.claim_detection(${id})
    `);
    const scope = rows[0];
    if (!scope) return false;
    await setScope(tx, "", scope.workspaceId, scope.projectId, id);
    try {
      await tx.transaction((inner) => runPass(inner, scope, id));
      return true;
    } catch {
      return null;
    }
  });
  if (result === null) throw new Error("Insight analysis failed");
  return result;
}

export async function currentInsights(
  tx: Tx,
  scope: ProviderScope,
): Promise<InsightReport> {
  const { workspaceId, projectId } = scope;
  const { rows } = await tx.execute<{
    summary: Omit<DetectionResult, "proposals"> | null;
    attempts: number | null;
    analyzedAt: string | null;
    groups: Proposal[] | null;
  }>(sql`
    with latest as (
      select id,summary,analyzed_at from detection_passes
      where workspace_id=${workspaceId} and project_id=${projectId} and analyzed_at is not null
      order by analyzed_at desc limit 1
    ), pending as (
      select attempts from detection_passes
      where workspace_id=${workspaceId} and project_id=${projectId} and analyzed_at is null
    )
    select l.summary,l.analyzed_at as "analyzedAt",pending.attempts,(
      select jsonb_agg(p.data || jsonb_build_object(
        'id',p.id,'key',p.key,'revision',p.revision,'status',p.status,'duplicateOf',p.duplicate_of,
        'findings',coalesce((
          select jsonb_agg(f.data || jsonb_build_object('evidence',coalesce((
            select jsonb_agg(e.data order by e.position) from finding_evidence e
            where e.finding_id=f.id
          ),'[]')) order by f.position) from findings f
          where f.proposal_id=p.id and f.pass_id=p.evidence_pass_id
        ),'[]')
      ) order by p.position,p.id) from proposals p
      where p.workspace_id=${workspaceId} and p.project_id=${projectId}
        and case when p.key like 'content:%' then p.status='accepted' else p.pass_id=l.id end
    ) as groups from latest l full join pending on true
  `);
  const row = rows[0];
  const attempts = row?.attempts;
  const state =
    attempts != null
      ? attempts >= 3
        ? "failed"
        : "pending"
      : row?.summary
        ? "ready"
        : "empty";
  const summary = row?.summary ?? {
    ...(await insightPeriod(tx, scope)),
    answers: 0,
    questions: 0,
  };
  return insightReport.parse({
    ...summary,
    state,
    analyzedAt: row?.analyzedAt ? new Date(row.analyzedAt).toISOString() : null,
    proposals: row?.groups ?? [],
  });
}

export function insightService(
  database: Database,
  actor: CurrentUser,
  workspaceId: string,
  projectId: string,
) {
  const { scoped, audit } = tenant(database, actor);
  const scope = { workspaceId, projectId };
  function access(
    mode: "read" | "write",
    action: (tx: Tx) => Promise<InsightReport>,
  ) {
    return scoped(workspaceId, projectId, mode, async (tx, role) => {
      authorize(role, mode === "read" ? "reports.read" : "actions.manage");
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
      return action(tx);
    });
  }
  function refresh() {
    return access("write", async (tx) => {
      await refreshPass(tx, scope);
      return currentInsights(tx, scope);
    });
  }
  function review(
    id: string,
    input: InsightReview,
    guard?: (tx: Tx) => Promise<void>,
  ) {
    return access("write", async (tx) => {
      await guard?.(tx);
      const report = await currentInsights(tx, scope);
      const group = required(report.proposals.find((p) => p.id === id));
      const hidden =
        group.status === "dismissed" || group.status === "duplicate";
      if (
        group.status === "accepted" ||
        group.revision !== input.revision ||
        hidden !== (input.action === "reopen")
      )
        throw new WorkspaceError(409, "INSIGHT_CHANGED");
      if (input.action === "duplicate") {
        const target = report.proposals.find((p) => p.id === input.duplicateOf);
        if (
          !target ||
          target.id === id ||
          target.status === "duplicate" ||
          target.status === "accepted" ||
          target.status === "dismissed" ||
          report.proposals.some((p) => p.duplicateOf === id)
        )
          throw new WorkspaceError(400, "INVALID_INPUT");
      }
      const status = {
        dismiss: "dismissed",
        duplicate: "duplicate",
        reopen: "reopened",
      } as const;
      const decision = status[input.action];
      const update = await tx
        .update(proposals)
        .set({
          status: decision,
          duplicateOf: input.duplicateOf ?? null,
          revision: group.revision + 1,
        })
        .where(
          and(
            matches(scope, proposals),
            eq(proposals.id, id),
            eq(proposals.revision, input.revision),
          ),
        );
      if (update.rowCount !== 1)
        throw new WorkspaceError(409, "INSIGHT_CHANGED");
      await audit(
        tx,
        workspaceId,
        projectId,
        "insight.review",
        [decision, group.title, id, input.duplicateOf]
          .filter(Boolean)
          .join(" · "),
      );
      return currentInsights(tx, scope);
    });
  }
  return {
    report: () => access("read", (tx) => currentInsights(tx, scope)),
    refresh,
    review,
  };
}
