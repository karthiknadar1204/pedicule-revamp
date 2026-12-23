CREATE TABLE "site_crawl_pages" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"url" text NOT NULL,
	"version" integer NOT NULL,
	CONSTRAINT "site_crawl_pages_workspace_id_project_id_task_id_url_pk" PRIMARY KEY("workspace_id","project_id","task_id","url")
);
--> statement-breakpoint
ALTER TABLE "site_crawl_pages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "site_crawls" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"checkpoint" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_crawls_workspace_id_project_id_task_id_pk" PRIMARY KEY("workspace_id","project_id","task_id")
);
--> statement-breakpoint
ALTER TABLE "site_crawls" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "site_content_versions" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"url" text NOT NULL,
	"version" integer NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_content_versions_workspace_id_project_id_url_version_pk" PRIMARY KEY("workspace_id","project_id","url","version")
);
--> statement-breakpoint
ALTER TABLE "site_content_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tasks" DROP CONSTRAINT "task_kind";--> statement-breakpoint
ALTER TABLE "site_crawl_pages" ADD CONSTRAINT "site_crawl_pages_workspace_id_project_id_task_id_site_crawls_workspace_id_project_id_task_id_fk" FOREIGN KEY ("workspace_id","project_id","task_id") REFERENCES "public"."site_crawls"("workspace_id","project_id","task_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_crawl_pages" ADD CONSTRAINT "site_crawl_pages_workspace_id_project_id_url_version_site_content_versions_workspace_id_project_id_url_version_fk" FOREIGN KEY ("workspace_id","project_id","url","version") REFERENCES "public"."site_content_versions"("workspace_id","project_id","url","version") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_crawls" ADD CONSTRAINT "site_crawls_workspace_id_project_id_task_id_tasks_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","task_id") REFERENCES "public"."tasks"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_content_versions" ADD CONSTRAINT "site_content_versions_workspace_id_project_id_site_profiles_workspace_id_project_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."site_profiles"("workspace_id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_crawl_history" ON "site_crawls" USING btree ("workspace_id","project_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "one_active_site_crawl" ON "tasks" USING btree ("workspace_id","project_id") WHERE "tasks"."kind"='site_crawl' and "tasks"."status" in ('queued','running');--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "task_kind" CHECK ("tasks"."kind" in ('summary','site_read','verification','page_audit','site_crawl') and ("tasks"."kind" = 'verification') = ("tasks"."challenge_id" is not null));
--> statement-breakpoint
CREATE POLICY project_crawls ON site_crawls FOR SELECT TO pedicule_runtime
  USING (pedicule.assigned(workspace_id,project_id));
CREATE POLICY project_pages ON site_crawl_pages FOR SELECT TO pedicule_runtime
  USING (pedicule.assigned(workspace_id,project_id));
CREATE POLICY project_versions ON site_content_versions FOR SELECT TO pedicule_runtime
  USING (pedicule.assigned(workspace_id,project_id));
CREATE POLICY read_crawl_tasks ON tasks FOR SELECT TO pedicule_runtime
  USING (kind='site_crawl' AND pedicule.assigned(workspace_id,project_id));
GRANT SELECT ON site_crawls,site_crawl_pages,site_content_versions TO pedicule_runtime;
--> statement-breakpoint
CREATE FUNCTION pedicule.begin_crawl(w uuid,p uuid,requester text) RETURNS text
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE s public.site_profiles; job uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(w::text,0));
  SELECT * INTO s FROM public.site_profiles WHERE workspace_id=w AND project_id=p;
  IF NOT FOUND THEN RETURN 'unknown'; END IF;
  IF NOT pedicule.current_proof(w,p,s.hostname) THEN RETURN 'unverified'; END IF;
  IF EXISTS (SELECT FROM public.tasks WHERE workspace_id=w AND project_id=p AND kind='site_crawl'
             AND status IN ('queued','running')) THEN RETURN 'pending'; END IF;
  IF (SELECT count(*) FROM public.site_crawls WHERE workspace_id=w AND project_id=p
      AND created_at>now()-interval '1 hour')>=5 THEN RETURN 'limited'; END IF;
  INSERT INTO public.tasks(workspace_id,project_id,requester_id,request_key,kind,period)
    VALUES(w,p,requester,gen_random_uuid(),'site_crawl','all') RETURNING id INTO job;
  INSERT INTO public.site_crawls(workspace_id,project_id,task_id,checkpoint)
    VALUES(w,p,job,jsonb_build_object('url',s.url,'exclusions',s.exclusions,'initialized',false,
      'truncated',false,'pending','[]'::jsonb,'skipped','[]'::jsonb,'sitemaps','[]'::jsonb,'sitemapUrls','[]'::jsonb));
  RETURN 'queued';
