CREATE TABLE "detection_passes" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"due_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"worker_xid" bigint,
	"analyzed_at" timestamp with time zone,
	"summary" jsonb,
	CONSTRAINT "detection_scope" UNIQUE("workspace_id","project_id","id"),
	CONSTRAINT "detection_result" CHECK (("detection_passes"."analyzed_at" is null)=("detection_passes"."summary" is null) and "detection_passes"."attempts" between 0 and 3)
);
--> statement-breakpoint
ALTER TABLE "detection_passes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "finding_evidence" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"finding_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "finding_evidence_finding_id_position_pk" PRIMARY KEY("finding_id","position")
);
--> statement-breakpoint
ALTER TABLE "finding_evidence" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "findings" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"proposal_id" uuid NOT NULL,
	"pass_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "finding_scope" UNIQUE("workspace_id","project_id","id"),
	CONSTRAINT "finding_position" UNIQUE("proposal_id","pass_id","position")
);
--> statement-breakpoint
ALTER TABLE "findings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "proposals" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"pass_id" uuid NOT NULL,
	"evidence_pass_id" uuid NOT NULL,
	"digest" text NOT NULL,
	"position" integer NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"duplicate_of" uuid,
	"data" jsonb NOT NULL,
	CONSTRAINT "proposal_scope" UNIQUE("workspace_id","project_id","id"),
	CONSTRAINT "proposal_key" UNIQUE("workspace_id","project_id","key"),
	CONSTRAINT "proposal_status" CHECK ("proposals"."revision">0 and "proposals"."status" in ('open','dismissed','duplicate','reopened') and ("proposals"."status"='duplicate')=("proposals"."duplicate_of" is not null) and "proposals"."duplicate_of"<>"proposals"."id")
);
--> statement-breakpoint
ALTER TABLE "proposals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "detection_passes" ADD CONSTRAINT "detection_passes_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finding_evidence" ADD CONSTRAINT "finding_evidence_workspace_id_project_id_finding_id_findings_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","finding_id") REFERENCES "public"."findings"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "findings" ADD CONSTRAINT "findings_workspace_id_project_id_proposal_id_proposals_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","proposal_id") REFERENCES "public"."proposals"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "findings" ADD CONSTRAINT "findings_workspace_id_project_id_pass_id_detection_passes_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","pass_id") REFERENCES "public"."detection_passes"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposal_duplicate" FOREIGN KEY ("workspace_id","project_id","duplicate_of") REFERENCES "public"."proposals"("workspace_id","project_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_workspace_id_project_id_pass_id_detection_passes_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","pass_id") REFERENCES "public"."detection_passes"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_workspace_id_project_id_evidence_pass_id_detection_passes_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","evidence_pass_id") REFERENCES "public"."detection_passes"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "detection_pending" ON "detection_passes" USING btree ("workspace_id","project_id") WHERE analyzed_at is null;--> statement-breakpoint
CREATE INDEX "detection_due" ON "detection_passes" USING btree ("due_at") WHERE analyzed_at is null and attempts < 3;--> statement-breakpoint
CREATE INDEX "detection_latest" ON "detection_passes" USING btree ("workspace_id","project_id","analyzed_at");
--> statement-breakpoint
CREATE FUNCTION pedicule.request_detection() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  w uuid := coalesce(NEW.workspace_id, OLD.workspace_id);
  p uuid := coalesce(NEW.project_id, OLD.project_id);
BEGIN
  IF TG_OP='DELETE' AND NOT EXISTS(SELECT FROM public.projects WHERE workspace_id=w AND id=p) THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.detection_passes(workspace_id,project_id,due_at)
    VALUES(w,p,now()+interval '3 seconds')
  ON CONFLICT (workspace_id,project_id) WHERE analyzed_at IS NULL
    DO UPDATE SET due_at=excluded.due_at,attempts=0 WHERE detection_passes.attempts>0;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER detect_check AFTER INSERT OR UPDATE OF status,capture ON checks
  FOR EACH ROW WHEN (NEW.status IN ('failed','unresolved','completed','canceled') AND NEW.input->>'purpose'='measurement')
  EXECUTE FUNCTION pedicule.request_detection();
