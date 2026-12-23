import {
  type ContentBrief,
  type InsightEvidence,
  type OpportunityQuestion,
  proposal,
} from "@repo/contracts";
import { and, eq, sql } from "drizzle-orm";
import { assignees } from "./action-report";
import { actions } from "./action-schema";
import { activeContentAction } from "./content-authorization";
import { insightPeriod } from "./detect-insights";
import { proposals } from "./insight-schema";
import { saveContentProposal } from "./insights";
import { matches, type ProviderScope } from "./provider-targets";
import { required, WorkspaceError, type Tx } from "./tenant";

async function questions(
  tx: Tx,
  scope: ProviderScope,
  list: OpportunityQuestion[],
  timeZone: string,
): Promise<InsightEvidence[]> {
  if (!list.length) return [];
  const refs = list.flatMap((q) =>
    (q.observationIds.length ? q.observationIds : [null]).map(
      (observation) => ({ id: q.id, observation }),
    ),
  );
  const { rows } = await tx.execute<{ data: InsightEvidence }>(sql`
    select jsonb_strip_nulls(jsonb_build_object(
      'kind',case when o.id is null then 'question' else 'answer' end,
      'label',concat_ws(' · ',o.target,r.data->>'text'),
      'date',(coalesce(c.created_at, now()) at time zone ${timeZone})::date,
      'market',o.market,'promptId',p.id,'revision',p.revision,
      'observationId',o.id,'answerId',a.id
    )) as data
    from jsonb_to_recordset(${JSON.stringify(refs)}::jsonb) as j(id uuid,observation uuid)
    join prompts p on (p.workspace_id,p.project_id,p.id)=(${scope.workspaceId},${scope.projectId},j.id)
    join prompt_revisions r on (r.workspace_id,r.project_id,r.prompt_id,r.revision)=(p.workspace_id,p.project_id,p.id,p.revision)
    left join observations o on (o.workspace_id,o.project_id,o.prompt_id,o.revision,o.id)=(p.workspace_id,p.project_id,p.id,p.revision,j.observation)
    left join checks c on c.id=o.check_id
    left join answers a on a.check_id=c.id
    where j.observation is null or a.id is not null
    order by c.created_at desc,p.id,o.id`);
  if (rows.length !== refs.length)
    throw new WorkspaceError(409, "ACTION_CHANGED");
  return rows.map((row) => row.data);
}

export async function createContentAction(
  tx: Tx,
  scope: ProviderScope,
  ownerId: string,
  brief: ContentBrief,
): Promise<string> {
  if (
    brief.workspaceId !== scope.workspaceId ||
    brief.projectId !== scope.projectId
  )
    throw new WorkspaceError(404, "NOT_FOUND");
  const { topic, destination, policy, context, country, measurement } = brief;
  if (topic.action === "gap" || topic.action === "defer")
    throw new WorkspaceError(409, "ACTION_STATE");
  const owner = required(
    (await assignees(tx, scope)).find((member) => member.id === ownerId),
  );
  const { from, to, timeZone } = await insightPeriod(tx, scope);
  const evidence = await questions(tx, scope, topic.questions, timeZone);
  for (const page of topic.pages)
    evidence.push({
      kind: "page",
      url: page.url,
      label: page.evidence || page.title,
      date: context.crawledAt?.slice(0, 10) ?? to,
    });
  for (const row of topic.search)
    evidence.push({
      kind: "search",
      url: row.page,
      market: country,
      date: context.searchThrough ?? to,
      label: `${row.query} · ${row.impressions} impressions · ${row.clicks} clicks`,
    });
  for (const row of topic.keywords) {
    if (row.volume === null && row.difficulty === null && row.position === null)
      continue;
    evidence.push({
      kind: "keyword",
      market: country,
      date: (row.checkedAt ?? context.researchedAt)?.slice(0, 10) ?? to,
      label: [
        row.keyword,
        row.volume === null ? null : `${row.volume} searches per month`,
        row.difficulty === null ? null : `Difficulty ${row.difficulty}`,
        row.position === null ? null : `Rank ${row.position}`,
      ]
        .filter(Boolean)
        .join(" · "),
    });
  }
  const { title, reason, action, score } = topic;
  const body = proposal.parse(
    await saveContentProposal(tx, scope, {
      key: "content:" + brief.id,
      title,
      level: "action",
      priority: score,
      destination,
      reasons: [
        reason,
        `Brief preparation for ${policy.repository} · Policy v${policy.version}`,
      ],
      findings: [
        {
          rule: "seo_content",
          version: 1,
          level: "action",
          title,
          reason,
          action,
          destination,
          from,
          to,
          need: title,
          missing: [],
          productId: null,
          verification: topic.nextStep,
          evidence,
          severity: score >= 60 ? 3 : score >= 30 ? 2 : 1,
          businessValue: topic.factors.some(
            (f) => f.label === "Buying intent" && f.points > 0,
          )
            ? 3
            : 2,
          numerator: topic.questions.reduce((n, q) => n + q.misses, 0),
          denominator: topic.questions.reduce((n, q) => n + q.answers, 0),
        },
      ],
    }),
  );
  const [saved] = await tx
    .insert(actions)
    .values({
      ...scope,
      proposalId: body.id,
      acceptedBy: "Content automation",
      ownerId,
      ownerName: owner.name,
      plan: {
        proposal: body,
        scope: topic.nextStep.slice(0, 500),
        criteria: measurement.slice(0, 500),
        timeZone,
        windowDays: 28,
        promptIds: topic.questions.map((q) => q.id),
        pages: destination ? [destination] : [],
      },
    })
    .returning({ id: actions.id });
  return required(saved).id;
}

export async function updateContentAction(
  tx: Tx,
  scope: ProviderScope,
  actionId: string,
  op: "pause" | "resume" | "dismiss",
): Promise<void> {
  if (op === "resume" && !(await activeContentAction(tx, scope, actionId)))
    throw new WorkspaceError(409, "ACTION_STATE");
  const status = {
    pause: "paused",
    resume: "accepted",
    dismiss: "returned",
  } as const;
  const [row] = await tx
    .update(actions)
    .set({
      status: status[op],
      revision: sql`revision+1`,
      ...(op === "dismiss" ? { inspection: null } : {}),
    })
    .where(
      and(
        matches(scope, actions),
        eq(actions.id, actionId),
        sql`plan->'proposal'->>'key' like 'content:%'`,
        op === "dismiss"
          ? sql`status in ('accepted','paused')`
          : eq(actions.status, op === "pause" ? "accepted" : "paused"),
        sql`not exists(select from deployments d where d.action_id=${actionId})`,
      ),
    )
    .returning({ proposalId: actions.proposalId });
  if (!row) throw new WorkspaceError(409, "ACTION_STATE");
  if (op !== "dismiss") return;
  const result = await tx
    .update(proposals)
    .set({ status: "dismissed", revision: sql`revision+1` })
    .where(
      and(
        matches(scope, proposals),
        eq(proposals.id, row.proposalId),
        eq(proposals.status, "accepted"),
      ),
    );
  if (result.rowCount !== 1) throw new WorkspaceError(409, "ACTION_CHANGED");
}
