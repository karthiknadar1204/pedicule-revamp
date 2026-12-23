CREATE TABLE "search_inspections" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"link_id" uuid NOT NULL,
	"page" text NOT NULL,
	"verdict" text,
	"coverage" text,
	"last_crawled_at" timestamp with time zone,
	"checked_at" timestamp with time zone NOT NULL,
	"error" text,
	CONSTRAINT "search_inspections_link_id_page_pk" PRIMARY KEY("link_id","page")
);
--> statement-breakpoint
ALTER TABLE "search_inspections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "search_daily" DROP CONSTRAINT "google_search_report";--> statement-breakpoint
ALTER TABLE "property_links" ADD COLUMN "pairs_from" date;--> statement-breakpoint
ALTER TABLE "property_links" ADD COLUMN "pairs_to" date;--> statement-breakpoint
ALTER TABLE "property_links" ADD COLUMN "pairs_limited_through" date;--> statement-breakpoint
ALTER TABLE "search_daily" ADD COLUMN "country" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "search_daily" ADD COLUMN "device" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "sync_cursors" ADD COLUMN "pairs_limited" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "search_inspections" ADD CONSTRAINT "google_inspection_scope" FOREIGN KEY ("workspace_id","project_id","link_id") REFERENCES "public"."property_links"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_links" ADD CONSTRAINT "google_pair_range" CHECK ((pairs_from is null)=(pairs_to is null) and pairs_from<=pairs_to and (service='search' or pairs_from is null) and (pairs_limited_through is null or (pairs_from is not null and pairs_limited_through between pairs_from and pairs_to)));--> statement-breakpoint
ALTER TABLE "search_daily" ADD CONSTRAINT "google_search_report" CHECK (clicks>=0 and impressions>=0 and (report='totals')=(key='') and (
        (report in ('totals','pages','queries') and source='' and country='' and device='') or
        (report='pairs' and source<>'' and country ~ '^[a-z]{3}$' and device ~ '^[A-Z]+$')
      ));
--> statement-breakpoint
CREATE POLICY inspection_read ON search_inspections FOR SELECT TO pedicule_runtime
  USING (pedicule.assigned(workspace_id,project_id));
