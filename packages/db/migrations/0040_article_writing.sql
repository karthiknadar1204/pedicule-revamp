CREATE TABLE "article_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brief_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"data" jsonb NOT NULL,
	"run_id" uuid,
	"agent_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "article_revisions_run_id_unique" UNIQUE("run_id"),
	CONSTRAINT "brief_revision" UNIQUE("brief_id","revision"),
	CONSTRAINT "article_origin" CHECK (revision>0 and data->>'id'=id::text and data->>'briefId'=brief_id::text and (data->>'revision')::int=revision and (run_id is null)<>(agent_id is null))
);
--> statement-breakpoint
ALTER TABLE "article_revisions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "writing_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"launch_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"mode" text NOT NULL,
	"method" text,
	"limit_micros" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"stopped_at" timestamp with time zone,
	"next_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "writing_permission" CHECK ((mode='agent' and method is null and limit_micros=0) or (mode in ('once','monthly') and method is not null and method in ('batch','managed') and limit_micros between 25000 and 25000000))
);
--> statement-breakpoint
ALTER TABLE "writing_grants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "writing_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"grant_id" uuid NOT NULL,
	"brief_id" uuid NOT NULL,
	"plan" jsonb NOT NULL,
	"research_at" text NOT NULL,
	"period" text NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	"reserved_micros" integer NOT NULL,
	"spent_micros" integer DEFAULT 0 NOT NULL,
	"batch_id" text,
	"error" text,
	"receipt" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"next_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "writing_runs_batch_id_unique" UNIQUE("batch_id"),
	CONSTRAINT "one_attempt_per_grant" UNIQUE("grant_id","brief_id"),
	CONSTRAINT "writing_progress" CHECK (status in ('planned','sending','batch','uncertain','failed','completed','stopped') and (status in ('planned','sending','batch','uncertain'))=(reserved_micros>0) and spent_micros>=0 and reserved_micros>=0)
);
--> statement-breakpoint
ALTER TABLE "writing_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "article_revisions" ADD CONSTRAINT "article_revisions_brief_id_content_briefs_id_fk" FOREIGN KEY ("brief_id") REFERENCES "public"."content_briefs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article_revisions" ADD CONSTRAINT "article_revisions_run_id_writing_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."writing_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "writing_grants" ADD CONSTRAINT "writing_launch" FOREIGN KEY ("workspace_id","project_id","launch_id") REFERENCES "public"."tasks"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "writing_runs" ADD CONSTRAINT "writing_runs_grant_id_writing_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."writing_grants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "writing_runs" ADD CONSTRAINT "writing_runs_brief_id_content_briefs_id_fk" FOREIGN KEY ("brief_id") REFERENCES "public"."content_briefs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "active_writing" ON "writing_grants" USING btree ("workspace_id","project_id") WHERE stopped_at is null;--> statement-breakpoint
CREATE UNIQUE INDEX "one_writer" ON "writing_runs" USING btree ("brief_id") WHERE status in ('planned','sending','batch','uncertain');--> statement-breakpoint
CREATE INDEX "writing_due" ON "writing_runs" USING btree ("next_at") WHERE status in ('planned','sending','batch');
--> statement-breakpoint
CREATE POLICY read_writing ON writing_grants FOR SELECT TO pedicule_runtime
  USING (pedicule.assigned(workspace_id,project_id));
CREATE POLICY authorize_writing ON writing_grants FOR INSERT TO pedicule_runtime
  WITH CHECK (pedicule.owns(workspace_id) AND actor_id=pedicule.actor()
    AND pedicule.content_authorized(workspace_id,project_id)
    AND EXISTS (SELECT FROM content_connections c WHERE c.launch_id=writing_grants.launch_id));
CREATE POLICY manage_writing ON writing_grants FOR UPDATE TO pedicule_runtime
  USING (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id));
CREATE POLICY read_runs ON writing_runs FOR SELECT TO pedicule_runtime
  USING (EXISTS (SELECT FROM writing_grants g WHERE g.id=grant_id));
CREATE POLICY reserve_writing ON writing_runs FOR INSERT TO pedicule_runtime
  WITH CHECK (status='planned' AND spent_micros=0 AND EXISTS (
    SELECT FROM writing_grants g JOIN content_briefs b ON b.grant_id=g.launch_id
    WHERE b.id=writing_runs.brief_id AND g.id=writing_runs.grant_id AND g.stopped_at IS NULL
      AND pedicule.owns(g.workspace_id) AND g.actor_id=pedicule.actor() AND g.mode<>'agent'
      AND reserved_micros=CASE g.method WHEN 'batch' THEN 25000 ELSE 50000 END
      AND pedicule.content_authorized(g.workspace_id,g.project_id)));
