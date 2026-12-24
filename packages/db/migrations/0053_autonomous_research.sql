ALTER TABLE "keyword_runs" ADD COLUMN "analysis_id" uuid;--> statement-breakpoint
ALTER TABLE "content_intelligence" ADD COLUMN "research" jsonb;--> statement-breakpoint
ALTER TABLE "content_intelligence" ADD COLUMN "research_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "keyword_runs" ADD CONSTRAINT "keyword_runs_analysis_id_content_intelligence_id_fk" FOREIGN KEY ("analysis_id") REFERENCES "public"."content_intelligence"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "research_cycle_due" ON "content_intelligence" USING btree ("research_due_at") WHERE "content_intelligence"."stopped_at" is null and "content_intelligence"."research_due_at" is not null;
--> statement-breakpoint
GRANT SELECT(research,research_due_at), INSERT(research,research_due_at) ON content_intelligence TO pedicule_runtime;
CREATE FUNCTION pedicule.due_keyword_cycles()
RETURNS TABLE(id uuid,workspace_id uuid,project_id uuid,actor_id text)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT i.id,i.workspace_id,i.project_id,i.actor_id FROM public.content_intelligence i
  WHERE i.research_due_at<=now() AND i.due_at IS NULL AND i.stopped_at IS NULL
    AND i.error IS NULL AND NOT EXISTS (SELECT FROM public.keyword_runs k
      WHERE k.analysis_id=i.id AND k.status IN ('queued','running'))
  ORDER BY i.research_due_at,i.id LIMIT 8
$$;
CREATE FUNCTION pedicule.lock_keyword_cycle(target uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE i public.content_intelligence;
BEGIN
  SELECT * INTO i FROM public.content_intelligence c
    WHERE c.id=target AND c.research_due_at<=now() AND c.due_at IS NULL
      AND c.error IS NULL AND c.stopped_at IS NULL
      AND pedicule.in_project(c.workspace_id,c.project_id) AND c.actor_id=pedicule.actor()
      AND pedicule.owns(c.workspace_id) FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('state',i.research,'context',i.context,'discovery',i.discovery,
    'authorized',pedicule.analysis_active(i) AND NOT EXISTS(
       SELECT FROM jsonb_each(i.context->'modelRoutes') AS role
       WHERE pedicule.analysis_route(i.id,role.key,0) IS NULL));
END $$;
CREATE FUNCTION pedicule.update_keyword_cycle(target uuid,stage jsonb,wake timestamptz,refresh jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  UPDATE public.content_intelligence i SET research=stage,research_due_at=wake,
     context=CASE WHEN refresh IS NULL THEN i.context ELSE i.context || refresh END,
     due_at=CASE WHEN refresh IS NOT NULL THEN now() END,
     attempts=CASE WHEN refresh IS NOT NULL THEN 0 ELSE attempts END,
     profile=CASE WHEN refresh IS NOT NULL AND stage->>'phase'='discovery' THEN NULL ELSE i.profile END,
     stopped_at=CASE WHEN stage->>'phase'='complete' THEN now() END
  WHERE i.id=target AND i.stopped_at IS NULL AND i.research IS NOT NULL AND i.due_at IS NULL
    AND pedicule.owns(i.workspace_id) AND i.actor_id=pedicule.actor() AND pedicule.in_project(i.workspace_id,i.project_id)
    AND (stage->>'phase'='blocked' OR pedicule.analysis_active(i))
    AND (refresh IS NULL OR refresh - ARRAY['cycle','topics','pages','difficultyCeiling','minVolume','exhaustedSeeds','measuredSeeds','company','description']::text[]='{}'::jsonb)
    AND i.research->>'connectionId'=stage->>'connectionId' AND i.research->>'version'=stage->>'version'
    AND i.research->>'mode'=stage->>'mode';
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION pedicule.due_keyword_cycles(),pedicule.lock_keyword_cycle(uuid),pedicule.update_keyword_cycle(uuid,jsonb,timestamptz,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.due_keyword_cycles(),pedicule.lock_keyword_cycle(uuid),pedicule.update_keyword_cycle(uuid,jsonb,timestamptz,jsonb) TO pedicule_runtime;
--> statement-breakpoint
DROP TRIGGER activate_research ON content_intelligence;
CREATE TRIGGER activate_research AFTER UPDATE OF discovery ON content_intelligence FOR EACH ROW
 WHEN (NEW.discovery IS NOT NULL AND OLD.discovery IS NULL AND NEW.research IS NULL) EXECUTE FUNCTION pedicule.after_analysis();
CREATE TRIGGER activate_measured_research AFTER UPDATE OF research ON content_intelligence FOR EACH ROW
 WHEN (NEW.research->>'phase'='waiting' AND OLD.research->>'phase' IS DISTINCT FROM 'waiting'
 AND OLD.research->>'previousAdded' IS NULL) EXECUTE FUNCTION pedicule.after_analysis();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.claim_keywords(target uuid) RETURNS jsonb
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
      OR (r.analysis_id IS NOT NULL AND NOT EXISTS (
        SELECT FROM public.content_intelligence i WHERE i.id=r.analysis_id
          AND (i.workspace_id,i.project_id,i.actor_id)=(r.workspace_id,r.project_id,r.actor_id)
          AND i.research->>'runId'=r.id::text AND i.research->>'phase'='measuring'
          AND i.research->>'connectionId'=r.connection_id::text AND i.research->>'version'=r.version::text
          AND pedicule.analysis_active(i)))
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
CREATE OR REPLACE FUNCTION pedicule.research_allowed(b public.content_briefs) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM public.actions a JOIN public.content_connections c USING(workspace_id,project_id)
    WHERE (a.workspace_id,a.project_id,a.id)=(b.workspace_id,b.project_id,b.action_id)
      AND a.status='accepted' AND c.launch_id=b.grant_id AND c.queue_revoked_at IS NULL
  ) AND NOT EXISTS (
    SELECT FROM public.content_intelligence i WHERE i.grant_id=b.grant_id AND i.stopped_at IS NULL
      AND i.research->>'mode'='once'
  ) AND pedicule.content_authorized(b.workspace_id,b.project_id)
$$;
--> statement-breakpoint
UPDATE content_intelligence i SET due_at=NULL,lease=NULL,
 error='Discovery was interrupted by an upgrade. Check saved requests before restarting.'
 WHERE i.stopped_at IS NULL AND i.discovery IS NULL AND i.due_at IS NOT NULL AND EXISTS (
 SELECT FROM intelligence_calls c WHERE c.analysis_id=i.id AND c.stage IN ('topic_evaluation','keyword_expansion') AND c.status<>'rejected');