--> statement-breakpoint
CREATE TRIGGER detect_analysis AFTER INSERT OR UPDATE OF status ON analysis_versions
  FOR EACH ROW WHEN (NEW.status IN ('ready','failed')) EXECUTE FUNCTION pedicule.request_detection();
--> statement-breakpoint
CREATE TRIGGER detect_google AFTER INSERT OR UPDATE OF synced_at,unlinked_at ON property_links
  FOR EACH ROW EXECUTE FUNCTION pedicule.request_detection();
--> statement-breakpoint
CREATE TRIGGER detect_google_failure AFTER UPDATE OF status ON sync_cursors
  FOR EACH ROW WHEN (NEW.status='failed') EXECUTE FUNCTION pedicule.request_detection();
--> statement-breakpoint
CREATE TRIGGER detect_profile AFTER UPDATE ON site_profiles
  FOR EACH ROW WHEN (NEW.reviewed) EXECUTE FUNCTION pedicule.request_detection();
--> statement-breakpoint
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['page_versions','source_reviews','claim_reviews','claim_evidence','approved_facts','site_events'] LOOP
    EXECUTE format('CREATE TRIGGER detect_change AFTER INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION pedicule.request_detection()',relation);
  END LOOP;
  FOREACH relation IN ARRAY ARRAY['analysis_versions','answer_sources','property_links','verification_challenges'] LOOP
    EXECUTE format('CREATE TRIGGER detect_removed AFTER DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION pedicule.request_detection()',relation);
  END LOOP;
END $$;
--> statement-breakpoint
CREATE TRIGGER detect_verification AFTER UPDATE OF verified_at,expires_at,last_error ON verification_challenges
  FOR EACH ROW EXECUTE FUNCTION pedicule.request_detection();
--> statement-breakpoint
INSERT INTO detection_passes(workspace_id,project_id)
  SELECT workspace_id, project_id FROM site_profiles WHERE reviewed;
