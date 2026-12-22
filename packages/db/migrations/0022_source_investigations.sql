ALTER TABLE "report_snapshots" ADD CONSTRAINT "report_snapshot_scope" UNIQUE("workspace_id","project_id","id");--> statement-breakpoint
CREATE TABLE "audit_findings" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "audit_findings_version_id_position_pk" PRIMARY KEY("version_id","position")
);
--> statement-breakpoint
ALTER TABLE "audit_findings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "page_inspections" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"task_id" uuid PRIMARY KEY NOT NULL,
	"page_id" uuid NOT NULL,
	"snapshot_id" uuid NOT NULL,
	"market" text NOT NULL,
	"input" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inspection_scope" UNIQUE("workspace_id","project_id","task_id")
);
--> statement-breakpoint
ALTER TABLE "page_inspections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "page_versions" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"observed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "page_version_scope" UNIQUE("workspace_id","project_id","id")
);
--> statement-breakpoint
ALTER TABLE "page_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pages" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"url" text NOT NULL,
	"first_seen" timestamp with time zone DEFAULT now() NOT NULL,
	"origins" jsonb NOT NULL,
	CONSTRAINT "page_id_scope" UNIQUE("workspace_id","project_id","id"),
	CONSTRAINT "page_url_scope" UNIQUE("workspace_id","project_id","url"),
	CONSTRAINT "page_url" CHECK (octet_length("pages"."url") <= 2048 and "pages"."url" ~ '^https?://')
);
--> statement-breakpoint
ALTER TABLE "pages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "redirects" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "redirects_version_id_position_pk" PRIMARY KEY("version_id","position")
);
--> statement-breakpoint
ALTER TABLE "redirects" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "source_reviews" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"actor_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decision" text NOT NULL,
	"evidence" text NOT NULL,
	CONSTRAINT "review_decision" CHECK ("source_reviews"."decision" in ('unknown','included','correction','verified_omission','outside_scope') and length("source_reviews"."evidence") between 1 and 500)
);
--> statement-breakpoint
ALTER TABLE "source_reviews" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tasks" DROP CONSTRAINT "task_kind";--> statement-breakpoint
ALTER TABLE "audit_findings" ADD CONSTRAINT "audit_findings_workspace_id_project_id_version_id_page_versions_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","version_id") REFERENCES "public"."page_versions"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_inspections" ADD CONSTRAINT "page_inspections_workspace_id_project_id_task_id_tasks_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","task_id") REFERENCES "public"."tasks"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_inspections" ADD CONSTRAINT "page_inspections_workspace_id_project_id_page_id_pages_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","page_id") REFERENCES "public"."pages"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_inspections" ADD CONSTRAINT "page_inspections_workspace_id_project_id_snapshot_id_report_snapshots_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","snapshot_id") REFERENCES "public"."report_snapshots"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_versions" ADD CONSTRAINT "page_versions_workspace_id_project_id_id_page_inspections_workspace_id_project_id_task_id_fk" FOREIGN KEY ("workspace_id","project_id","id") REFERENCES "public"."page_inspections"("workspace_id","project_id","task_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pages" ADD CONSTRAINT "pages_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "redirects" ADD CONSTRAINT "redirects_workspace_id_project_id_version_id_page_versions_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","version_id") REFERENCES "public"."page_versions"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_reviews" ADD CONSTRAINT "source_reviews_workspace_id_project_id_version_id_page_versions_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","version_id") REFERENCES "public"."page_versions"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inspection_history" ON "page_inspections" USING btree ("workspace_id","project_id","page_id","created_at");--> statement-breakpoint
CREATE INDEX "source_review_history" ON "source_reviews" USING btree ("workspace_id","project_id","version_id","created_at");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "task_kind" CHECK ("tasks"."kind" in ('summary','site_read','verification','page_audit') and ("tasks"."kind" = 'verification') = ("tasks"."challenge_id" is not null));
--> statement-breakpoint
DO $$
DECLARE relation text;
BEGIN
 FOREACH relation IN ARRAY ARRAY['pages','page_inspections','page_versions','redirects','audit_findings','source_reviews'] LOOP
  EXECUTE format('CREATE POLICY project_reads ON public.%I FOR SELECT TO pedicule_runtime USING (pedicule.assigned(workspace_id,project_id))',relation);
 END LOOP;
