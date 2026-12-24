import { pageKey } from "./opportunity-matching";
import { prioritize, queueCapacity } from "./idea-queue";
import { editorial } from "./idea-inventory";
import {
  alreadyCovered,
  alreadyRanks,
  demandSource,
  pageSubjects,
  pageTypeOf,
  primaryTerm,
} from "./idea-rules";
import { applyDiscovery, readDiscovery } from "./discovery";
import { authority } from "./keyword-authority";
export { queueCapacity } from "./idea-queue";
import {
  externalEvidence,
  type ContentBrief,
  type Opportunity,
} from "@repo/contracts";
import { and, eq, sql } from "drizzle-orm";
import { market } from "./research-market";
import { assignees } from "./action-report";
import { contentBriefs } from "./brief-schema";
import { createContentAction } from "./content-action";
import { contentAuthorization } from "./content-authorization";
import { buildContentBrief } from "./content-brief";
import { contentConnections } from "./content-schema";
import { insightPeriod } from "./detect-insights";
import type { Database } from "./index";
import { discoveryInputs, qualifiedIdeas } from "./opportunities";
import { matches, type ProviderScope } from "./provider-targets";
import { required, setScope, type Tx } from "./tenant";

export async function getDiscovery(tx: Tx, scope: ProviderScope) {
  const country = await market(tx, scope);
  const {
    report: { topics, rating },
    pages,
  } = await discoveryInputs(tx, { ...scope, country }, null);
  return { country, topics, pages, rating };
}

export async function researchInventory(
  tx: Tx,
  scope: ProviderScope,
  grantId: string,
) {
  const queue = await queueCapacity(tx, scope, grantId);
  const { inventory } = await qualifiedIdeas(
    tx,
    { ...scope, country: queue.country },
    queue,
    false,
  );
  return { ...inventory, indexed: queue.indexed };
}

export async function currentBriefFilter(
  tx: Tx,
  scope: ProviderScope,
  grantId: string,
) {
  const country = await market(tx, scope);
  const { report, pages, truncated } = await discoveryInputs(
    tx,
    { ...scope, country },
    null,
  );
  const review = await readDiscovery(tx, { ...scope, country });
  const thresholds = {
    minVolume: 10,
    maxDifficulty: authority(report.rating) + 5,
  };
  const assessed = review
    ? applyDiscovery({ ...report, thresholds }, pages, truncated, review)
    : report.topics;
  const choices = new Map(assessed.filter(editorial).map((t) => [t.id, t]));
  const subjects = pageSubjects(pages);
  const { rows } = await tx.execute<{
    brief: string;
    title: string;
    slug: string;
  }>(sql`
    select distinct b.id brief,d.data#>>'{article,title}' as title,replace(d.data#>>'{article,slug}','-',' ') as slug
    from article_revisions d join content_briefs b on b.id=d.brief_id
    where b.workspace_id=${scope.workspaceId} and b.project_id=${scope.projectId} and b.grant_id=${grantId}`);
  return (
    brief: Pick<ContentBrief, "topic" | "id" | "country" | "research">,
  ) => {
    if (
      brief.research &&
      !externalEvidence(brief.research, report.domain).ready
    )
      return false;
    const { topic, id } = brief;
    if (
      brief.country !== country ||
      review === "pending" ||
      (!review && topic.assessment)
    )
      return false;
    const choice = choices.get(topic.id);
    if (
      !choice ||
      choice.action !== topic.action ||
      primaryTerm(choice) !== primaryTerm(topic) ||
      !demandSource(choice, thresholds) ||
      pageTypeOf(primaryTerm(topic)) === "self-promo"
    )
      return false;
    if (topic.action === "create") {
      const text = primaryTerm(topic);
      return (
        !truncated &&
        !alreadyRanks(text, choice.search) &&
        !choice.keywords.some((k) => k.position !== null && k.position <= 10) &&
        !alreadyCovered(text, [
          ...subjects,
          ...rows
            .filter((r) => r.brief !== id)
            .flatMap((r) => [r.title, r.slug])
            .filter(Boolean),
        ])
      );
    }
    return (
      !!topic.pages[0] &&
      !!choice.pages[0] &&
      pageKey(topic.pages[0].url) === pageKey(choice.pages[0].url)
    );
  };
}

export async function selectEvidenceBrief(
  tx: Tx,
  scope: ProviderScope,
  grantId: string,
  excluded: readonly string[],
) {
  const country = await market(tx, scope);
  const eligible = await currentBriefFilter(tx, scope, grantId);
  const { rows } = await tx.execute<{
    id: string;
    topic: Opportunity;
    position: number;
    manual: boolean;
  }>(sql`
    select b.id,b.position,b.manually_ordered as manual,b.data->'topic' as topic
    from content_briefs b join actions a on a.id=b.action_id
      left join brief_research r on r.brief_id=b.id
    where (b.workspace_id,b.project_id,b.grant_id)=(${scope.workspaceId},${scope.projectId},${grantId})
      and b.data->>'country'=${country} and a.status='accepted'
      and b.data#>>'{topic,action}' in ('create','improve','refresh')
      and not exists(select from article_revisions d where d.brief_id=b.id)
      and not exists(select from writing_runs j where j.brief_id=b.id and j.status in ('planned','sending','batch','uncertain'))
      and not coalesce(r.sheet->>'status'='ready' and jsonb_typeof(r.sheet#>'{details,plan}')='object' and (r.sheet->>'expiresAt')::timestamptz>now(),false)
    order by b.position,b.id`);
  const candidates = rows.filter(
    ({ id, topic }) =>
      !excluded.includes(id) && eligible({ id, topic, country }),
  );
  const [next] = await prioritize(tx, grantId, candidates);
  return next?.id ?? null;
}