--> statement-breakpoint
GRANT SELECT ON search_inspections TO pedicule_runtime;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.claim_google(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  c public.sync_cursors;
  g public.google_grants;
  l public.property_links;
  today date;
  inspections jsonb := '{}';
BEGIN
  SELECT * INTO l FROM public.property_links WHERE id=target AND unlinked_at IS NULL FOR SHARE SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO g FROM public.google_grants WHERE id=l.grant_id FOR SHARE SKIP LOCKED;
  IF NOT FOUND OR pedicule.google_link_error(target) IS NOT NULL THEN RETURN NULL; END IF;
  SELECT * INTO c FROM public.sync_cursors WHERE link_id=target AND next_at<=now() FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF c.report IS NULL THEN
    today := (now() AT TIME ZONE (l.property->>'timeZone'))::date;
    IF l.service='search' AND (l.pairs_from IS NULL OR l.pairs_from>today-58) THEN
      c.date_from := least(l.date_to-3,today-58);
      c.date_to := least(c.date_from+57,today-1);
    ELSE
      c.date_from := CASE WHEN l.date_to IS NULL THEN today-30 ELSE least(l.date_to-3,today-5) END;
      c.date_to := least(c.date_from+29,today-1);
    END IF;
    c.report := CASE WHEN l.service='search' THEN 'totals' ELSE 'sessions' END;
  END IF;
  UPDATE public.sync_cursors SET lease=gen_random_uuid(), status='syncing', error=NULL,
    next_at=now()+interval '2 minutes', date_from=c.date_from, date_to=c.date_to, report=c.report
    WHERE link_id=target RETURNING * INTO c;
  IF c.report='pairs' AND c.next_offset=0 THEN
    WITH crawl AS (
      SELECT sc.task_id FROM public.site_crawls sc
      JOIN public.site_profiles s USING(workspace_id,project_id)
      JOIN public.tasks t ON t.id=sc.task_id
      WHERE sc.workspace_id=l.workspace_id AND sc.project_id=l.project_id AND t.status='completed'
        AND sc.checkpoint->>'url'=s.url AND sc.checkpoint->'exclusions'=s.exclusions
      ORDER BY sc.created_at DESC LIMIT 1
    ), candidates AS (
      SELECT p.url AS page,0 AS impressions
      FROM public.site_crawl_pages p JOIN crawl USING(task_id)
      WHERE p.workspace_id=l.workspace_id AND p.project_id=l.project_id
      UNION ALL
      SELECT d.key,d.impressions FROM public.search_daily d
      WHERE d.link_id=target AND d.report='pages' AND d.date BETWEEN c.date_to-57 AND c.date_to
        AND d.published=(d.date<c.date_from)
    ), eligible AS (
      SELECT a.page FROM candidates a
      LEFT JOIN public.search_inspections i ON i.link_id=target AND i.page=a.page
      WHERE octet_length(a.page)<=2048 AND a.page ~ '^https?://'
        AND (i.checked_at IS NULL OR i.checked_at<=now()-CASE
          WHEN i.error IS NULL THEN interval '7 days' ELSE interval '1 day' END)
      GROUP BY a.page,i.checked_at
      ORDER BY i.checked_at NULLS FIRST,sum(a.impressions) DESC,a.page LIMIT 8
    )
    SELECT jsonb_build_object('inspectionPages',coalesce(jsonb_agg(page),'[]'::jsonb))
      INTO inspections FROM eligible;
  END IF;
  RETURN jsonb_build_object(
    'linkId',target,'lease',c.lease,
    'request',jsonb_build_object('property',l.property,'report',c.report,'from',c.date_from,'to',c.date_to,'offset',c.next_offset)||inspections,
    'grant',jsonb_build_object('id',g.id,'workspaceId',g.workspace_id,'ownerId',g.owner_id,'subject',g.subject,'email',g.email,
      'services',g.services,'scopes',g.scopes,'sealed',g.sealed,'expiresAt',g.expires_at,'revision',g.revision)
  );
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.complete_google(target uuid,token uuid,batch jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  c public.sync_cursors;
  l public.property_links;
  next_pos integer := (batch->>'next')::integer;
  next_report text;
  is_limited boolean;
  limited_through date;
BEGIN
  PERFORM FROM public.google_grants g JOIN public.property_links p ON p.grant_id=g.id
    WHERE p.id=target AND p.unlinked_at IS NULL FOR SHARE OF g;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO l FROM public.property_links WHERE id=target AND unlinked_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO c FROM public.sync_cursors WHERE link_id=target AND lease=token AND next_at>now() FOR UPDATE;
  IF NOT FOUND OR pedicule.google_link_error(target) IS NOT NULL THEN RETURN false; END IF;
  IF next_pos<=c.next_offset OR jsonb_typeof(batch->'rows') IS DISTINCT FROM 'array'
    OR EXISTS (SELECT FROM jsonb_to_recordset(batch->'rows') AS r(date date)
               WHERE r.date IS NULL OR r.date NOT BETWEEN c.date_from AND c.date_to)
  THEN RAISE EXCEPTION 'Invalid Google report page'; END IF;
  IF l.service='search' THEN
    INSERT INTO public.search_daily(workspace_id,project_id,link_id,date,report,key,source,country,device,dimension,clicks,impressions,position)
      SELECT l.workspace_id,l.project_id,target,r.date,c.report,r.key,r.source,coalesce(r.country,''),coalesce(r.device,''),
        encode(sha256(convert_to(jsonb_build_array(r.key,r.source,r.country,r.device)::text,'UTF8')),'hex'),
        r.clicks,r.impressions,r.position
      FROM jsonb_to_recordset(batch->'rows') AS r(date date,key text,source text,country text,device text,
        clicks bigint,impressions bigint,"position" double precision)
      ON CONFLICT(link_id,published,date,report,dimension) DO UPDATE SET
        clicks=excluded.clicks, impressions=excluded.impressions,position=excluded.position;
    IF c.report='pairs' AND c.next_offset=0 AND batch ? 'inspections' THEN
      INSERT INTO public.search_inspections AS i(workspace_id,project_id,link_id,page,verdict,coverage,last_crawled_at,checked_at,error)
        SELECT DISTINCT ON (r.page) l.workspace_id,l.project_id,target,r.page,r.verdict,r.coverage,r."lastCrawledAt",r."checkedAt",r.error
        FROM jsonb_to_recordset(batch->'inspections') AS r(page text,verdict text,coverage text,
          "lastCrawledAt" timestamptz,"checkedAt" timestamptz,error text)
        WHERE octet_length(r.page)<=2048 AND r."checkedAt" IS NOT NULL
        ORDER BY r.page,r."checkedAt" DESC LIMIT 8
        ON CONFLICT(link_id,page) DO UPDATE SET verdict=excluded.verdict,coverage=excluded.coverage,
          last_crawled_at=excluded.last_crawled_at,checked_at=excluded.checked_at,error=excluded.error
          WHERE i.checked_at<excluded.checked_at;
    END IF;
  ELSE
    INSERT INTO public.analytics_daily(workspace_id,project_id,link_id,date,report,key,source,dimension,sessions,key_events,signups,purchases)
      SELECT l.workspace_id,l.project_id,target,r.date,c.report,r.key,r.source,
        encode(sha256(convert_to(jsonb_build_array(r.key,r.source)::text,'UTF8')),'hex'),
        r.sessions,r."keyEvents",r.signups,r.purchases
      FROM jsonb_to_recordset(batch->'rows') AS r(date date,key text,source text,sessions bigint,"keyEvents" double precision,signups double precision,purchases double precision)
      ON CONFLICT(link_id,published,date,report,dimension) DO UPDATE SET
        sessions=excluded.sessions,key_events=excluded.key_events,signups=excluded.signups,purchases=excluded.purchases;
  END IF;
  IF c.report='pairs' THEN
    c.pairs_limited := c.pairs_limited OR (batch->>'limited')::boolean;
  ELSE
    c.limited := c.limited OR (batch->>'limited')::boolean;
  END IF;
  next_report := CASE WHEN next_pos IS NOT NULL THEN c.report
    WHEN c.report='totals' THEN 'pages' WHEN c.report='pages' THEN 'queries'
    WHEN c.report='queries' THEN 'pairs' WHEN c.report='sessions' THEN 'events' END;
  IF next_report IS NOT NULL THEN
    UPDATE public.sync_cursors SET status='queued',lease=NULL,next_at=now(),attempts=0,
      report=next_report,next_offset=coalesce(next_pos,0),limited=c.limited,pairs_limited=c.pairs_limited WHERE link_id=target;
    RETURN true;
  END IF;
  IF l.service='search' THEN
    SELECT coalesce(bool_or(report<>'pairs'),false),max(date) FILTER (WHERE report='pairs')
      INTO is_limited,limited_through
      FROM (SELECT date,report FROM public.search_daily WHERE link_id=target AND NOT published
            GROUP BY date,report HAVING count(*)>=50000) capped;
    c.limited := c.limited OR is_limited;
    IF c.pairs_limited THEN limited_through := c.date_to; END IF;
    IF l.pairs_limited_through<c.date_from THEN
      limited_through := greatest(limited_through,l.pairs_limited_through);
    END IF;
    DELETE FROM public.search_daily WHERE link_id=target AND published AND date BETWEEN c.date_from AND c.date_to;
    UPDATE public.search_daily SET published=true WHERE link_id=target AND NOT published;
  ELSE
    DELETE FROM public.analytics_daily WHERE link_id=target AND published AND date BETWEEN c.date_from AND c.date_to;
    UPDATE public.analytics_daily SET published=true WHERE link_id=target AND NOT published;
  END IF;
  UPDATE public.property_links SET date_from=least(date_from,c.date_from),date_to=greatest(date_to,c.date_to),
    pairs_from=CASE WHEN service='search' THEN least(pairs_from,c.date_from) END,
    pairs_to=CASE WHEN service='search' THEN greatest(pairs_to,c.date_to) END,
    pairs_limited_through=limited_through,
    synced_at=now(),limited=c.limited OR (limited AND date_from<c.date_from) WHERE id=target;
  UPDATE public.sync_cursors SET lease=NULL,attempts=0,date_from=NULL,date_to=NULL,report=NULL,next_offset=0,
    limited=false,pairs_limited=false,status='ready',next_at=CASE
      WHEN c.date_to<(now() AT TIME ZONE (l.property->>'timeZone'))::date-1
        OR (l.service='search' AND l.pairs_from IS NULL AND c.date_to-c.date_from<57)
      THEN now() ELSE now()+interval '1 day' END WHERE link_id=target;
  RETURN true;
END $$;
