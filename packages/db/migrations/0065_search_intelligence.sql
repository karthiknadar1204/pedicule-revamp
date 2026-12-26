ALTER TABLE "search_daily" DROP CONSTRAINT "google_search_report";--> statement-breakpoint
ALTER TABLE "property_links" ADD COLUMN "pairs_from" date;--> statement-breakpoint
ALTER TABLE "property_links" ADD COLUMN "pairs_to" date;--> statement-breakpoint
ALTER TABLE "property_links" ADD COLUMN "pairs_limited_through" date;--> statement-breakpoint
ALTER TABLE "search_daily" ADD COLUMN "country" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "search_daily" ADD COLUMN "device" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "search_daily" ADD COLUMN "provisional" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "sync_cursors" ADD COLUMN "pairs_limited" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "property_links" ADD CONSTRAINT "google_pair_range" CHECK ((pairs_from is null)=(pairs_to is null) and pairs_from<=pairs_to and (service='search' or pairs_from is null) and (pairs_limited_through is null or (pairs_from is not null and pairs_limited_through between pairs_from and pairs_to)));--> statement-breakpoint
ALTER TABLE "search_daily" ADD CONSTRAINT "google_search_report" CHECK (clicks>=0 and impressions>=0 and (report='totals')=(key='') and (
        (report in ('totals','pages','queries') and source='' and country='' and device='') or
        (report='hours' and source='' and country='' and device='' and key ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:00:00[+-][0-9]{2}:[0-9]{2}$' and left(key,10)=to_char(date,'YYYY-MM-DD')) or
        (report='pairs' and source<>'' and country ~ '^[a-z]{3}$' and device ~ '^[A-Z]+$')
      ));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.claim_google(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  c public.sync_cursors;
  g public.google_grants;
  l public.property_links;
  today date;
BEGIN
  SELECT * INTO l FROM public.property_links WHERE id=target AND unlinked_at IS NULL FOR SHARE SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO g FROM public.google_grants WHERE id=l.grant_id FOR SHARE SKIP LOCKED;
  IF NOT FOUND OR pedicule.google_link_error(target) IS NOT NULL THEN RETURN NULL; END IF;
  SELECT * INTO c FROM public.sync_cursors WHERE link_id=target AND next_at<=now() FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  today := (now() AT TIME ZONE (l.property->>'timeZone'))::date;
  IF c.report IS NULL THEN
    IF l.service='analytics' THEN
      c.date_from := CASE WHEN l.date_to IS NULL THEN today-30 ELSE least(l.date_to-3,today-5) END;
      c.date_to := least(c.date_from+29,today-1);
    ELSIF l.pairs_from IS NULL THEN
      c.date_from := today-57;
      c.date_to := today;
    ELSIF c.status='ready' AND l.pairs_to>=today AND l.pairs_from>today-479 THEN
      c.date_to := l.pairs_from-1;
      c.date_from := greatest(today-479,c.date_to-57);
    ELSE
      c.date_from := least(l.pairs_to-3,today-7);
      c.date_to := least(c.date_from+57,today);
    END IF;
    c.report := CASE WHEN l.service='search' THEN 'totals' ELSE 'sessions' END;
  END IF;
  UPDATE public.sync_cursors SET lease=gen_random_uuid(), status='syncing', error=NULL,
    next_at=now()+interval '2 minutes', date_from=c.date_from, date_to=c.date_to, report=c.report
    WHERE link_id=target RETURNING * INTO c;
  RETURN jsonb_build_object(
    'linkId',target,'lease',c.lease,
    'request',jsonb_build_object('property',l.property,'report',c.report,'from',c.date_from,'to',c.date_to,'offset',c.next_offset,
      'fresh',l.service='search' AND c.date_to>=today-1,'firstSync',l.synced_at IS NULL,
      'siteUrl',(SELECT s.url FROM public.site_profiles s WHERE s.workspace_id=l.workspace_id AND s.project_id=l.project_id)),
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
  today date;
  d record;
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
    INSERT INTO public.search_daily(workspace_id,project_id,link_id,date,report,key,source,country,device,dimension,clicks,impressions,position,provisional)
      SELECT l.workspace_id,l.project_id,target,r.date,c.report,r.key,r.source,coalesce(r.country,''),coalesce(r.device,''),
        encode(sha256(convert_to(jsonb_build_array(r.key,r.source,r.country,r.device)::text,'UTF8')),'hex'),
        r.clicks,r.impressions,r.position,coalesce(r.provisional,false)
      FROM jsonb_to_recordset(batch->'rows') AS r(date date,key text,source text,country text,device text,
        clicks bigint,impressions bigint,"position" double precision,provisional boolean)
      ON CONFLICT(link_id,published,date,report,dimension) DO UPDATE SET
        clicks=excluded.clicks, impressions=excluded.impressions,position=excluded.position, provisional=excluded.provisional;
    IF c.report='totals' AND c.next_offset=0 AND batch ? 'hours' THEN
      FOR d IN
        SELECT left(h."at",10)::date AS dt,count(*) AS n
        FROM jsonb_to_recordset(batch->'hours') AS h("at" text)
        GROUP BY 1
      LOOP
        IF d.dt<(now() AT TIME ZONE 'UTC')::date-3 AND d.n<(
          SELECT count(*) FROM public.search_daily
          WHERE link_id=target AND published AND report='hours' AND date=d.dt
        ) THEN CONTINUE; END IF;
        DELETE FROM public.search_daily WHERE link_id=target AND published AND report='hours' AND date=d.dt;
        INSERT INTO public.search_daily(workspace_id,project_id,link_id,published,date,report,key,source,dimension,clicks,impressions,provisional)
          SELECT l.workspace_id,l.project_id,target,true,d.dt,'hours',h."at",'',h."at",h.clicks,h.impressions,h.provisional
          FROM jsonb_to_recordset(batch->'hours') AS h("at" text,clicks bigint,impressions bigint,provisional boolean)
          WHERE left(h."at",10)::date=d.dt;
      END LOOP;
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
    IF l.pairs_limited_through NOT BETWEEN c.date_from AND c.date_to THEN
      limited_through := greatest(limited_through,l.pairs_limited_through);
    END IF;
    DELETE FROM public.search_daily WHERE link_id=target AND published AND report<>'hours' AND date BETWEEN c.date_from AND c.date_to;
    UPDATE public.search_daily SET published=true WHERE link_id=target AND NOT published;
  ELSE
    DELETE FROM public.analytics_daily WHERE link_id=target AND published AND date BETWEEN c.date_from AND c.date_to;
    UPDATE public.analytics_daily SET published=true WHERE link_id=target AND NOT published;
  END IF;
  UPDATE public.property_links SET date_from=least(date_from,c.date_from),date_to=greatest(date_to,c.date_to),
    pairs_from=CASE WHEN service='search' THEN least(pairs_from,c.date_from) END,
    pairs_to=CASE WHEN service='search' THEN greatest(pairs_to,c.date_to) END,
    pairs_limited_through=limited_through,
    synced_at=now(),limited=c.limited OR (limited AND (date_from<c.date_from OR date_to>c.date_to))
    WHERE id=target RETURNING * INTO l;
  today := (now() AT TIME ZONE (l.property->>'timeZone'))::date;
  UPDATE public.sync_cursors SET lease=NULL,attempts=0,date_from=NULL,date_to=NULL,report=NULL,next_offset=0,
    limited=false,pairs_limited=false,status='ready',next_at=CASE
      WHEN l.service='search' AND (l.pairs_to<today OR l.pairs_from>today-479) THEN now()
      WHEN l.service='search' THEN now()+interval '3 hours'
      WHEN l.date_to<today-1 THEN now()
      ELSE now()+interval '1 day' END WHERE link_id=target;
  RETURN true;
END $$;
--> statement-breakpoint
CREATE FUNCTION pedicule.repair_google(target uuid,token uuid,replacement jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  l public.property_links;
BEGIN
  PERFORM FROM public.google_grants g JOIN public.property_links p ON p.grant_id=g.id
    WHERE p.id=target AND p.unlinked_at IS NULL FOR SHARE OF g;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO l FROM public.property_links
    WHERE id=target AND service='search' AND unlinked_at IS NULL AND synced_at IS NULL FOR UPDATE;
  IF NOT FOUND OR l.property->>'id'=replacement->>'id' OR pedicule.google_link_error(target) IS NOT NULL THEN RETURN false; END IF;
  PERFORM FROM public.sync_cursors WHERE link_id=target AND lease=token AND next_at>now()
    AND report='totals' AND next_offset=0 FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.property_links SET unlinked_at=now() WHERE id=target;
  INSERT INTO public.property_links(workspace_id,project_id,grant_id,service,property)
    VALUES(l.workspace_id,l.project_id,l.grant_id,l.service,replacement);
  RETURN true;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.repair_google(uuid,uuid,jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.repair_google(uuid,uuid,jsonb) TO pedicule_worker;