END $$;
--> statement-breakpoint
GRANT SELECT ON pages,page_inspections,page_versions,redirects,audit_findings,source_reviews TO pedicule_runtime;
--> statement-breakpoint
CREATE POLICY register_pages ON pages FOR INSERT TO pedicule_runtime WITH CHECK (pedicule.manages_site(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY review_sources ON source_reviews FOR INSERT TO pedicule_runtime WITH CHECK (
 pedicule.manages_site(workspace_id,project_id) AND actor_id=pedicule.actor()
);
--> statement-breakpoint
GRANT INSERT ON pages,source_reviews TO pedicule_runtime;
--> statement-breakpoint
CREATE POLICY read_page_tasks ON tasks FOR SELECT TO pedicule_runtime USING (
 kind='page_audit' AND pedicule.assigned(workspace_id,project_id)
);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.site_progress(w uuid,p uuid) RETURNS TABLE(challenge_id uuid,status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT DISTINCT ON(t.challenge_id) t.challenge_id,t.status FROM public.tasks t
    WHERE t.workspace_id=w AND t.project_id=p AND t.kind IN ('site_read','verification')
    AND pedicule.manages_site(w,p)
    ORDER BY t.challenge_id,t.created_at DESC
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.queue_page(w uuid,p uuid,page uuid,snapshot uuid,country text,config jsonb,token uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 prior public.tasks;
 job_id uuid;
BEGIN
 IF pedicule.manages_site(w,p) IS NOT TRUE THEN RETURN 'forbidden'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(w::text,0));
 IF NOT EXISTS(SELECT FROM public.pages a JOIN public.site_profiles s USING(workspace_id,project_id)
    WHERE a.workspace_id=w AND a.project_id=p AND a.id=page AND a.url=config->>'url' AND s.reviewed)
    OR NOT EXISTS(SELECT FROM public.report_snapshots r WHERE r.workspace_id=w AND r.project_id=p AND r.id=snapshot)
    THEN RETURN 'unknown'; END IF;
 SELECT * INTO prior FROM public.tasks WHERE requester_id=pedicule.actor() AND request_key=token;
 IF FOUND THEN
   IF EXISTS(SELECT FROM public.page_inspections i WHERE i.task_id=prior.id AND i.workspace_id=w AND i.project_id=p
    AND i.page_id=page AND i.snapshot_id=snapshot AND i.market=country)
     THEN RETURN prior.id::text; END IF;
   RETURN 'conflict';
 END IF;
 SELECT i.task_id INTO job_id FROM public.page_inspections i JOIN public.tasks t ON t.id=i.task_id
  WHERE i.workspace_id=w AND i.project_id=p AND i.page_id=page AND t.status IN ('queued','running');
 IF FOUND THEN RETURN 'pending'; END IF;
 IF (SELECT count(*) FROM public.page_inspections i WHERE i.workspace_id=w AND i.project_id=p AND i.created_at>now()-interval '1 hour')>=30
   THEN RETURN 'limited'; END IF;
 INSERT INTO public.tasks(workspace_id,project_id,requester_id,request_key,kind,period)
   VALUES(w,p,pedicule.actor(),token,'page_audit','all') RETURNING id INTO job_id;
 INSERT INTO public.page_inspections(workspace_id,project_id,task_id,page_id,snapshot_id,market,input)
   VALUES(w,p,job_id,page,snapshot,country,config);
 RETURN job_id::text;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.claim_job(target uuid,expected_queue text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF EXISTS(SELECT FROM public.tasks WHERE id=target AND
   ((kind='summary' AND expected_queue='analysis') OR (kind IN ('site_read','verification','page_audit') AND expected_queue='website')))
    THEN RETURN pedicule.claim_task(target); END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.site_input(target uuid,claim integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT CASE
   WHEN t.kind='page_audit' AND s.reviewed THEN jsonb_build_object('kind',t.kind,'page',a.input)
   WHEN t.kind='site_read' THEN jsonb_build_object('kind',t.kind,'url',s.url)
   WHEN t.kind='verification' AND c.expires_at>now()
     THEN jsonb_build_object('kind',t.kind,'hostname',c.hostname,'method',c.method,'value',c.value)
 END
 FROM public.tasks t JOIN public.site_profiles s USING(workspace_id,project_id)
 LEFT JOIN public.verification_challenges c ON c.workspace_id=t.workspace_id AND c.project_id=t.project_id AND c.id=t.challenge_id
 LEFT JOIN public.page_inspections a ON a.task_id=t.id AND a.workspace_id=t.workspace_id AND a.project_id=t.project_id
 WHERE t.id=target AND t.status='running' AND t.attempts=claim AND t.lease_until>now()
   AND pedicule.summary_allowed(t)
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.finish_page(target uuid,claim integer,payload jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE t public.tasks;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(workspace_id::text,0)) FROM public.tasks WHERE id=target;
 SELECT * INTO t FROM public.tasks WHERE id=target AND kind='page_audit'
   AND status='running' AND attempts=claim FOR UPDATE;
 IF NOT FOUND OR t.lease_until<=clock_timestamp() THEN RETURN false; END IF;
 IF NOT pedicule.summary_allowed(t) OR NOT EXISTS(
   SELECT FROM public.site_profiles WHERE workspace_id=t.workspace_id AND project_id=t.project_id AND reviewed) THEN
   PERFORM pedicule.end_attempt(t,'cancelled','access_revoked',NULL);
   RETURN false;
 END IF;
 IF NOT EXISTS(SELECT FROM public.page_inspections i WHERE i.task_id=t.id AND i.input->>'url'=payload->>'originalUrl')
   THEN RAISE EXCEPTION 'Invalid page scope'; END IF;
 INSERT INTO public.page_versions(workspace_id,project_id,id,observed_at,data)
  VALUES(t.workspace_id,t.project_id,t.id,(payload->>'observedAt')::timestamptz,payload-'redirects'-'checks');
 INSERT INTO public.redirects(workspace_id,project_id,version_id,position,data)
  SELECT t.workspace_id,t.project_id,t.id,n,item FROM jsonb_array_elements(payload->'redirects') WITH ORDINALITY AS r(item,n);
 INSERT INTO public.audit_findings(workspace_id,project_id,version_id,position,data)
  SELECT t.workspace_id,t.project_id,t.id,n,item FROM jsonb_array_elements(payload->'checks') WITH ORDINALITY AS r(item,n);
 PERFORM pedicule.end_attempt(t,'completed',NULL,'{}'::jsonb);
 RETURN true;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.queue_page(uuid,uuid,uuid,uuid,text,jsonb,uuid),pedicule.finish_page(uuid,integer,jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.queue_page(uuid,uuid,uuid,uuid,text,jsonb,uuid) TO pedicule_runtime;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.finish_page(uuid,integer,jsonb) TO pedicule_worker;
