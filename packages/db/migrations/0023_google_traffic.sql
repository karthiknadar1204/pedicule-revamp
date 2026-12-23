CREATE TABLE "analytics_daily" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"link_id" uuid NOT NULL,
	"date" date NOT NULL,
	"report" text NOT NULL,
	"key" text NOT NULL,
	"source" text NOT NULL,
	"dimension" text NOT NULL,
	"published" boolean DEFAULT false NOT NULL,
	"sessions" bigint NOT NULL,
	"key_events" double precision NOT NULL,
	"signups" double precision NOT NULL,
	"purchases" double precision NOT NULL,
	CONSTRAINT "analytics_daily_link_id_published_date_report_dimension_pk" PRIMARY KEY("link_id","published","date","report","dimension"),
	CONSTRAINT "google_analytics_report" CHECK (report in ('sessions','events') and sessions>=0 and key_events>=0 and signups>=0 and purchases>=0)
);
--> statement-breakpoint
ALTER TABLE "analytics_daily" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "google_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"owner_id" text NOT NULL,
	"subject" text NOT NULL,
	"email" text NOT NULL,
	"services" jsonb NOT NULL,
	"scopes" jsonb NOT NULL,
	"sealed" text,
	"expires_at" timestamp with time zone NOT NULL,
	"reconnect" boolean DEFAULT false NOT NULL,
	"revoking_at" timestamp with time zone,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "google_grant_scope" UNIQUE("workspace_id","id"),
	CONSTRAINT "google_grant_subject" UNIQUE("workspace_id","owner_id","subject"),
	CONSTRAINT "google_grant_metadata" CHECK (jsonb_typeof(services) = 'array' and jsonb_typeof(scopes) = 'array' and revision > 0)
);
--> statement-breakpoint
ALTER TABLE "google_grants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "property_links" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"grant_id" uuid NOT NULL,
	"service" text NOT NULL,
	"property" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"unlinked_at" timestamp with time zone,
	"synced_at" timestamp with time zone,
	"date_from" date,
	"date_to" date,
	"limited" boolean DEFAULT false NOT NULL,
	CONSTRAINT "google_link_scope" UNIQUE("workspace_id","project_id","id"),
	CONSTRAINT "google_link_property" CHECK (service in ('search','analytics') and service is not distinct from property->>'service' and coalesce(property->>'id','') <> '' and coalesce(property->>'timeZone','') <> ''),
	CONSTRAINT "google_link_range" CHECK ((date_from is null)=(date_to is null) and date_from<=date_to)
);
--> statement-breakpoint
ALTER TABLE "property_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "search_daily" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"link_id" uuid NOT NULL,
	"date" date NOT NULL,
	"report" text NOT NULL,
	"key" text NOT NULL,
	"source" text NOT NULL,
	"dimension" text NOT NULL,
	"published" boolean DEFAULT false NOT NULL,
	"clicks" bigint NOT NULL,
	"impressions" bigint NOT NULL,
	"position" double precision,
	CONSTRAINT "search_daily_link_id_published_date_report_dimension_pk" PRIMARY KEY("link_id","published","date","report","dimension"),
	CONSTRAINT "google_search_report" CHECK (report in ('totals','pages','queries') and clicks>=0 and impressions>=0 and source='' and (report='totals')=(key=''))
);
--> statement-breakpoint
ALTER TABLE "search_daily" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sync_cursors" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"link_id" uuid NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"error" text,
	"next_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease" uuid,
	"attempts" integer DEFAULT 0 NOT NULL,
	"date_from" date,
	"date_to" date,
	"report" text,
	"next_offset" integer DEFAULT 0 NOT NULL,
	"limited" boolean DEFAULT false NOT NULL,
	CONSTRAINT "sync_cursors_link_id_pk" PRIMARY KEY("link_id"),
	CONSTRAINT "google_cursor_status" CHECK (status in ('queued','syncing','ready','failed') and (status='syncing')=(lease is not null) and (status='failed')=(error is not null) and next_offset>=0),
	CONSTRAINT "google_cursor_window" CHECK ((report is null)=(date_from is null) and (date_from is null)=(date_to is null) and date_from<=date_to)
);
--> statement-breakpoint
ALTER TABLE "sync_cursors" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "analytics_daily" ADD CONSTRAINT "google_analytics_scope" FOREIGN KEY ("workspace_id","project_id","link_id") REFERENCES "public"."property_links"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_grants" ADD CONSTRAINT "google_grants_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_grants" ADD CONSTRAINT "google_grants_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_links" ADD CONSTRAINT "google_link_project" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_links" ADD CONSTRAINT "google_link_grant" FOREIGN KEY ("workspace_id","grant_id") REFERENCES "public"."google_grants"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_daily" ADD CONSTRAINT "google_search_scope" FOREIGN KEY ("workspace_id","project_id","link_id") REFERENCES "public"."property_links"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_cursors" ADD CONSTRAINT "google_cursor_scope" FOREIGN KEY ("workspace_id","project_id","link_id") REFERENCES "public"."property_links"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "google_subject_grants" ON "google_grants" USING btree ("subject");--> statement-breakpoint
CREATE UNIQUE INDEX "google_active_property" ON "property_links" USING btree ("workspace_id","project_id","service") WHERE unlinked_at is null;--> statement-breakpoint
CREATE INDEX "google_grant_links" ON "property_links" USING btree ("grant_id");--> statement-breakpoint
CREATE INDEX "google_cursor_due" ON "sync_cursors" USING btree ("next_at");
--> statement-breakpoint
CREATE POLICY google_owner ON google_grants TO pedicule_runtime USING (
  pedicule.in_workspace(workspace_id) AND owner_id=pedicule.actor()
  AND pedicule.role_for(workspace_id) IN ('owner','admin')
);
--> statement-breakpoint
CREATE POLICY property_read ON property_links FOR SELECT TO pedicule_runtime USING (pedicule.assigned(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY property_link ON property_links FOR INSERT TO pedicule_runtime WITH CHECK (
  pedicule.manages_site(workspace_id,project_id) AND EXISTS (
    SELECT FROM google_grants g WHERE g.id=grant_id AND g.sealed IS NOT NULL
      AND NOT g.reconnect AND g.revoking_at IS NULL AND g.services ? service
  )
);
--> statement-breakpoint
CREATE POLICY property_unlink ON property_links FOR UPDATE TO pedicule_runtime
  USING (pedicule.manages_site(workspace_id,project_id) AND unlinked_at IS NULL)
  WITH CHECK (unlinked_at IS NOT NULL);
--> statement-breakpoint
CREATE POLICY progress_read ON sync_cursors FOR SELECT TO pedicule_runtime USING (pedicule.assigned(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY progress_request ON sync_cursors FOR UPDATE TO pedicule_runtime USING (pedicule.manages_site(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY search_read ON search_daily FOR SELECT TO pedicule_runtime USING (published AND pedicule.assigned(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY analytics_read ON analytics_daily FOR SELECT TO pedicule_runtime USING (published AND pedicule.assigned(workspace_id,project_id));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON google_grants TO pedicule_runtime;
--> statement-breakpoint
GRANT SELECT ON property_links, sync_cursors, search_daily, analytics_daily TO pedicule_runtime;
--> statement-breakpoint
GRANT INSERT(workspace_id,project_id,id,service,property,grant_id), UPDATE(unlinked_at) ON property_links TO pedicule_runtime;
--> statement-breakpoint
GRANT UPDATE(status,error,next_at) ON sync_cursors TO pedicule_runtime;
--> statement-breakpoint
CREATE FUNCTION pedicule.google_link_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    INSERT INTO public.sync_cursors(workspace_id,project_id,link_id)
      VALUES(NEW.workspace_id,NEW.project_id,NEW.id);
  ELSE
    DELETE FROM public.sync_cursors WHERE link_id=NEW.id;
    DELETE FROM public.search_daily WHERE link_id=NEW.id AND NOT published;
    DELETE FROM public.analytics_daily WHERE link_id=NEW.id AND NOT published;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER google_property_changed AFTER INSERT OR UPDATE OF unlinked_at ON property_links
  FOR EACH ROW EXECUTE FUNCTION pedicule.google_link_change();
--> statement-breakpoint
CREATE FUNCTION pedicule.google_grant_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NEW.sealed IS NULL THEN
    UPDATE public.property_links SET unlinked_at=now() WHERE grant_id=NEW.id AND unlinked_at IS NULL;
    UPDATE public.google_grants SET reconnect=true WHERE subject=NEW.subject AND id<>NEW.id AND sealed IS NOT NULL;
  ELSE
    UPDATE public.sync_cursors c SET lease=NULL, status='queued', error=NULL, next_at=now(), attempts=0
      FROM public.property_links l WHERE c.link_id=l.id AND l.grant_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER google_grant_changed AFTER UPDATE OF revision ON google_grants
  FOR EACH ROW WHEN (NEW.revision<>OLD.revision) EXECUTE FUNCTION pedicule.google_grant_change();
--> statement-breakpoint
CREATE FUNCTION pedicule.google_shared(target uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM public.google_grants g
    JOIN public.google_grants other ON other.subject=g.subject
    JOIN public.property_links l ON l.grant_id=other.id AND l.unlinked_at IS NULL
    WHERE g.id=target AND pedicule.in_workspace(g.workspace_id) AND g.owner_id=pedicule.actor()
      AND (other.id<>g.id OR NOT pedicule.assigned(l.workspace_id,l.project_id))
  )
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.google_revoking(account_sub text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (SELECT FROM public.google_grants g WHERE g.subject=account_sub AND g.revoking_at>now()-interval '5 minutes')
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.google_link_error(target uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT CASE
    WHEN g.sealed IS NULL OR g.reconnect OR g.revoking_at IS NOT NULL OR NOT (g.services ? l.service) THEN 'reconnect'
    WHEN NOT EXISTS (SELECT FROM public.workspaces w WHERE w.id=l.workspace_id AND w.owner_id=g.owner_id)
      AND NOT EXISTS (
        SELECT FROM public.workspace_members m JOIN public.project_access a USING(workspace_id,user_id)
        WHERE m.workspace_id=l.workspace_id AND a.project_id=l.project_id AND m.user_id=g.owner_id AND m.role='admin'
      ) THEN 'forbidden'
    ELSE NULL END
  FROM public.property_links l JOIN public.google_grants g ON l.grant_id=g.id
  WHERE l.id=target AND l.unlinked_at IS NULL

$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.google_connection_error(target uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT pedicule.google_link_error(l.id) FROM public.property_links l
    WHERE l.id=target AND pedicule.assigned(l.workspace_id,l.project_id)
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.due_google(batch_size integer) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT c.link_id FROM public.sync_cursors c
  WHERE c.next_at<=now() AND pedicule.google_link_error(c.link_id) IS NULL
  ORDER BY c.next_at,c.link_id LIMIT least(greatest(batch_size,0),100)
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.claim_google(target uuid) RETURNS jsonb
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
  IF c.report IS NULL THEN
    today := (now() AT TIME ZONE (l.property->>'timeZone'))::date;
    c.date_from := CASE WHEN l.date_to IS NULL THEN today-30 ELSE least(l.date_to-3,today-5) END;
    c.date_to := least(c.date_from+29,today-1);
    c.report := CASE WHEN l.service='search' THEN 'totals' ELSE 'sessions' END;
  END IF;
  UPDATE public.sync_cursors SET lease=gen_random_uuid(), status='syncing', error=NULL,
    next_at=now()+interval '2 minutes', date_from=c.date_from, date_to=c.date_to, report=c.report
    WHERE link_id=target RETURNING * INTO c;
  RETURN jsonb_build_object(
    'linkId',target,'lease',c.lease,
    'request',jsonb_build_object('property',l.property,'report',c.report,'from',c.date_from,'to',c.date_to,'offset',c.next_offset),
    'grant',jsonb_build_object('id',g.id,'workspaceId',g.workspace_id,'ownerId',g.owner_id,'subject',g.subject,'email',g.email,
      'services',g.services,'scopes',g.scopes,'sealed',g.sealed,'expiresAt',g.expires_at,'revision',g.revision)
  );
END $$;

--> statement-breakpoint
CREATE FUNCTION pedicule.refresh_google(target uuid, token uuid, version integer, cipher text, expiry timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  UPDATE public.google_grants g SET sealed=cipher,expires_at=expiry
  FROM public.property_links l JOIN public.sync_cursors c ON c.link_id=l.id
  WHERE g.id=l.grant_id AND l.id=target AND c.lease=token AND c.next_at>now()
    AND g.revision=version AND expiry>=g.expires_at AND pedicule.google_link_error(target) IS NULL;
  RETURN FOUND;
END $$;
--> statement-breakpoint
CREATE FUNCTION pedicule.fail_google(target uuid,token uuid,reason text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  grant_key uuid;
BEGIN
  IF reason NOT IN ('reconnect','forbidden','quota','retry','invalid') THEN RETURN false; END IF;
  SELECT g.id INTO grant_key FROM public.property_links l JOIN public.google_grants g ON l.grant_id=g.id
    WHERE l.id=target AND l.unlinked_at IS NULL FOR UPDATE OF g;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.sync_cursors SET status='failed',error=reason,lease=NULL,attempts=attempts+1,
    next_at=now()+least(interval '6 hours',power(2,least(attempts,10))*
      CASE reason WHEN 'retry' THEN interval '1 minute' WHEN 'quota' THEN interval '15 minutes' ELSE interval '1 hour' END)
    WHERE link_id=target AND lease=token AND next_at>now();
  IF NOT FOUND THEN RETURN false; END IF;
  IF reason='reconnect' THEN UPDATE public.google_grants SET reconnect=true WHERE id=grant_key; END IF;
  RETURN true;
END $$;
--> statement-breakpoint
CREATE FUNCTION pedicule.complete_google(target uuid,token uuid,batch jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  c public.sync_cursors;
  l public.property_links;
  next_pos integer := (batch->>'next')::integer;
  next_report text;
  is_limited boolean;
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
    INSERT INTO public.search_daily(workspace_id,project_id,link_id,date,report,key,source,dimension,clicks,impressions,position)
      SELECT l.workspace_id,l.project_id,target,r.date,c.report,r.key,r.source,
        encode(sha256(convert_to(r.key,'UTF8')),'hex'),r.clicks,r.impressions,r.position
      FROM jsonb_to_recordset(batch->'rows') AS r(date date,key text,source text, clicks bigint, impressions bigint,"position" double precision)
      ON CONFLICT(link_id,published,date,report,dimension) DO UPDATE SET
        clicks=excluded.clicks, impressions=excluded.impressions,position=excluded.position;
  ELSE
    INSERT INTO public.analytics_daily(workspace_id,project_id,link_id,date,report,key,source,dimension,sessions,key_events,signups,purchases)
      SELECT l.workspace_id,l.project_id,target,r.date,c.report,r.key,r.source,
        encode(sha256(convert_to(jsonb_build_array(r.key,r.source)::text,'UTF8')),'hex'),
        r.sessions,r."keyEvents",r.signups,r.purchases
      FROM jsonb_to_recordset(batch->'rows') AS r(date date,key text,source text,sessions bigint,"keyEvents" double precision,signups double precision,purchases double precision)
      ON CONFLICT(link_id,published,date,report,dimension) DO UPDATE SET
        sessions=excluded.sessions,key_events=excluded.key_events,signups=excluded.signups,purchases=excluded.purchases;
  END IF;
  is_limited := c.limited OR (batch->>'limited')::boolean;
  next_report := CASE WHEN next_pos IS NOT NULL THEN c.report
    WHEN c.report='totals' THEN 'pages' WHEN c.report='pages' THEN 'queries'
    WHEN c.report='sessions' THEN 'events' END;
  IF next_report IS NOT NULL THEN
    UPDATE public.sync_cursors SET status='queued',lease=NULL,next_at=now(),attempts=0,
      report=next_report,next_offset=coalesce(next_pos,0),limited=is_limited WHERE link_id=target;
    RETURN true;
  END IF;
  IF l.service='search' THEN
    IF NOT is_limited THEN
      is_limited := EXISTS(SELECT FROM public.search_daily WHERE link_id=target AND NOT published
                           GROUP BY date,report HAVING count(*)>=50000);
    END IF;
    DELETE FROM public.search_daily WHERE link_id=target AND published AND date BETWEEN c.date_from AND c.date_to;
    UPDATE public.search_daily SET published=true WHERE link_id=target AND NOT published;
  ELSE
    DELETE FROM public.analytics_daily WHERE link_id=target AND published AND date BETWEEN c.date_from AND c.date_to;
    UPDATE public.analytics_daily SET published=true WHERE link_id=target AND NOT published;
  END IF;
  UPDATE public.property_links SET date_from=least(date_from,c.date_from),date_to=greatest(date_to,c.date_to),
    synced_at=now(),limited=is_limited OR (limited AND date_from<c.date_from) WHERE id=target;
  UPDATE public.sync_cursors SET lease=NULL,attempts=0,date_from=NULL,date_to=NULL,report=NULL,next_offset=0,
    limited=false,status='ready',next_at=CASE WHEN c.date_to<(now() AT TIME ZONE (l.property->>'timeZone'))::date-1
      THEN now() ELSE now()+interval '1 day' END WHERE link_id=target;
  RETURN true;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.google_link_change(),pedicule.google_grant_change(),
  pedicule.google_shared(uuid),pedicule.google_revoking(text),pedicule.google_link_error(uuid),pedicule.google_connection_error(uuid),
  pedicule.due_google(integer),pedicule.claim_google(uuid),pedicule.refresh_google(uuid,uuid,integer,text,timestamptz),
  pedicule.fail_google(uuid,uuid,text),pedicule.complete_google(uuid,uuid,jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.google_shared(uuid),pedicule.google_revoking(text),pedicule.google_connection_error(uuid) TO pedicule_runtime;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.due_google(integer),pedicule.claim_google(uuid),
  pedicule.refresh_google(uuid,uuid,integer,text,timestamptz),pedicule.fail_google(uuid,uuid,text),
  pedicule.complete_google(uuid,uuid,jsonb) TO pedicule_worker;
