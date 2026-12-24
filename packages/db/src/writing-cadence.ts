import { sql } from "drizzle-orm";
import type { ProviderScope } from "./provider-targets";
import { required, type Tx } from "./tenant";

const day = 86_400_000;
const midnight = (time: number) => Math.floor(time / day) * day;

export type IndexHistory = {
  gscConnected: boolean;
  articles: { publishedAt: string; indexedAt: string | null }[];
};

function indexRate(
  articles: IndexHistory["articles"],
  days: number,
  now: Date,
) {
  const cutoff = now.getTime() - days * day;
  const mature = articles.filter((a) => Date.parse(a.publishedAt) <= cutoff);
  const indexed = mature.filter((a) => a.indexedAt).length;
  return {
    count: mature.length,
    indexed,
    ratio: indexed / Math.max(1, mature.length),
  };
}

export function lowIndexReason(articles: IndexHistory["articles"], now: Date) {
  const older = indexRate(articles, 56, now);
  return older.count >= 6 && older.ratio < 0.4
    ? `Google has indexed ${older.indexed} of ${older.count} articles published at least eight weeks ago. Check indexing before resuming.`
    : null;
}

export function writingLimit(
  { gscConnected, articles }: IndexHistory,
  weekly: number,
  startedAt: string | null,
  now: Date,
) {
  const cap = (stage: string, quota: number, reason: string | null) => ({
    stage,
    quota: Math.max(0, Math.min(weekly, quota)),
    reason,
  });
  const full = cap("full", weekly, null);
  if (weekly <= 0) return full;
  if (!gscConnected)
    return cap("no-gsc", 1, "Waiting for recent Search Console data.");
  const pause = lowIndexReason(articles, now);
  if (pause) return cap("pause", 0, pause);
  const recent = indexRate(articles, 28, now);
  if (recent.count >= 6 && recent.ratio < 0.4)
    return cap(
      "brake",
      1,
      "Google has indexed fewer than 40% of articles at least four weeks old.",
    );
  const age = startedAt ? now.getTime() - Date.parse(startedAt) : 0;
  if (age < 28 * day)
    return cap("ramp-1", 1, "The site is in its first four weeks.");
  if (age < 56 * day)
    return cap("ramp-2", 2, "The site is in weeks five through eight.");
  const established = indexRate(articles, 14, now);
  if (established.count < 3 || established.ratio < 0.6)
    return cap(
      "awaiting-index",
      2,
      "Higher frequency requires three articles at least two weeks old and 60% indexed.",
    );
  return full;
}

export function writingWindow(
  now: Date,
  quota: number,
  count: number,
  lastStart: Date | null,
) {
  if (quota < 1) return { allowed: false, next: null };
  const today = midnight(now.getTime());
  const followingMonday = today + (7 - ((now.getUTCDay() + 6) % 7)) * day;
  const spacing = quota >= 4 ? day : 2 * day;
  const eligible = Math.max(
    count >= quota ? followingMonday : today,
    lastStart ? midnight(lastStart.getTime()) + spacing : today,
  );
  const allowed = eligible <= today;
  const following = Math.max(
    today + spacing,
    count + 1 >= quota ? followingMonday : today,
  );
  return { allowed, next: new Date(allowed ? following : eligible) };
}

export function awaitingReview(count: number) {
  return count >= 3;
}

export async function writingPace(
  tx: Tx,
  { workspaceId: w, projectId: p }: ProviderScope,
  now: Date,
) {
  const monday = new Date(
    midnight(now.getTime()) - ((now.getUTCDay() + 6) % 7) * day,
  );
  const { rows } = await tx.execute<{
    weekly: number;
    startedAt: string;
    connected: boolean;
    articles: IndexHistory["articles"];
    count: number;
    lastStart: string | null;
    retry: string | null;
    reviews: number;
  }>(sql`
    with starts as (
      select r.id, r.status, r.created_at, coalesce(d.created_at,r.created_at) as charged,
        row_number() over(order by r.created_at,r.id)=1 and r.status='failed' as grace
      from writing_grants g join writing_runs r on r.grant_id=g.id
      left join article_revisions d on d.run_id=r.id
      where (g.workspace_id,g.project_id)=(${w},${p})
        and (r.status in ('planned','sending','batch','uncertain','completed')
          or (r.status='failed' and r.spent_micros>0))
    ), usage as (
      select min(created_at) as first,
        count(*) filter (where not grace and charged >= ${monday})::int as count,
        max(charged) filter (where not grace) as last,
        max(created_at) filter (where grace) as retry
      from starts
    )
    select c.articles_per_week as weekly,least(p.created_at,u.first) as "startedAt",
      u.count, u.last as "lastStart", u.retry,
      case when c.require_approval then (
        select count(*)::int from content_briefs b join actions a on a.id=b.action_id
        join brief_research e on e.brief_id=b.id
        cross join lateral (select review, approved_by from article_revisions
          where brief_id=b.id order by revision desc limit 1) d
        where b.grant_id=c.launch_id and a.status='accepted'
          and e.sheet->>'status'='ready' and (e.sheet->>'expiresAt')::timestamptz>now()
          and d.approved_by is null and d.review->>'status'='ready'
      ) else 0 end as reviews,
      exists(select from property_links l join search_daily s on s.link_id=l.id
        where (l.workspace_id,l.project_id)=(${w},${p}) and l.unlinked_at is null
          and l.service='search' and s.published and s.report='totals'
          and s.date >= (now() at time zone 'UTC')::date-14) as connected,
      coalesce((select jsonb_agg(jsonb_build_object('publishedAt',a.published,'indexedAt',a.indexed))
        from (select published,indexed from pedicule.indexed_articles(${w},${p})
          order by published desc,page limit 40) a),'[]') as articles
    from content_connections c join projects p on (p.workspace_id,p.id)=(c.workspace_id,c.project_id)
    cross join usage u where (c.workspace_id,c.project_id)=(${w},${p})`);
  const usage = required(rows[0]);
  const limit = writingLimit(
    { gscConnected: usage.connected, articles: usage.articles },
    usage.weekly,
    usage.startedAt,
    now,
  );
  const slot = writingWindow(
    now,
    limit.quota,
    usage.count,
    usage.lastStart ? new Date(usage.lastStart) : null,
  );
  const grace = usage.retry ? midnight(Date.parse(usage.retry)) + day : null;
  const available = slot.allowed && (!grace || grace <= now.getTime());
  const wake =
    slot.allowed && !available && grace ? new Date(grace) : slot.next;
  return {
    quota: limit.quota,
    reason: limit.reason,
    count: usage.count,
    reviews: usage.reviews,
    awaitingReview: awaitingReview(usage.reviews),
    available,
    nextAt: available ? null : (wake?.toISOString() ?? null),
  };
}
