CREATE TABLE "content_connections" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"repository" jsonb NOT NULL,
	"launch_id" uuid,
	CONSTRAINT "content_connections_workspace_id_project_id_pk" PRIMARY KEY("workspace_id","project_id"),
	CONSTRAINT "content_repository_status" CHECK (coalesce("content_connections"."repository"#>>'{report,status}', '') in ('ready','blog_required','attention'))
);
--> statement-breakpoint
ALTER TABLE "content_connections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tasks" DROP CONSTRAINT "task_kind";--> statement-breakpoint
ALTER TABLE "content_connections" ADD CONSTRAINT "content_connections_launch_id_tasks_id_fk" FOREIGN KEY ("launch_id") REFERENCES "public"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_connections" ADD CONSTRAINT "content_connection_site" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."site_profiles"("workspace_id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "content_installation" ON "content_connections" USING btree (("repository"->>'installationId'));--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "task_kind" CHECK ("tasks"."kind" in ('summary','site_read','verification','page_audit','site_crawl','content_launch') and ("tasks"."kind" = 'verification') = ("tasks"."challenge_id" is not null));
--> statement-breakpoint
CREATE POLICY read_content ON content_connections FOR SELECT TO pedicule_runtime
  USING (pedicule.assigned(workspace_id,project_id));
CREATE POLICY manage_content ON content_connections TO pedicule_runtime
  USING (pedicule.manages_site(workspace_id,project_id));
GRANT SELECT, DELETE, INSERT(workspace_id,project_id,repository), UPDATE(repository)
  ON content_connections TO pedicule_runtime;
CREATE POLICY read_launch ON tasks FOR SELECT TO pedicule_runtime
  USING (kind='content_launch' AND pedicule.assigned(workspace_id,project_id));
--> statement-breakpoint
CREATE FUNCTION pedicule.reset_launch() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE t public.tasks;
BEGIN
  IF TG_OP='UPDATE' AND NEW.repository=OLD.repository THEN RETURN NEW; END IF;
  SELECT * INTO t FROM public.tasks WHERE id=OLD.launch_id AND workspace_id=OLD.workspace_id
    AND project_id=OLD.project_id AND kind='content_launch' AND status IN ('queued','running') FOR UPDATE;
  IF FOUND THEN PERFORM pedicule.end_attempt(t,'cancelled','repository_changed',NULL); END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  NEW.launch_id:=NULL;
  RETURN NEW;
END $$;
CREATE TRIGGER reset_launch BEFORE UPDATE OF repository OR DELETE ON content_connections
  FOR EACH ROW EXECUTE FUNCTION pedicule.reset_launch();
--> statement-breakpoint
CREATE FUNCTION pedicule.invalidate_github(installation bigint, repositories bigint[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE removed integer;
BEGIN
  DELETE FROM public.content_connections WHERE repository->>'installationId'=installation::text
    AND (repositories IS NULL OR (repository->>'repositoryId')::bigint=ANY(repositories));
  GET DIAGNOSTICS removed=ROW_COUNT;
  RETURN removed;
END $$;
--> statement-breakpoint
CREATE FUNCTION pedicule.launch_ready(w uuid,p uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM public.site_profiles s
    JOIN public.content_connections r USING(workspace_id,project_id)
    JOIN public.property_links l USING(workspace_id,project_id)
    JOIN public.sync_cursors g ON g.link_id=l.id
    JOIN LATERAL (
      SELECT c.checkpoint,t.status FROM public.site_crawls c JOIN public.tasks t ON t.id=c.task_id
      WHERE c.workspace_id=w AND c.project_id=p ORDER BY c.created_at DESC LIMIT 1
    ) last_crawl ON last_crawl.status='completed'
    WHERE s.workspace_id=w AND s.project_id=p
      AND (session_user='pedicule_worker' OR pedicule.assigned(w,p))
      AND pedicule.current_proof(w,p,s.hostname)
      AND s.url=last_crawl.checkpoint->>'url' AND s.exclusions=last_crawl.checkpoint->'exclusions'
      AND r.repository#>>'{report,status}' IN ('ready','blog_required')
      AND l.service='search' AND l.unlinked_at IS NULL AND g.status<>'failed'
      AND pedicule.google_link_error(l.id) IS NULL
      AND CASE WHEN starts_with(l.property->>'id','sc-domain:') THEN
          right('.'||s.hostname,length(l.property->>'id')-9)='.'||lower(substr(l.property->>'id',11))
        ELSE starts_with(s.url,rtrim(l.property->>'id','/')||'/') OR s.url=l.property->>'id' END
  )
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.queue_launch(w uuid,p uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r public.content_connections; job uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(w::text,0));
  IF pedicule.manages_site(w,p) IS NOT TRUE THEN RETURN false; END IF;
  SELECT * INTO r FROM public.content_connections WHERE workspace_id=w AND project_id=p FOR UPDATE;
  IF NOT FOUND OR NOT pedicule.launch_ready(w,p) THEN RETURN false; END IF;
  IF EXISTS (SELECT FROM public.tasks WHERE id=r.launch_id AND status IN ('queued','running','completed'))
    THEN RETURN true; END IF;
  INSERT INTO public.tasks(workspace_id,project_id,requester_id,request_key,kind,period)
    VALUES(w,p,pedicule.actor(),gen_random_uuid(),'content_launch','all') RETURNING id INTO job;
  UPDATE public.content_connections SET launch_id=job WHERE workspace_id=w AND project_id=p;
  RETURN true;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.claim_job(target uuid,expected_queue text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE job_kind text; claim integer;
BEGIN
  SELECT kind INTO job_kind FROM public.tasks WHERE id=target AND
    ((kind='summary' AND expected_queue='analysis') OR
     (kind IN ('site_read','verification','page_audit','site_crawl','content_launch') AND expected_queue='website'));
  IF NOT FOUND THEN RETURN NULL; END IF;
  claim:=pedicule.claim_task(target);
  IF claim IS NOT NULL AND job_kind IN ('site_crawl','content_launch') THEN
    UPDATE public.tasks SET lease_until=clock_timestamp()+interval '120 seconds' WHERE id=target;
  END IF;
  RETURN claim;
END $$;
--> statement-breakpoint
ALTER FUNCTION pedicule.site_input(uuid,integer) RENAME TO crawl_input;
REVOKE EXECUTE ON FUNCTION pedicule.crawl_input(uuid,integer) FROM pedicule_worker;
CREATE FUNCTION pedicule.site_input(target uuid,claim integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE t public.tasks;
BEGIN
  SELECT * INTO t FROM public.tasks WHERE id=target AND status='running' AND attempts=claim AND lease_until>now();
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF t.kind<>'content_launch' THEN RETURN pedicule.crawl_input(target,claim); END IF;
  IF NOT pedicule.summary_allowed(t) OR NOT pedicule.launch_ready(t.workspace_id,t.project_id) THEN RETURN NULL; END IF;
  RETURN (SELECT jsonb_build_object('kind','content_launch','repository',r.repository)
    FROM public.content_connections r WHERE r.workspace_id=t.workspace_id AND r.project_id=t.project_id AND r.launch_id=target);
END $$;
--> statement-breakpoint
CREATE FUNCTION pedicule.finish_launch(target uuid,claim integer,outcome text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE t public.tasks;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(workspace_id::text,0)) FROM public.tasks WHERE id=target;
  PERFORM 1 FROM public.content_connections WHERE launch_id=target FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO t FROM public.tasks WHERE id=target AND kind='content_launch' AND status='running'
    AND attempts=claim FOR UPDATE;
  IF NOT FOUND OR t.lease_until<=clock_timestamp() THEN RETURN false; END IF;
  IF outcome='revoked' THEN
    DELETE FROM public.content_connections WHERE launch_id=target;
    RETURN true;
  END IF;
  IF outcome='changed' THEN
    UPDATE public.content_connections SET repository=jsonb_set(repository,'{report}',(repository->'report')
      ||jsonb_build_object('status','attention','reason','The repository changed. Check it again before activation.'))
      WHERE launch_id=target;
    RETURN true;
  END IF;
  IF outcome IS DISTINCT FROM 'ready' OR NOT pedicule.summary_allowed(t) OR NOT pedicule.launch_ready(t.workspace_id,t.project_id) THEN
    PERFORM pedicule.end_attempt(t,'cancelled','access_revoked',NULL);
    RETURN false;
  END IF;
  PERFORM pedicule.end_attempt(t,'completed',NULL,'{}'::jsonb);
  RETURN true;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.reset_launch(),pedicule.invalidate_github(bigint,bigint[]),
  pedicule.launch_ready(uuid,uuid),pedicule.queue_launch(uuid,uuid),pedicule.site_input(uuid,integer),
  pedicule.finish_launch(uuid,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.invalidate_github(bigint,bigint[]),pedicule.queue_launch(uuid,uuid),
  pedicule.launch_ready(uuid,uuid) TO pedicule_runtime;
GRANT EXECUTE ON FUNCTION pedicule.site_input(uuid,integer),pedicule.finish_launch(uuid,integer,text) TO pedicule_worker;
