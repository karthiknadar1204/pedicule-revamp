import { type ContentBrief } from "@repo/contracts";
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
import { briefProgress, progress } from "./queue-progress";
import { opportunityData, discoveryInputs } from "./opportunities";
import { matches, type ProviderScope } from "./provider-targets";
import { required, setScope, type Tx } from "./tenant";

export async function getDiscovery(tx: Tx, scope: ProviderScope) {
  const country = await market(tx, scope);
  const {
    report: { topics },
    pages,
  } = await discoveryInputs(tx, { ...scope, country });
  return { country, topics, pages };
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
  const existing = await tx.execute<{
    topic: string;
    position: number;
    phase: string | null;
    googleOnly: boolean;
    title: string;
  }>(sql`
   select b.topic_id as topic,b.position,${progress} as phase,
    b.data#>>'{topic,title}' as title,
    b.data#>>'{topic,action}'='create' and jsonb_array_length(b.data#>'{topic,search}')>0
      and not exists (select from jsonb_array_elements(b.data#>'{topic,keywords}') k where k->>'volume' is not null)
      as "googleOnly"
   ${briefProgress}
   where b.workspace_id=${w} and b.project_id=${p} and b.grant_id=${grantId}`);
  let room =
    6 -
    existing.rows.filter(
      ({ phase }) =>
        phase &&
        ["queued", "researching", "planned", "writing"].includes(phase),
    ).length;
  let otherRoom =
    6 - existing.rows.filter((row) => row.phase === "other").length;
  if (room <= 0 && otherRoom <= 0) return 0;
  const country = await market(tx, scope);
  const {
    report: { topics, ...context },
    pages,
  } = await opportunityData(tx, { ...scope, country });
  const seen = new Set(existing.rows.map((r) => r.topic));
  let googleRoom =
    Math.floor((existing.rows.length + 6) / 2) -
    existing.rows.filter((row) => row.googleOnly).length;
  const titles = new Set(
    existing.rows.map((row) => row.title.trim().toLowerCase()),
  );
  const selections = topics
    .filter((t) => {
      const title = t.title.trim().toLowerCase();
      if (
        seen.has(t.id) ||
        titles.has(title) ||
        t.action === "gap" ||
        t.action === "defer"
      )
        return false;
      if (["create", "improve", "refresh"].includes(t.action)) {
        if (room <= 0) return false;
        if (
          t.action === "create" &&
          t.search.length &&
          !t.keywords.some((k) => k.volume !== null)
        ) {
          if (googleRoom <= 0) return false;
          googleRoom--;
        }
        room--;
      } else {
        if (otherRoom <= 0) return false;
        otherRoom--;
      }
      titles.add(title);
      return true;
    })
    .slice(0, 6);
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
  let position = existing.rows.reduce((n, r) => Math.max(n, r.position), 0);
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
          sql`select 1 from content_intelligence where grant_id=${grantId} and stopped_at is null and research->>'phase' in ('discovery','measuring','evaluating','blocked')`,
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