CREATE POLICY read_drafts ON article_revisions FOR SELECT TO pedicule_runtime
  USING (EXISTS (SELECT FROM content_briefs b WHERE b.id=brief_id));
CREATE POLICY submit_drafts ON article_revisions FOR INSERT TO pedicule_runtime
  WITH CHECK (run_id IS NULL AND data->>'method'='agent' AND EXISTS (
    SELECT FROM content_briefs b JOIN writing_grants g ON b.grant_id=g.launch_id
    JOIN agent_grants a ON (a.workspace_id,a.project_id)=(b.workspace_id,b.project_id)
    WHERE b.id=brief_id AND a.id=agent_id AND g.stopped_at IS NULL AND a.revoked_at IS NULL
      AND a.expires_at>now() AND 'drafts'=ANY(a.scopes) AND a.owner_id=pedicule.actor()
      AND pedicule.owns(b.workspace_id) AND pedicule.content_authorized(b.workspace_id,b.project_id)));
GRANT SELECT,INSERT,UPDATE(stopped_at,next_at) ON writing_grants TO pedicule_runtime;
GRANT SELECT,INSERT ON writing_runs,article_revisions TO pedicule_runtime;
--> statement-breakpoint
CREATE FUNCTION pedicule.retire_writing() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  UPDATE public.writing_grants SET stopped_at=now()
    WHERE launch_id=OLD.launch_id AND stopped_at IS NULL;
  RETURN NULL;
END $$;
CREATE TRIGGER retire_writing AFTER UPDATE ON content_connections FOR EACH ROW
  WHEN (OLD.launch_id IS DISTINCT FROM NEW.launch_id OR (OLD.queue_revoked_at IS NULL AND NEW.queue_revoked_at IS NOT NULL))
  EXECUTE FUNCTION pedicule.retire_writing();
