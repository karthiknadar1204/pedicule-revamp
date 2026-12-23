CREATE TABLE "site_collectors" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"hostname" text NOT NULL,
	"collection" text,
	"key_digest" text,
	"issued_at" timestamp with time zone,
	"last_received_at" timestamp with time zone,
	"received_today" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "site_collectors_workspace_id_project_id_hostname_pk" PRIMARY KEY("workspace_id","project_id","hostname"),
	CONSTRAINT "site_collectors_key_digest_unique" UNIQUE("key_digest"),
	CONSTRAINT "collector_key" CHECK (num_nonnulls("site_collectors"."collection","site_collectors"."key_digest","site_collectors"."issued_at") in (0,3)
        and "site_collectors"."collection" in ('worker','logs') and "site_collectors"."key_digest" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "collector_volume" CHECK ("site_collectors"."received_today" between 0 and 10000)
);
--> statement-breakpoint
ALTER TABLE "site_collectors" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "site_events" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"hostname" text NOT NULL,
	"collection" text NOT NULL,
	"event_digest" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"path" text,
	"status" integer,
	"source" text,
	"kind" text,
	"confidence" text,
	"reason" text,
	"lost" integer,
	CONSTRAINT "site_event_id" PRIMARY KEY("workspace_id","project_id","hostname","collection","event_digest"),
	CONSTRAINT "site_event_collection" CHECK ("site_events"."collection" in ('worker','logs')),
	CONSTRAINT "site_event_shape" CHECK ((num_nonnulls("site_events"."path","site_events"."status","site_events"."source","site_events"."kind","site_events"."confidence"),
            num_nonnulls("site_events"."reason","site_events"."lost")) in ((5,0),(0,2))),
	CONSTRAINT "site_event_request" CHECK ("site_events"."path" ~ '^/[^?#[:cntrl:]]*$'
      and "site_events"."status" between 100 and 599 and length("site_events"."source") between 1 and 128
      and "site_events"."kind" in ('crawler','agent','automation','referral')
      and "site_events"."confidence" in ('verified','claimed','observed')),
	CONSTRAINT "site_event_gap" CHECK ("site_events"."reason" in ('offline','missing_logs','cache','limit') and "site_events"."lost">0)
);
--> statement-breakpoint
ALTER TABLE "site_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "site_collectors" ADD CONSTRAINT "collector_domain_fk" FOREIGN KEY ("workspace_id","project_id","hostname") REFERENCES "public"."project_domains"("workspace_id","project_id","hostname") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_events" ADD CONSTRAINT "site_event_collector_fk" FOREIGN KEY ("workspace_id","project_id","hostname") REFERENCES "public"."site_collectors"("workspace_id","project_id","hostname") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "site_event_report_idx" ON "site_events" USING btree ("workspace_id","project_id","occurred_at");--> statement-breakpoint
CREATE INDEX "site_event_expiry_idx" ON "site_events" USING btree ("occurred_at");
--> statement-breakpoint
CREATE POLICY read_collectors ON site_collectors FOR SELECT TO pedicule_runtime USING (
  (workspace_id,project_id,hostname) IN (SELECT workspace_id,project_id,hostname FROM project_domains)
);
--> statement-breakpoint
CREATE POLICY add_collector ON site_collectors FOR INSERT TO pedicule_runtime WITH CHECK (
  pedicule.manages_site(workspace_id,project_id) AND pedicule.host_verified(workspace_id,project_id,hostname)
);
--> statement-breakpoint
CREATE POLICY change_collector ON site_collectors FOR UPDATE TO pedicule_runtime
  USING (pedicule.manages_site(workspace_id,project_id))
  WITH CHECK (pedicule.manages_site(workspace_id,project_id) AND
    (collection IS NULL OR pedicule.host_verified(workspace_id,project_id,hostname)));
--> statement-breakpoint
GRANT SELECT(workspace_id,project_id,hostname,collection,issued_at,last_received_at),
  INSERT(workspace_id,project_id,hostname,collection,key_digest,issued_at),
  UPDATE(collection,key_digest,issued_at) ON site_collectors TO pedicule_runtime;