END $$;
--> statement-breakpoint
CREATE FUNCTION pedicule.queue_crawl(w uuid,p uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF pedicule.manages_site(w,p) IS NOT TRUE THEN RETURN 'forbidden'; END IF;
  RETURN pedicule.begin_crawl(w,p,pedicule.actor());
END $$;
--> statement-breakpoint
CREATE FUNCTION pedicule.first_crawl() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF EXISTS (SELECT FROM public.verification_challenges v
      JOIN public.site_profiles s USING (workspace_id,project_id,hostname)
      WHERE v.id=NEW.challenge_id AND v.workspace_id=NEW.workspace_id AND v.project_id=NEW.project_id
        AND v.verified_at IS NOT NULL AND v.last_error IS NULL)
    AND NOT EXISTS (SELECT FROM public.site_crawls c WHERE c.workspace_id=NEW.workspace_id AND c.project_id=NEW.project_id)
  THEN PERFORM pedicule.begin_crawl(NEW.workspace_id,NEW.project_id,NEW.requester_id); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER first_verified_crawl AFTER UPDATE OF status ON tasks FOR EACH ROW
  WHEN (NEW.kind='verification' AND NEW.status='completed' AND OLD.status='running')
  EXECUTE FUNCTION pedicule.first_crawl();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.claim_job(target uuid,expected_queue text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE job_kind text; claim integer;
BEGIN
  SELECT kind INTO job_kind FROM public.tasks WHERE id=target AND
    ((kind='summary' AND expected_queue='analysis') OR
     (kind IN ('site_read','verification','page_audit','site_crawl') AND expected_queue='website'));
  IF NOT FOUND THEN RETURN NULL; END IF;
  claim:=pedicule.claim_task(target);
  IF claim IS NOT NULL AND job_kind='site_crawl' THEN
    UPDATE public.tasks SET lease_until=clock_timestamp()+interval '120 seconds' WHERE id=target;
  END IF;
  RETURN claim;
END $$;
--> statement-breakpoint
CREATE FUNCTION pedicule.crawl_allowed(t public.tasks, config jsonb) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT pedicule.summary_allowed(t) AND EXISTS (
    SELECT FROM public.site_profiles s WHERE s.workspace_id=t.workspace_id AND s.project_id=t.project_id
      AND s.url=config->>'url' AND s.exclusions=config->'exclusions'
      AND pedicule.current_proof(s.workspace_id,s.project_id,s.hostname))
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.crawled_pages(w uuid,p uuid,job uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT coalesce(jsonb_agg(v.data ORDER BY a.url),'[]'::jsonb)
    FROM public.site_crawl_pages a JOIN public.site_content_versions v USING(workspace_id,project_id,url,version)
    WHERE a.task_id=job AND a.workspace_id=w AND a.project_id=p
$$;
--> statement-breakpoint
ALTER FUNCTION pedicule.site_input(uuid,integer) RENAME TO inspection_input;
REVOKE EXECUTE ON FUNCTION pedicule.inspection_input(uuid,integer) FROM pedicule_worker;
CREATE FUNCTION pedicule.site_input(target uuid,claim integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE t public.tasks; config jsonb; previous uuid;
BEGIN
  SELECT * INTO t FROM public.tasks WHERE id=target AND status='running'
    AND attempts=claim AND lease_until>now();
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF t.kind<>'site_crawl' THEN RETURN pedicule.inspection_input(target,claim); END IF;
  SELECT checkpoint INTO config FROM public.site_crawls WHERE workspace_id=t.workspace_id AND project_id=t.project_id AND task_id=target;
  IF NOT pedicule.crawl_allowed(t,config) THEN RETURN NULL; END IF;
  SELECT a.task_id INTO previous FROM public.site_crawls a JOIN public.tasks j ON j.id=a.task_id
    WHERE a.workspace_id=t.workspace_id AND a.project_id=t.project_id AND j.status='completed'
      AND a.checkpoint->'exclusions'=config->'exclusions' ORDER BY a.created_at DESC LIMIT 1;
  RETURN jsonb_build_object('kind','site_crawl',
    'state',config || jsonb_build_object('pages',pedicule.crawled_pages(t.workspace_id,t.project_id,target)),
    'previous',pedicule.crawled_pages(t.workspace_id,t.project_id,previous));
END $$;
--> statement-breakpoint
CREATE FUNCTION pedicule.advance_crawl(target uuid,claim integer,config jsonb,batch jsonb,done boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE t public.tasks; entry jsonb; prev public.site_content_versions; revision integer; page_url text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(workspace_id::text,0)) FROM public.tasks WHERE id=target;
  SELECT * INTO t FROM public.tasks WHERE id=target AND kind='site_crawl' AND status='running'
    AND attempts=claim FOR UPDATE;
  IF NOT FOUND OR t.lease_until<=clock_timestamp() THEN RETURN false; END IF;
  IF NOT pedicule.crawl_allowed(t,config) THEN
    PERFORM pedicule.end_attempt(t,'cancelled','site_changed',NULL);
    RETURN false;
  END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(batch) LOOP
    page_url:=entry->>'url';
    SELECT * INTO prev FROM public.site_content_versions WHERE workspace_id=t.workspace_id
      AND project_id=t.project_id AND url=page_url ORDER BY version DESC LIMIT 1;
    revision:=coalesce(prev.version,0);
    IF prev.data->>'fingerprint' IS DISTINCT FROM entry->>'fingerprint' THEN
      revision:=revision+1;
      INSERT INTO public.site_content_versions(workspace_id,project_id,url,version,data)
        VALUES(t.workspace_id,t.project_id,page_url,revision,entry);
    END IF;
    INSERT INTO public.site_crawl_pages(workspace_id,project_id,task_id,url,version)
      VALUES(t.workspace_id,t.project_id,target,page_url,revision) ON CONFLICT DO NOTHING;
  END LOOP;
  UPDATE public.site_crawls SET checkpoint=config WHERE workspace_id=t.workspace_id AND project_id=t.project_id AND task_id=target;
  IF NOT done THEN
    UPDATE public.tasks SET lease_until=clock_timestamp()+interval '120 seconds' WHERE id=target;
  ELSIF NOT EXISTS (SELECT FROM public.site_crawl_pages WHERE workspace_id=t.workspace_id AND project_id=t.project_id AND task_id=target) THEN
    PERFORM pedicule.end_attempt(t,'review','empty_crawl',NULL);
  ELSE
    PERFORM pedicule.end_attempt(t,'completed',NULL,'{}'::jsonb);
  END IF;
  RETURN true;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.begin_crawl(uuid,uuid,text),pedicule.queue_crawl(uuid,uuid),
 pedicule.first_crawl(),pedicule.crawl_allowed(public.tasks,jsonb),pedicule.crawled_pages(uuid,uuid,uuid),
 pedicule.site_input(uuid,integer),pedicule.advance_crawl(uuid,integer,jsonb,jsonb,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.queue_crawl(uuid,uuid) TO pedicule_runtime;
GRANT EXECUTE ON FUNCTION pedicule.site_input(uuid,integer),pedicule.advance_crawl(uuid,integer,jsonb,jsonb,boolean) TO pedicule_worker;