CREATE TRIGGER remove_writing AFTER DELETE ON content_connections FOR EACH ROW EXECUTE FUNCTION pedicule.retire_writing();
--> statement-breakpoint
CREATE FUNCTION pedicule.writing_schedules()
RETURNS TABLE(id uuid,workspace_id uuid,project_id uuid,actor_id text)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT g.id,g.workspace_id,g.project_id,g.actor_id FROM public.writing_grants g
  JOIN public.workspaces w ON w.id=g.workspace_id AND w.owner_id=g.actor_id
  WHERE g.mode='monthly' AND g.stopped_at IS NULL AND g.next_at<=now()
  ORDER BY g.next_at,g.id LIMIT 12
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.due_writing() RETURNS SETOF uuid
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT id FROM public.writing_runs WHERE status IN ('planned','sending','batch')
    AND next_at<=now() ORDER BY next_at,id LIMIT 12
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.writing_allowed(r public.writing_runs)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM public.writing_grants g JOIN public.content_briefs b ON b.grant_id=g.launch_id
    JOIN public.brief_research s ON s.brief_id=b.id
    JOIN public.workspaces w ON w.id=g.workspace_id AND w.owner_id=g.actor_id
    WHERE b.id=r.brief_id AND g.id=r.grant_id AND g.stopped_at IS NULL
      AND s.sheet->>'status'='ready' AND s.sheet->>'createdAt'=r.research_at
      AND (s.sheet->>'expiresAt')::timestamptz>now() AND pedicule.research_allowed(b)
      AND NOT EXISTS (SELECT FROM public.article_revisions a WHERE a.brief_id=b.id)
  )
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.claim_writing(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r public.writing_runs; g public.writing_grants; payload jsonb;
BEGIN
  SELECT * INTO g FROM public.writing_grants WHERE id=(SELECT grant_id FROM public.writing_runs WHERE id=target);
  IF NOT FOUND OR NOT pg_try_advisory_xact_lock(hashtextextended(g.workspace_id::text,0)) THEN RETURN NULL; END IF;
  SELECT * INTO r FROM public.writing_runs WHERE id=target AND status IN ('planned','sending','batch') AND next_at<=now() FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF r.status='sending' OR (r.status='batch' AND r.created_at<now()-interval '36 hours') THEN
    UPDATE public.writing_runs SET status='uncertain',error='Receipt unavailable. No automatic retry.' WHERE id=target;
    RETURN NULL;
  END IF;
  IF pedicule.writing_allowed(r) THEN
    SELECT jsonb_build_object('brief',b.data||jsonb_build_object('research',s.sheet),'plan',r.plan,'baseRevision',0,
      'company',p.company,'description',p.description,'language',p.language) INTO payload
      FROM public.content_briefs b JOIN public.brief_research s ON s.brief_id=b.id
      JOIN public.site_profiles p USING (workspace_id,project_id) WHERE b.id=r.brief_id;
  END IF;
  IF r.status='planned' THEN
    IF payload IS NULL OR r.period<>to_char(now() AT TIME ZONE 'UTC','YYYY-MM') OR NOT EXISTS (
      SELECT FROM public.funding_entitlements e WHERE e.workspace_id=g.workspace_id AND e.funding='trial' AND e.enabled
    ) THEN
      UPDATE public.writing_runs SET status='stopped',reserved_micros=0,error='Authorization or research changed before writing.' WHERE id=target;
      RETURN NULL;
    END IF;
    UPDATE public.writing_runs SET status='sending',next_at=now()+interval '4 minutes' WHERE id=target;
  ELSE
    UPDATE public.writing_runs SET next_at=now()+interval '30 seconds' WHERE id=target;
  END IF;
  RETURN jsonb_build_object('task',payload,'method',g.method,'batchId',r.batch_id);
END $$;
--> statement-breakpoint
CREATE FUNCTION pedicule.register_batch(target uuid,batch text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  UPDATE public.writing_runs r SET status='batch',batch_id=batch,next_at=now()+interval '15 seconds'
    FROM public.writing_grants g WHERE r.id=target AND r.grant_id=g.id AND r.status='sending' AND g.method='batch'
    AND batch ~ '^batch_[a-zA-Z0-9_-]{1,200}$';
  RETURN FOUND;
END $$;
--> statement-breakpoint
CREATE FUNCTION pedicule.finish_writing(target uuid,usage_data jsonb,draft jsonb,problem text,uncertain boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r public.writing_runs; g public.writing_grants; state text; charge integer;
BEGIN
  SELECT * INTO g FROM public.writing_grants WHERE id=(SELECT grant_id FROM public.writing_runs WHERE id=target);
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(g.workspace_id::text,0));
  SELECT * INTO r FROM public.writing_runs WHERE id=target AND status IN ('sending','batch') FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  charge:=coalesce((usage_data->>'costMicros')::int,0);
  IF uncertain THEN
    UPDATE public.writing_runs SET status='uncertain',error='Receipt unavailable. No automatic retry.' WHERE id=target;
    RETURN true;
  END IF;
  IF NOT pedicule.writing_allowed(r) THEN
    state:='stopped'; problem:='Authorization or evidence changed. The draft was withheld.';
  ELSIF draft IS NULL OR usage_data IS NULL OR problem IS NOT NULL THEN
    state:='failed';
  ELSE
    IF draft->>'method' IS DISTINCT FROM g.method OR draft->>'researchAt' IS DISTINCT FROM r.research_at
      OR draft->'receipt' IS DISTINCT FROM usage_data OR draft->'plan' IS DISTINCT FROM r.plan THEN RETURN false; END IF;
    INSERT INTO public.article_revisions(id,brief_id,revision,data,run_id)
      VALUES ((draft->>'id')::uuid,r.brief_id,1,draft,target);
    state:='completed';
  END IF;
  UPDATE public.writing_runs SET status=state,error=problem,receipt=usage_data,
    reserved_micros=0,spent_micros=charge WHERE id=target;
  RETURN true;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.retire_writing(),pedicule.writing_schedules(),pedicule.due_writing(),
  pedicule.writing_allowed(public.writing_runs),pedicule.claim_writing(uuid),pedicule.register_batch(uuid,text),
  pedicule.finish_writing(uuid,jsonb,jsonb,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.writing_schedules() TO pedicule_runtime;
GRANT EXECUTE ON FUNCTION pedicule.due_writing(),pedicule.claim_writing(uuid),pedicule.register_batch(uuid,text),
  pedicule.finish_writing(uuid,jsonb,jsonb,text,boolean) TO pedicule_worker;
