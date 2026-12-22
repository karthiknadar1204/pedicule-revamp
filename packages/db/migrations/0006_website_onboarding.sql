CREATE TABLE "verification_challenges" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"hostname" text NOT NULL,
	"method" text NOT NULL,
	"value" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone DEFAULT now()+interval '24 hours' NOT NULL,
	"verified_at" timestamp with time zone,
	"last_error" text,
	"checked_at" timestamp with time zone,
	CONSTRAINT "verification_challenges_value_unique" UNIQUE("value"),
	CONSTRAINT "project_host_challenge" UNIQUE("workspace_id","project_id","hostname"),
	CONSTRAINT "proof_method" CHECK ("verification_challenges"."method" in ('dns','file'))
);
--> statement-breakpoint
ALTER TABLE "verification_challenges" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "products" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "products_workspace_id_project_id_id_pk" PRIMARY KEY("workspace_id","project_id","id"),
	CONSTRAINT "product_name" UNIQUE("workspace_id","project_id","name")
);
--> statement-breakpoint
ALTER TABLE "products" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "project_domains" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"hostname" text NOT NULL,
	CONSTRAINT "project_domains_workspace_id_project_id_hostname_pk" PRIMARY KEY("workspace_id","project_id","hostname")
);
--> statement-breakpoint
ALTER TABLE "project_domains" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "site_profiles" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"hostname" text NOT NULL,
	"url" text NOT NULL,
	"company" text DEFAULT '' NOT NULL,
	"market" text DEFAULT '' NOT NULL,
	"language" text DEFAULT '' NOT NULL,
	"time_zone" text DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"exclusions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reviewed" boolean DEFAULT false NOT NULL,
	"edited_at" timestamp with time zone,
	CONSTRAINT "site_profiles_workspace_id_project_id_pk" PRIMARY KEY("workspace_id","project_id")
);
--> statement-breakpoint
ALTER TABLE "site_profiles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "site_reads" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"task_id" uuid PRIMARY KEY NOT NULL,
	"data" jsonb NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "site_reads" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "kind" text DEFAULT 'summary' NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "challenge_id" uuid;--> statement-breakpoint
