CREATE TABLE "keyword_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"connection_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"domain" text NOT NULL,
	"country" text NOT NULL,
	"settings" text NOT NULL,
	"period" text NOT NULL,
	"steps" jsonb NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"reserved_micros" integer NOT NULL,
	"reserved_units" integer NOT NULL,
	"spent_micros" integer DEFAULT 0 NOT NULL,
	"spent_units" integer DEFAULT 0 NOT NULL,
	"lease" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"next_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "research_status" CHECK (status in ('queued','running','complete','partial','uncertain')),
	CONSTRAINT "research_budget" CHECK (least(reserved_micros,reserved_units,spent_micros,spent_units)>=0)
);
--> statement-breakpoint
ALTER TABLE "keyword_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "keyword_runs" ADD CONSTRAINT "keyword_runs_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "keyword_history" ON "keyword_runs" USING btree ("workspace_id","project_id","country","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "active_research" ON "keyword_runs" USING btree ("workspace_id","project_id","country") WHERE status in ('queued','running','uncertain');--> statement-breakpoint
CREATE INDEX "research_due" ON "keyword_runs" USING btree ("next_at") WHERE status in ('queued','running');
--> statement-breakpoint
CREATE POLICY keyword_read ON keyword_runs FOR SELECT TO pedicule_runtime
  USING (pedicule.assigned(workspace_id,project_id));
CREATE POLICY keyword_request ON keyword_runs FOR INSERT TO pedicule_runtime
  WITH CHECK (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id)
    AND actor_id=pedicule.actor());
GRANT SELECT,INSERT ON keyword_runs TO pedicule_runtime;
--> statement-breakpoint
CREATE FUNCTION pedicule.due_keywords() RETURNS SETOF uuid
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT id FROM public.keyword_runs WHERE status IN ('queued','running')
    AND next_at<=now() ORDER BY next_at LIMIT 20
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.claim_keywords(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  r public.keyword_runs;
  c public.provider_connections;
  unpaid jsonb;
BEGIN
  SELECT * INTO r FROM public.keyword_runs WHERE id=target AND status IN ('queued','running')
    AND next_at<=now() FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT step INTO unpaid FROM jsonb_array_elements(r.steps) step WHERE step->'receipts'='[]' LIMIT 1;
  IF r.lease IS NOT NULL AND unpaid IS NOT NULL THEN
    UPDATE public.keyword_runs SET status='uncertain',lease=NULL,reserved_micros=(unpaid->>'estimate')::int,
      reserved_units=CASE WHEN unpaid->>'operation'='rank' THEN jsonb_array_length(unpaid->'keywords') ELSE 1 END
      WHERE id=target;
    RETURN NULL;
  END IF;
  PERFORM set_config('pedicule.actor',r.actor_id,true),set_config('pedicule.workspace',r.workspace_id::text,true),
    set_config('pedicule.project',r.project_id::text,true);
  SELECT * INTO c FROM public.provider_connections WHERE id=r.connection_id
    AND workspace_id=r.workspace_id AND project_id=r.project_id AND version=r.version
    AND supplier='dataforseo' AND status='verified' AND pedicule.owns(r.workspace_id)
    AND pedicule.connection_granted(workspace_id,project_id,owner_id);
  IF NOT FOUND OR (unpaid IS NOT NULL AND (r.period<>to_char(now() AT TIME ZONE 'UTC','YYYY-MM')
      OR r.created_at<now()-interval '30 minutes'
      OR NOT EXISTS (SELECT FROM public.site_profiles WHERE workspace_id=r.workspace_id AND project_id=r.project_id
        AND regexp_replace(hostname,'^www\.','')=regexp_replace(r.domain,'^www\.','')))) THEN
    UPDATE public.keyword_runs SET status='partial',lease=NULL,reserved_micros=0,reserved_units=0 WHERE id=target;
    RETURN NULL;
  END IF;
  UPDATE public.keyword_runs SET lease=gen_random_uuid(),status='running',next_at=now()+interval '3 minutes'
    WHERE id=target RETURNING lease INTO r.lease;
  RETURN jsonb_build_object('id',target,'lease',r.lease,'country',r.country,'domain',r.domain,
    'createdAt',r.created_at,'steps',r.steps,'key',jsonb_build_object('id',c.id,'ownerId',c.owner_id,
       'workspaceId',c.workspace_id,'projectId',c.project_id,'supplier',c.supplier,'version',c.version,'sealed',c.sealed));
END $$;
--> statement-breakpoint
CREATE FUNCTION pedicule.save_keywords(target uuid,token uuid,state jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  UPDATE public.keyword_runs SET steps=state->'steps',lease=NULL,status=state->>'status',
    spent_micros=(state->>'spentMicros')::int,spent_units=(state->>'spentUnits')::int,
    reserved_micros=(state->>'reservedMicros')::int,reserved_units=(state->>'reservedUnits')::int,
    next_at=now()+make_interval(secs=>(state->>'delay')::int)
    WHERE id=target AND lease=token AND status='running';
  RETURN FOUND;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.due_keywords(),pedicule.claim_keywords(uuid),pedicule.save_keywords(uuid,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.due_keywords(),pedicule.claim_keywords(uuid),pedicule.save_keywords(uuid,uuid,jsonb) TO pedicule_worker;