export async function fill(
  tx: Tx,
  scope: ProviderScope,
  grantId: string,
  ownerId: string,
) {
  const { workspaceId: w, projectId: p } = scope;
  const grant = await contentAuthorization(tx, scope);
  const repo = grant.repository;
  if (
    !grant.active ||
    grant.grantId !== grantId ||
    !repo ||
    !grant.authorizedAt
  )
    return 0;
  const state = await tx.execute<{ paused: boolean; pendingOnly: boolean }>(sql`
    select pedicule.research_paused(c.launch_id) as paused,
      exists(select from content_intelligence i where i.grant_id=c.launch_id and i.stopped_at is null and
             (i.research->>'phase'='blocked' or i.error is not null)) as "pendingOnly"
    from content_connections c where c.workspace_id=${w} and c.project_id=${p} and c.launch_id=${grantId}
    for update`);
  const current = state.rows[0];
  if (!current || current.paused) return 0;
  const queue = await queueCapacity(tx, scope, grantId);
  const {
    report: { topics, ...context },
    pages,
    inventory: { selected: selections, backlog },
  } = await qualifiedIdeas(
    tx,
    { ...scope, country: queue.country },
    queue,
    current.pendingOnly,
  );
  if (JSON.stringify(backlog) !== JSON.stringify(queue.backlog)) {
    await tx.execute(sql`update content_connections set idea_backlog=${JSON.stringify(backlog)}::jsonb
      where workspace_id=${w} and project_id=${p} and launch_id=${grantId}`);
  }
  if (!selections.length) return 0;
  const { rows } = await tx.execute<{ id: string; name: string }>(sql`
   select p.id,b.name from prompts p join prompt_revisions r on (r.prompt_id,r.revision)=(p.id,p.revision)
   join buyers b on b.id=r.buyer_id where p.workspace_id=${w} and p.project_id=${p}`);
  const buyers = new Map(rows.map((r) => [r.id, r.name]));
  const owner = required(
    (await assignees(tx, scope)).find((person) => person.id === ownerId),
  );
  const policy: ContentBrief["policy"] = {
    grantId,
    authorizedBy: owner.name,
    authorizedAt: new Date(grant.authorizedAt).toISOString(),
    repository: repo.fullName,
    repositoryId: repo.repositoryId,
    branch: repo.branch,
    sha: repo.sha,
    permission: "briefs_only",
    version: 1,
  };
  const period = await insightPeriod(tx, scope);
  let position = queue.rows.reduce((n, r) => Math.max(n, r.position), 0);
  for (const topic of selections) {
    const brief = buildContentBrief(
      { ...scope, ...period, policy, context, pages, buyers },
      topic,
    );
    const actionId = await createContentAction(tx, scope, ownerId, brief);
    await tx.insert(contentBriefs).values({
      ...scope,
      id: brief.id,
      grantId,
      position: ++position,
      topicId: topic.id,
      actionId,
      createdAt: new Date(brief.createdAt),
      data: brief,
    });
  }
  return selections.length;
}

export async function replenishContent(
  database: Database,
  grantId: string,
): Promise<number> {
  const result = await database.db.transaction(async (tx) => {
    const { rows } = await tx.execute<ProviderScope & { ownerId: string }>(sql`
    select workspace_id as "workspaceId",project_id as "projectId",requester_id as "ownerId" from pedicule.claim_content(${grantId})`);
    if (!rows[0]) return 0;
    const { workspaceId, projectId, ownerId } = rows[0];
    const scope = { workspaceId, projectId };
    await setScope(tx, ownerId, workspaceId, projectId, "");
    try {
      return await tx.transaction(async (inner) => {
        const busy = await inner.execute(
          sql`select 1 from content_intelligence where grant_id=${grantId} and stopped_at is null and error is null and research->>'phase' in ('discovery','measuring','evaluating','evidence')`,
        );
        const count = busy.rowCount
          ? 0
          : await fill(inner, scope, grantId, ownerId);
        await inner
          .update(contentConnections)
          .set({ queueDueAt: sql`now()+interval '20 hours'` })
          .where(
            and(
              matches(scope, contentConnections),
              eq(contentConnections.launchId, grantId),
            ),
          );
        return count;
      });
    } catch (error) {
      return { error };
    }
  });
  if (typeof result !== "number") throw result.error;
  return result;
}

export async function dispatchContent(database: Database) {
  const { rows } = await database.db.execute<{ id: string }>(
    sql`select pedicule.due_content() as id`,
  );
  const results = await Promise.allSettled(
    rows.map((row) => replenishContent(database, row.id)),
  );
  const failed = results.find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
}