ALTER TABLE "verification_challenges" ADD CONSTRAINT "verification_challenges_workspace_id_project_id_hostname_project_domains_workspace_id_project_id_hostname_fk" FOREIGN KEY ("workspace_id","project_id","hostname") REFERENCES "public"."project_domains"("workspace_id","project_id","hostname") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_workspace_id_project_id_site_profiles_workspace_id_project_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."site_profiles"("workspace_id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_domains" ADD CONSTRAINT "project_domains_workspace_id_project_id_site_profiles_workspace_id_project_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."site_profiles"("workspace_id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_profiles" ADD CONSTRAINT "site_profiles_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "task_project_id" UNIQUE("workspace_id","project_id","id");--> statement-breakpoint
ALTER TABLE "site_reads" ADD CONSTRAINT "site_reads_workspace_id_project_id_task_id_tasks_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","task_id") REFERENCES "public"."tasks"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "site_hostname_idx" ON "site_profiles" USING btree ("workspace_id","hostname");--> statement-breakpoint
CREATE INDEX "project_read_idx" ON "site_reads" USING btree ("workspace_id","project_id","read_at");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "task_kind" CHECK ("tasks"."kind" in ('summary','site_read','verification') and ("tasks"."kind" = 'verification') = ("tasks"."challenge_id" is not null));
--> statement-breakpoint
CREATE FUNCTION pedicule.manages_site(w uuid,p uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT pedicule.assigned(w,p) AND pedicule.role_for(w) IN ('owner','admin')
$$;
--> statement-breakpoint
CREATE POLICY read_profile ON site_profiles FOR SELECT TO pedicule_runtime USING (reviewed AND pedicule.assigned(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY edit_profile ON site_profiles TO pedicule_runtime USING (pedicule.manages_site(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY read_domains ON project_domains FOR SELECT TO pedicule_runtime USING (
  EXISTS (SELECT FROM site_profiles s WHERE s.workspace_id=project_domains.workspace_id AND s.project_id=project_domains.project_id)
);
--> statement-breakpoint
CREATE POLICY edit_domains ON project_domains TO pedicule_runtime USING (pedicule.manages_site(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY read_products ON products FOR SELECT TO pedicule_runtime USING (
  EXISTS (SELECT FROM site_profiles s WHERE s.workspace_id=products.workspace_id AND s.project_id=products.project_id)
);
--> statement-breakpoint
CREATE POLICY edit_products ON products TO pedicule_runtime USING (pedicule.manages_site(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY edit_proofs ON verification_challenges TO pedicule_runtime USING (pedicule.manages_site(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY preview_results ON site_reads FOR SELECT TO pedicule_runtime USING (pedicule.manages_site(workspace_id,project_id));
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE ON site_profiles TO pedicule_runtime;
--> statement-breakpoint
GRANT SELECT,INSERT,DELETE ON project_domains TO pedicule_runtime;
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE,DELETE ON products TO pedicule_runtime;
--> statement-breakpoint
GRANT SELECT, DELETE, INSERT (workspace_id,project_id,hostname,method,value) ON verification_challenges TO pedicule_runtime;
--> statement-breakpoint
GRANT SELECT ON site_reads TO pedicule_runtime;
--> statement-breakpoint
CREATE FUNCTION pedicule.current_proof(w uuid,p uuid,h text) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS(
    SELECT FROM public.verification_challenges c
    WHERE workspace_id=w AND project_id=p AND hostname=h AND verified_at IS NOT NULL
      AND last_error IS NULL AND expires_at>now()
      AND NOT EXISTS (
        SELECT FROM public.tasks t WHERE t.workspace_id=w AND t.project_id=p
          AND t.challenge_id=c.id AND t.status='review' AND t.finished_at>c.checked_at
      )
  )
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.host_verified(w uuid,p uuid,h text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT pedicule.assigned(w,p) AND pedicule.current_proof(w,p,h)
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.monitoring_allowed(w uuid,p uuid,h text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM public.project_service_grants g WHERE g.workspace_id=w AND g.project_id=p
      AND pedicule.actor() IS NULL AND pedicule.in_workspace(w)
      AND p::text=current_setting('pedicule.project',true)
      AND g.id::text=current_setting('pedicule.grant',true)
  ) AND pedicule.current_proof(w,p,h)
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.queue_site(w uuid,p uuid,proof uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  job_kind text := CASE WHEN proof IS NULL THEN 'site_read' ELSE 'verification' END;
  limit_per_hour integer := CASE WHEN proof IS NULL THEN 5 ELSE 20 END;
BEGIN
  IF pedicule.manages_site(w,p) IS NOT TRUE THEN RETURN 'forbidden'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(w::text,0));
  IF NOT EXISTS (SELECT FROM public.site_profiles WHERE workspace_id=w AND project_id=p) THEN RETURN 'unknown'; END IF;
  IF proof IS NOT NULL AND NOT EXISTS (
    SELECT FROM public.verification_challenges WHERE workspace_id=w AND project_id=p
      AND id=proof AND expires_at>clock_timestamp()
  ) THEN RETURN 'unknown'; END IF;
  IF EXISTS(SELECT FROM public.tasks WHERE workspace_id=w AND project_id=p
    AND kind=job_kind AND challenge_id IS NOT DISTINCT FROM proof AND status IN ('queued','running'))
    THEN RETURN 'pending'; END IF;
  IF (SELECT count(*) FROM public.tasks WHERE workspace_id=w AND project_id=p
    AND kind=job_kind AND created_at>now()-interval '1 hour') >= limit_per_hour
    THEN RETURN 'limited'; END IF;
  INSERT INTO public.tasks (workspace_id,project_id,requester_id,request_key,period,kind,challenge_id)
    VALUES (w,p,pedicule.actor(),gen_random_uuid(),'all',job_kind,proof);
  RETURN 'queued';
END
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.site_progress(w uuid,p uuid) RETURNS TABLE(challenge_id uuid,status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT DISTINCT ON(t.challenge_id) t.challenge_id,t.status FROM public.tasks t
    WHERE t.workspace_id=w AND t.project_id=p AND t.kind<>'summary'
    AND pedicule.manages_site(w,p)
    ORDER BY t.challenge_id,t.created_at DESC
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.summary_allowed(t public.tasks) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM public.workspaces w
    JOIN public."user" u ON u.id=t.requester_id AND u.email_verified
    WHERE w.id=t.workspace_id AND (w.owner_id=u.id OR EXISTS (
      SELECT FROM public.project_access a JOIN public.workspace_members m USING (workspace_id,user_id)
      WHERE a.workspace_id=w.id AND a.project_id=t.project_id AND a.user_id=u.id
        AND (t.kind='summary' OR m.role='admin')
    ))
  )
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.lease_jobs() RETURNS TABLE(task_id uuid,version integer,kind text)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT d.task_id,d.version,t.kind FROM pedicule.lease_deliveries() d JOIN public.tasks t ON t.id=d.task_id
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.site_input(target uuid,claim integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT CASE
    WHEN t.kind='site_read' THEN jsonb_build_object('kind',t.kind,'url',s.url)
    WHEN t.kind='verification' AND c.expires_at>now()
      THEN jsonb_build_object('kind',t.kind,'hostname',c.hostname,'method',c.method,'value',c.value)
  END
  FROM public.tasks t JOIN public.site_profiles s USING(workspace_id,project_id)
  LEFT JOIN public.verification_challenges c ON c.workspace_id=t.workspace_id AND c.project_id=t.project_id AND c.id=t.challenge_id
  WHERE t.id=target AND t.status='running' AND t.attempts=claim AND t.lease_until>now()
    AND pedicule.summary_allowed(t)
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.finish_site(target uuid,claim integer,payload jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  t public.tasks%ROWTYPE;
  proof text := payload->>'proof';
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(workspace_id::text,0)) FROM public.tasks WHERE id=target;
  SELECT * INTO t FROM public.tasks WHERE id=target AND kind<>'summary'
    AND status='running' AND attempts=claim FOR UPDATE;
  IF NOT FOUND OR t.lease_until<=clock_timestamp() THEN RETURN false; END IF;
  IF NOT pedicule.summary_allowed(t) OR payload IS NULL THEN
    PERFORM pedicule.end_attempt(t,'cancelled','access_revoked',NULL);
    RETURN false;
  END IF;
  IF t.kind='site_read' THEN
    IF NOT EXISTS (SELECT FROM public.site_profiles WHERE workspace_id=t.workspace_id AND project_id=t.project_id AND url=payload->>'originalUrl')
      THEN RAISE EXCEPTION 'Invalid read scope'; END IF;
    INSERT INTO public.site_reads(workspace_id,project_id,task_id,data) VALUES(t.workspace_id,t.project_id,t.id,payload);
  ELSE
    IF proof IS NULL OR proof NOT IN ('valid','missing','unavailable') THEN RAISE EXCEPTION 'Invalid proof status'; END IF;
    UPDATE public.verification_challenges SET checked_at=clock_timestamp(),
      verified_at=CASE WHEN proof='valid' THEN clock_timestamp() ELSE verified_at END,
      last_error=CASE WHEN proof<>'valid' THEN proof END,
      expires_at=CASE WHEN proof='valid' THEN clock_timestamp()+interval '7 days' ELSE expires_at END
      WHERE workspace_id=t.workspace_id AND project_id=t.project_id AND id=t.challenge_id AND expires_at>clock_timestamp();
    IF NOT FOUND THEN
      PERFORM pedicule.end_attempt(t,'cancelled','proof_expired',NULL);
      RETURN false;
    END IF;
  END IF;
  PERFORM pedicule.end_attempt(t,'completed',NULL,'{}'::jsonb);
  RETURN true;
END
$$;
--> statement-breakpoint
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA pedicule FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.manages_site(uuid,uuid),pedicule.host_verified(uuid,uuid,text),
  pedicule.queue_site(uuid,uuid,uuid),pedicule.site_progress(uuid,uuid) TO pedicule_runtime;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.monitoring_allowed(uuid,uuid,text),pedicule.lease_jobs(),pedicule.site_input(uuid,integer),pedicule.finish_site(uuid,integer,jsonb) TO pedicule_worker;
--> statement-breakpoint
CREATE FUNCTION pedicule.claim_job(target uuid,expected_queue text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF EXISTS(SELECT FROM public.tasks WHERE id=target AND
    ((kind='summary' AND expected_queue='analysis') OR (kind IN ('site_read','verification') AND expected_queue='website')))
    THEN RETURN pedicule.claim_task(target); END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
ALTER FUNCTION pedicule.finish_summary(uuid,integer,boolean) RENAME TO finish_attempt;
--> statement-breakpoint
CREATE FUNCTION pedicule.finish_summary(target uuid,claim integer,failed boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF failed OR EXISTS(SELECT FROM public.tasks WHERE id=target AND kind='summary') THEN
    RETURN pedicule.finish_attempt(target,claim,failed);
  END IF;
  RETURN false;
END
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION pedicule.claim_task(uuid),pedicule.finish_attempt(uuid,integer,boolean),pedicule.lease_deliveries() FROM pedicule_worker;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.claim_job(uuid,text),pedicule.finish_summary(uuid,integer,boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.claim_job(uuid,text),pedicule.finish_summary(uuid,integer,boolean) TO pedicule_worker;