--> statement-breakpoint
CREATE FUNCTION pedicule.due_detections() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT id FROM public.detection_passes
  WHERE analyzed_at IS NULL AND attempts<3 AND due_at<=now()
  ORDER BY due_at LIMIT 20
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.claim_detection(target uuid) RETURNS TABLE(workspace_id uuid,project_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  UPDATE public.detection_passes d SET worker_xid=txid_current(), attempts=d.attempts+1,
    due_at=now()+CASE WHEN d.attempts=0 THEN interval '30 seconds' ELSE interval '5 minutes' END
  WHERE d.id IN (SELECT id FROM public.detection_passes WHERE id=target
    AND analyzed_at IS NULL AND attempts<3 AND due_at<=now()
    AND pg_try_advisory_xact_lock(hashtextextended(workspace_id::text,0)) FOR UPDATE SKIP LOCKED)
  RETURNING d.workspace_id,d.project_id
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.detecting(w uuid,p uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM public.detection_passes d
    WHERE (d.workspace_id,d.project_id)=(w,p) AND d.worker_xid=txid_current_if_assigned()
      AND d.id::text=current_setting('pedicule.grant',true)
      AND w::text=current_setting('pedicule.workspace',true)
      AND p::text=current_setting('pedicule.project',true)
      AND pedicule.actor() IS NULL AND d.analyzed_at IS NULL
  )
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.detection_host(w uuid,p uuid,h text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT pedicule.detecting(w,p) AND pedicule.current_proof(w,p,h)
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.google_connection_error(target uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT pedicule.google_link_error(l.id) FROM public.property_links l
    WHERE l.id=target AND CASE WHEN session_user='pedicule_worker' THEN pedicule.detecting(l.workspace_id,l.project_id)
      ELSE pedicule.assigned(l.workspace_id,l.project_id) END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.request_detection(),pedicule.due_detections(),pedicule.claim_detection(uuid),
  pedicule.detecting(uuid,uuid),pedicule.detection_host(uuid,uuid,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.due_detections(),pedicule.claim_detection(uuid),pedicule.detecting(uuid,uuid),
  pedicule.detection_host(uuid,uuid,text),pedicule.google_connection_error(uuid) TO pedicule_worker;
--> statement-breakpoint
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['detection_passes','proposals','findings','finding_evidence'] LOOP
    EXECUTE format('CREATE POLICY view_insights ON public.%I FOR SELECT TO pedicule_runtime
      USING (pedicule.assigned(workspace_id,project_id))',relation);
    EXECUTE format('CREATE POLICY manage_insights ON public.%I TO pedicule_runtime
      USING (pedicule.assigned(workspace_id,project_id) AND pedicule.role_for(workspace_id) IN (''owner'',''admin'',''editor''))',relation);
    EXECUTE format('CREATE POLICY write_insights ON public.%I TO pedicule_worker
      USING (pedicule.detecting(workspace_id,project_id))',relation);
  END LOOP;
  FOREACH relation IN ARRAY ARRAY['checks','answers','observations','analysis_versions','answer_sources',
    'entity_mentions','judgments','report_daily','prompt_sets','prompt_set_members','prompt_revisions',
    'topics','buyers','competitors','products','site_profiles','project_domains','page_inspections',
    'page_versions','source_reviews','pages','claim_reviews','claims','claim_evidence','approved_facts',
    'property_links','sync_cursors','search_daily','analytics_daily'] LOOP
    EXECUTE format('CREATE POLICY detect ON public.%I FOR SELECT TO pedicule_worker
      USING (pedicule.detecting(workspace_id,project_id)%s)',relation,
      CASE WHEN relation IN ('search_daily','analytics_daily') THEN ' AND published' ELSE '' END);
  END LOOP;
END $$;
--> statement-breakpoint
CREATE POLICY detect_traffic ON site_events FOR SELECT TO pedicule_worker USING (
  occurred_at>=now()-interval '720 hours' AND pedicule.detection_host(workspace_id,project_id,hostname)
);
--> statement-breakpoint
GRANT SELECT ON answers,observations,analysis_versions,answer_sources,entity_mentions,judgments,report_daily,
  prompt_sets,prompt_set_members,prompt_revisions,topics,buyers,competitors,products,site_profiles,project_domains,
  page_inspections,page_versions,source_reviews,pages,claim_reviews,claims,claim_evidence,approved_facts,
  property_links,search_daily,analytics_daily,site_events TO pedicule_worker;
--> statement-breakpoint
GRANT SELECT(workspace_id,project_id,id,created_at,input,status,outcome,capture,comparison_id) ON checks TO pedicule_worker;
--> statement-breakpoint
GRANT SELECT(workspace_id,project_id,link_id,status,error) ON sync_cursors TO pedicule_worker;
--> statement-breakpoint
GRANT SELECT,INSERT(workspace_id,project_id),UPDATE(analyzed_at,summary,due_at) ON detection_passes TO pedicule_runtime;
--> statement-breakpoint
GRANT SELECT,UPDATE(analyzed_at,summary) ON detection_passes TO pedicule_worker;
--> statement-breakpoint
GRANT SELECT,INSERT ON proposals,findings,finding_evidence TO pedicule_runtime,pedicule_worker;
--> statement-breakpoint
GRANT UPDATE(pass_id,evidence_pass_id,digest,position,revision,data) ON proposals TO pedicule_runtime,pedicule_worker;
--> statement-breakpoint
GRANT UPDATE(status,duplicate_of) ON proposals TO pedicule_runtime;
--> statement-breakpoint
CREATE FUNCTION pedicule.insight_cadence(w uuid,p uuid) RETURNS TABLE(check_id uuid,timing jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT c.id,s.timing FROM public.schedule_occurrences o
    JOIN public.schedules s ON (s.workspace_id,s.project_id,s.id)=(w,p,o.schedule_id)
    JOIN public.checks initial ON (initial.workspace_id,initial.project_id,initial.id)=(w,p,o.check_id)
    JOIN public.checks c ON (c.workspace_id,c.project_id,c.comparison_id)=(w,p,initial.comparison_id)
    WHERE o.workspace_id=w AND o.project_id=p AND
      CASE WHEN session_user='pedicule_worker' THEN pedicule.detecting(w,p)
        ELSE pedicule.assigned(w,p) END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.insight_cadence(uuid,uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.insight_cadence(uuid,uuid) TO pedicule_runtime,pedicule_worker;
