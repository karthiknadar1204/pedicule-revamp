CREATE TABLE "model_settings" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"roles" jsonb NOT NULL,
	CONSTRAINT "model_settings_workspace_id_project_id_pk" PRIMARY KEY("workspace_id","project_id"),
	CONSTRAINT "model_settings_version" CHECK (version>0)
);
--> statement-breakpoint
ALTER TABLE "model_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "assessment_approvals" ADD COLUMN "model_pin" jsonb;--> statement-breakpoint
ALTER TABLE "writing_grants" ADD COLUMN "model_routes" jsonb;--> statement-breakpoint
ALTER TABLE "page_builds" ADD COLUMN "model_routes" jsonb;--> statement-breakpoint
ALTER TABLE "model_settings" ADD CONSTRAINT "model_settings_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON model_settings TO pedicule_runtime;
CREATE POLICY manage_model_settings ON model_settings FOR ALL TO pedicule_runtime
 USING (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id))
 WITH CHECK (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id));
GRANT UPDATE(model_routes) ON page_builds TO pedicule_runtime;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.project_credential(w uuid,p uuid,actor text,key_id uuid,key_version integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('id',k.id,'workspaceId',w,'projectId',p,'ownerId',k.owner_id,
    'supplier',k.supplier,'models',k.verified_models,'version',k.version,'sealed',k.sealed)
 FROM public.provider_connections k JOIN public.workspaces ws ON ws.id=k.workspace_id
 WHERE k.id=key_id AND k.version=key_version AND k.status='verified' AND k.supplier<>'dataforseo'
   AND k.workspace_id=w AND k.project_id=p AND ws.owner_id=actor AND (
     k.owner_id=ws.owner_id OR EXISTS(
       SELECT FROM public.workspace_members m JOIN public.project_access a USING(workspace_id,user_id)
       WHERE m.workspace_id=w AND a.project_id=p AND m.user_id=k.owner_id AND m.role='admin'))
$$;

--> statement-breakpoint
CREATE FUNCTION pedicule.analysis_route(target uuid,slot text,slot_index integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT pedicule.project_credential(i.workspace_id,i.project_id,i.actor_id,
   (pin->>'connectionId')::uuid,(pin->>'version')::integer)
 FROM public.content_intelligence i
 CROSS JOIN LATERAL (SELECT i.context->'modelRoutes'->slot->slot_index AS pin) route
 WHERE i.id=target AND slot_index IN (0,1) AND pedicule.analysis_active(i)
$$;
REVOKE ALL ON FUNCTION pedicule.analysis_route(uuid,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.analysis_route(uuid,text,integer) TO pedicule_worker;
--> statement-breakpoint
CREATE FUNCTION pedicule.writing_fallback(target uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT pedicule.project_credential(g.workspace_id,g.project_id,g.actor_id,
   (pin->>'connectionId')::uuid,(pin->>'version')::integer)
 FROM public.writing_runs r JOIN public.writing_grants g ON g.id=r.grant_id
 CROSS JOIN LATERAL (SELECT g.model_routes->'writing'->1 AS pin) route
 WHERE r.id=target AND g.method='managed' AND r.status='sending'
 AND r.next_at>now() AND pedicule.writing_allowed(r)
$$;
REVOKE ALL ON FUNCTION pedicule.writing_fallback(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.writing_fallback(uuid) TO pedicule_worker;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.claim_writing(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r public.writing_runs; g public.writing_grants; payload jsonb; credential jsonb;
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

  credential:=pedicule.project_credential(g.workspace_id,g.project_id,g.actor_id,g.connection_id,g.connection_version);
  IF credential IS NULL THEN
    IF r.status='planned' THEN
      UPDATE public.writing_runs SET status='stopped',reserved_micros=0,error='Reconnect the project model key.' WHERE id=target;
    ELSE
      UPDATE public.writing_runs SET status='uncertain',error='The original OpenAI connection is unavailable. Check the batch receipt.' WHERE id=target;
    END IF;
    RETURN NULL;
  END IF;
  IF r.status='planned' THEN
    IF payload IS NULL THEN
      UPDATE public.writing_runs SET status='stopped',reserved_micros=0,error='Authorization or research changed before writing.' WHERE id=target;
      RETURN NULL;
    END IF;
    UPDATE public.writing_runs SET status='sending',next_at=now()+interval '4 minutes' WHERE id=target;
  ELSE
    UPDATE public.writing_runs SET next_at=now()+interval '30 seconds' WHERE id=target;
  END IF;
  RETURN jsonb_build_object('credential',credential,'routes',g.model_routes->'writing','task',payload,'method',g.method,'batchId',r.batch_id);
END $$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION pedicule.stop_key_jobs() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  UPDATE public.content_intelligence SET stopped_at=now()
    WHERE stopped_at IS NULL AND (connection_id=OLD.id OR EXISTS (
      SELECT FROM jsonb_each(context->'modelRoutes') role WHERE role.value->0->>'connectionId'=OLD.id::text));
  UPDATE public.writing_grants SET stopped_at=now() WHERE connection_id=OLD.id AND stopped_at IS NULL;
  UPDATE public.assessment_approvals SET stopped_at=now()
    WHERE model_pin->>'connectionId'=OLD.id::text AND stopped_at IS NULL;
  UPDATE public.assessment_jobs j SET finished_at=now(),error='CONNECTION_UNAVAILABLE'
    FROM public.assessment_approvals a WHERE a.id=j.approval_id
      AND a.project_id=j.project_id AND a.workspace_id=j.workspace_id
      AND a.model_pin->>'connectionId'=OLD.id::text AND j.finished_at IS NULL;
  RETURN NEW;
END $$;
