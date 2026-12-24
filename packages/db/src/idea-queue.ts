import { normalizeTopic, opportunity, type Opportunity } from "@repo/contracts";
import { sql } from "drizzle-orm";
import { capacity, type Entry, type PendingIdea } from "./idea-inventory";
import { demandScore, firstDistinct, primaryTerm } from "./idea-rules";
import { indexedArticleCount } from "./research-health";
import { market } from "./research-market";
import { briefProgress, progress } from "./queue-progress";
import type { ProviderScope } from "./provider-targets";
import { required, type Tx } from "./tenant";

export async function queueCapacity(
  tx: Tx,
  scope: ProviderScope,
  grantId: string,
) {
  const { workspaceId: w, projectId: p } = scope;
  const country = await market(tx, scope);
  const { rows: options } = await tx.execute<{
    ageDays: number;
    weekly: number;
    pending: PendingIdea[];
    subjects: string[];
  }>(sql`
    select floor(extract(epoch from now() - p.created_at)/86400)::int as "ageDays",
      c.articles_per_week as weekly,c.idea_backlog as pending,
      array[s.company, split_part(regexp_replace(s.hostname,'^www[.]',''),'.',1)]
       || array(select name from products where (workspace_id,project_id)=(c.workspace_id,c.project_id))
       || array(select jsonb_array_elements_text(latest.profile->'topics')
         from (select profile from content_intelligence where grant_id=c.launch_id and profile is not null order by created_at desc limit 1) latest) as subjects
    from content_connections c join projects p on (p.workspace_id,p.id)=(c.workspace_id,c.project_id)
      join site_profiles s on (s.workspace_id,s.project_id)=(c.workspace_id,c.project_id)
    where (c.workspace_id,c.project_id,c.launch_id)=(${w},${p},${grantId})`);
  const { ageDays, weekly, pending, subjects } = required(options[0]);
  const backlog = pending.flatMap((item) => {
    if (
      item.grantId !== grantId ||
      item.country !== country ||
      !Number.isFinite(Date.parse(item.addedAt))
    )
      return [];
    const parsed = opportunity.safeParse(item.topic);
    return parsed.success ? [{ ...item, topic: parsed.data }] : [];
  });
  const { rows } = await tx.execute<Entry>(sql`
   select b.topic_id as topic,b.position, case when a.status in ('accepted','paused') and b.data#>>'{topic,action}' in ('improve','refresh') then b.data->>'destination' end as destination,${progress} as phase,
    b.data#>>'{topic,title}' as title,b.created_at as "createdAt",a.status<>'returned' as active,
    coalesce(b.data#>>'{topic,keywords,0,keyword}',b.data#>>'{topic,title}') as keyword,
    coalesce(b.data#>>'{topic,keywords,0,cluster}',b.data#>>'{topic,assessment,pillar}') as cluster,
    array(select distinct unnest(array[v.data#>>'{article,title}',replace(v.data#>>'{article,slug}','-',' ')]) from article_revisions v where v.brief_id=b.id) as "draftTitles",
    jsonb_array_length(b.data#>'{topic,search}')>0
      and not exists (select from jsonb_array_elements(b.data#>'{topic,keywords}') k where k->>'volume' is not null)
      as "googleOnly"
   ${briefProgress}
   where b.workspace_id=${w} and b.project_id=${p} and b.grant_id=${grantId}
   order by b.created_at desc,b.position desc`);
  const words = subjects.flatMap((s) =>
    normalizeTopic(s)
      .split(" ")
      .filter((w) => w.length >= 4),
  );
  return {
    ...capacity(
      rows.map((row) => ({ ...row, createdAt: new Date(row.createdAt) })),
      backlog,
      weekly,
    ),
    grantId,
    country,
    ageDays,
    indexed: await indexedArticleCount(tx, scope),
    subjects: new Set(words),
    now: Date.now(),
  };
}

export type QueueCapacity = Awaited<ReturnType<typeof queueCapacity>>;

export type RankedIdea = {
  manual: boolean;
  position: number;
  volume: number | null;
  difficulty: number | null;
};

export function compareIdeas(a: RankedIdea, b: RankedIdea) {
  return (
    Number(b.manual) - Number(a.manual) ||
    (a.manual
      ? 0
      : demandScore(b.volume, b.difficulty) -
        demandScore(a.volume, a.difficulty)) ||
    a.position - b.position
  );
}

type Pick = {
  topic: Opportunity;
  position: number;
  manual: boolean;
};

export async function prioritize<T extends Pick>(
  tx: Tx,
  grantId: string,
  items: T[],
) {
  if (items.length < 2) return items;
  const { rows } = await tx.execute<{ keyword: string; recent: boolean }>(sql`
    select coalesce(b.data#>>'{topic,keywords,0,keyword}',b.data#>>'{topic,title}') as keyword,
      exists(select from writing_runs r where r.brief_id=b.id and r.created_at >= now() - interval '21 days') as recent
    from content_briefs b join actions a on a.id=b.action_id
    where b.grant_id=${grantId} and a.status<>'returned' and b.data#>>'{topic,action}' in ('create','refresh','improve')
    order by b.created_at desc limit 80`);
  const ordered = items
    .map((item) => ({
      item,
      manual: item.manual,
      position: item.position,
      volume: item.topic.keywords[0]?.volume ?? null,
      difficulty: item.topic.keywords[0]?.difficulty ?? null,
    }))
    .sort(compareIdeas)
    .map(({ item }) => item);
  const index = firstDistinct(
    ordered.map((item) => primaryTerm(item.topic)),
    rows.filter((r) => r.recent).map((r) => r.keyword),
    rows.map((r) => r.keyword),
  );
  return index === 0
    ? ordered
    : [
        ...ordered.slice(index, index + 1),
        ...ordered.slice(0, index),
        ...ordered.slice(index + 1),
      ];
}