--> statement-breakpoint
CREATE POLICY read_site_events ON site_events FOR SELECT TO pedicule_runtime USING (
  occurred_at>=now()-interval '720 hours' AND (workspace_id,project_id,hostname) IN (
    SELECT workspace_id,project_id,hostname FROM project_domains
    WHERE pedicule.host_verified(workspace_id,project_id,hostname)
  )
);
--> statement-breakpoint
GRANT SELECT ON site_events TO pedicule_runtime;
--> statement-breakpoint
CREATE FUNCTION pedicule.receive_site_events(digest text,w uuid,p uuid,h text,channel text,items jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  collector public.site_collectors;
  total integer := jsonb_array_length(items);
  accepted integer;
  gaps integer;
  received integer;
BEGIN
  IF digest IS NOT NULL THEN
    SELECT * INTO collector FROM public.site_collectors WHERE key_digest=digest AND hostname=h FOR UPDATE;
    IF NOT FOUND THEN RETURN '{"error":"SITE_KEY_INVALID"}'; END IF;
  ELSE
    IF channel IS DISTINCT FROM 'logs' OR pedicule.manages_site(w,p) IS NOT TRUE THEN
      RETURN '{"error":"FORBIDDEN"}';
    END IF;
    SELECT * INTO collector FROM public.site_collectors WHERE workspace_id=w AND project_id=p AND hostname=h FOR UPDATE;
  END IF;
  IF collector.collection IS NULL OR collector.collection IS DISTINCT FROM channel THEN
    RETURN '{"error":"SITE_SOURCE_MISMATCH"}';
  END IF;
  IF NOT pedicule.current_proof(collector.workspace_id,collector.project_id,h) THEN
    RETURN '{"error":"SITE_UNVERIFIED"}';
  END IF;
  IF total IS NULL OR total NOT BETWEEN 1 AND 100 THEN RETURN '{"error":"INVALID_INPUT"}'; END IF;
  IF EXISTS (SELECT FROM jsonb_to_recordset(items) AS e("at" timestamptz)
    WHERE e."at" IS NULL OR e."at" NOT BETWEEN now()-interval '720 hours' AND now()+interval '5 minutes') THEN
    RETURN '{"error":"SITE_EVENT_TIME"}';
  END IF;

  WITH added AS (
    INSERT INTO public.site_events(workspace_id,project_id,hostname,collection,event_digest,occurred_at,
      path,status,source,kind,confidence,reason,lost)
    SELECT collector.workspace_id,collector.project_id,h,channel,encode(sha256(convert_to(e.id,'UTF8')),'hex'),
      e."at",e.path,e.status,e.source,e.kind,e.confidence,e.reason,e.count
    FROM jsonb_to_recordset(items) AS e(id text,"at" timestamptz,path text,status integer,source text,
      kind text,confidence text,reason text,count integer)
    ON CONFLICT DO NOTHING RETURNING reason
  )
  SELECT count(*) FILTER (WHERE reason IS NULL),count(*) FILTER (WHERE reason IS NOT NULL)
    INTO accepted,gaps FROM added;
  received := accepted+gaps;
  IF (collector.last_received_at AT TIME ZONE 'UTC')::date=(now() AT TIME ZONE 'UTC')::date THEN
    received := received+collector.received_today;
  END IF;
  IF received>10000 THEN RAISE SQLSTATE 'P0018'; END IF;
  UPDATE public.site_collectors SET last_received_at=now(),received_today=received
    WHERE workspace_id=collector.workspace_id AND project_id=collector.project_id AND hostname=h;
  RETURN jsonb_build_object('accepted',accepted,'gaps',gaps,'duplicates',total-accepted-gaps);
EXCEPTION WHEN SQLSTATE 'P0018' THEN
  RETURN '{"error":"SITE_EVENT_LIMIT"}';
END $$;
--> statement-breakpoint
CREATE FUNCTION pedicule.purge_site_events() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  DELETE FROM public.site_events WHERE occurred_at<now()-interval '720 hours'
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.receive_site_events(text,uuid,uuid,text,text,jsonb),pedicule.purge_site_events() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.receive_site_events(text,uuid,uuid,text,text,jsonb) TO pedicule_runtime;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.purge_site_events() TO pedicule_worker;
