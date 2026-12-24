import { sql } from "drizzle-orm";

export const progress = sql`case
  when a.status <> 'accepted' then null
  when b.data#>>'{topic,action}' not in ('create','refresh','improve') then 'other'
  when r.sheet->>'status'='insufficient' then 'blocked'
  when d.revision is not null then coalesce(d.review->>'status','verifying')
  when j.status in ('failed','uncertain','stopped') then 'blocked'
  when j.status in ('planned','sending','batch') then 'writing'
  when r.sheet->>'status'='ready' and (r.sheet->>'expiresAt')::timestamptz>now() then
    case when jsonb_typeof(r.sheet#>'{details,plan}')='object' then 'planned' else 'awaiting plan' end
  when r.brief_id is not null then 'researching'
  else 'queued' end`;

export const briefProgress = sql`
    from content_briefs b join actions a on b.action_id=a.id
    left join brief_research r on r.brief_id=b.id
    left join lateral (select revision,review from article_revisions where brief_id=b.id order by revision desc limit 1) d on true
    left join lateral (select status from writing_runs where brief_id=b.id order by created_at desc,id desc limit 1) j on true`;
