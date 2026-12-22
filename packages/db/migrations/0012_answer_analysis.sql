ALTER TABLE "answers" ADD CONSTRAINT "answer_scope" UNIQUE("workspace_id","project_id","id");
--> statement-breakpoint
CREATE TABLE "analysis_versions" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"answer_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_key" uuid DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"rule" text DEFAULT 'mentions-v1' NOT NULL,
	"entities" jsonb NOT NULL,
	"reviews" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"query_state" text,
	"assessment_id" uuid,
	"assessment_key" uuid,
	"denial" text,
	CONSTRAINT "analysis_versions_assessment_id_unique" UNIQUE("assessment_id"),
	CONSTRAINT "analysis_revision" UNIQUE("answer_id","revision"),
	CONSTRAINT "analysis_scope" UNIQUE("workspace_id","project_id","answer_id","revision"),
	CONSTRAINT "analysis_request" UNIQUE("answer_id","request_key"),
	CONSTRAINT "analysis_state" CHECK ("analysis_versions"."revision">0 and "analysis_versions"."status" in ('queued','ready','failed'))
);
--> statement-breakpoint
ALTER TABLE "analysis_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "answer_queries" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"answer_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"position" integer NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "answer_queries_answer_id_revision_position_pk" PRIMARY KEY("answer_id","revision","position")
);
--> statement-breakpoint
ALTER TABLE "answer_queries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "answer_sources" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"answer_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"position" integer NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "answer_sources_answer_id_revision_position_pk" PRIMARY KEY("answer_id","revision","position")
);
--> statement-breakpoint
ALTER TABLE "answer_sources" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "entity_mentions" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"answer_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"position" integer NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "entity_mentions_answer_id_revision_position_pk" PRIMARY KEY("answer_id","revision","position")
);
--> statement-breakpoint
ALTER TABLE "entity_mentions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "judgments" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"answer_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"position" integer NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "judgments_answer_id_revision_position_pk" PRIMARY KEY("answer_id","revision","position")
);
--> statement-breakpoint
ALTER TABLE "judgments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "analysis_versions" ADD CONSTRAINT "analysis_versions_workspace_id_project_id_answer_id_answers_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","answer_id") REFERENCES "public"."answers"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analysis_versions" ADD CONSTRAINT "analysis_versions_workspace_id_project_id_assessment_id_checks_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","assessment_id") REFERENCES "public"."checks"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answer_queries" ADD CONSTRAINT "answer_queries_workspace_id_project_id_answer_id_revision_analysis_versions_workspace_id_project_id_answer_id_revision_fk" FOREIGN KEY ("workspace_id","project_id","answer_id","revision") REFERENCES "public"."analysis_versions"("workspace_id","project_id","answer_id","revision") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answer_sources" ADD CONSTRAINT "answer_sources_workspace_id_project_id_answer_id_revision_analysis_versions_workspace_id_project_id_answer_id_revision_fk" FOREIGN KEY ("workspace_id","project_id","answer_id","revision") REFERENCES "public"."analysis_versions"("workspace_id","project_id","answer_id","revision") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_mentions" ADD CONSTRAINT "entity_mentions_workspace_id_project_id_answer_id_revision_analysis_versions_workspace_id_project_id_answer_id_revision_fk" FOREIGN KEY ("workspace_id","project_id","answer_id","revision") REFERENCES "public"."analysis_versions"("workspace_id","project_id","answer_id","revision") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judgments" ADD CONSTRAINT "judgments_workspace_id_project_id_answer_id_revision_analysis_versions_workspace_id_project_id_answer_id_revision_fk" FOREIGN KEY ("workspace_id","project_id","answer_id","revision") REFERENCES "public"."analysis_versions"("workspace_id","project_id","answer_id","revision") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "analysis_pending" ON "analysis_versions" USING btree ("created_at") WHERE status='queued';--> statement-breakpoint
DO $$
DECLARE relation text;
BEGIN
 FOREACH relation IN ARRAY ARRAY['analysis_versions','entity_mentions','answer_queries','answer_sources','judgments'] LOOP
   EXECUTE format('CREATE POLICY read_analysis ON %I FOR SELECT TO pedicule_runtime USING (pedicule.assigned(workspace_id,project_id))',relation);
 END LOOP;
END $$;
--> statement-breakpoint
CREATE POLICY queue_reanalysis ON analysis_versions FOR INSERT TO pedicule_runtime WITH CHECK (
 pedicule.assigned(workspace_id,project_id) AND pedicule.role_for(workspace_id) IN ('owner','admin','editor')
 AND actor_id=pedicule.actor() AND status='queued' AND revision>1 AND assessment_id IS NULL AND denial IS NULL
);
--> statement-breakpoint
CREATE POLICY assess ON analysis_versions FOR UPDATE TO pedicule_runtime
 USING(pedicule.in_project(workspace_id,project_id) AND pedicule.owns(workspace_id));
--> statement-breakpoint
GRANT SELECT ON analysis_versions,entity_mentions,answer_queries,answer_sources,judgments TO pedicule_runtime;
--> statement-breakpoint
GRANT INSERT,UPDATE(assessment_id,assessment_key,denial) ON analysis_versions TO pedicule_runtime;
--> statement-breakpoint
CREATE FUNCTION pedicule.queue_analysis() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 INSERT INTO public.analysis_versions(workspace_id,project_id,answer_id,revision,entities)
 SELECT c.workspace_id,c.project_id,NEW.id,1,c.input->'entities'
 FROM public.checks c WHERE c.id=NEW.check_id AND c.input->>'purpose'='measurement';
 RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER first_analysis AFTER INSERT ON answers FOR EACH ROW EXECUTE FUNCTION pedicule.queue_analysis();
--> statement-breakpoint
INSERT INTO analysis_versions(workspace_id,project_id,answer_id,revision,entities)
 SELECT a.workspace_id,a.project_id,a.id,1,c.input->'entities'
 FROM answers a JOIN checks c ON c.id=a.check_id WHERE c.input->>'purpose'='measurement';
--> statement-breakpoint
CREATE FUNCTION pedicule.due_analyses() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT id FROM public.analysis_versions WHERE status='queued' ORDER BY created_at,id LIMIT 32
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.analysis_input(job uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('answer',a.data,'capture',c.capture,'entities',v.entities,'reviews',v.reviews)
 FROM public.analysis_versions v JOIN public.answers a ON a.id=v.answer_id JOIN public.checks c ON c.id=a.check_id
 WHERE v.id=job AND v.status='queued'
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.save_analysis(job uuid,result jsonb,version_tag text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v public.analysis_versions;
BEGIN
 UPDATE public.analysis_versions SET status=CASE WHEN result IS NULL THEN 'failed' ELSE 'ready' END,
    query_state=result->>'queryState',rule=version_tag WHERE id=job AND status='queued' RETURNING * INTO v;
 IF NOT FOUND THEN RETURN false; END IF;
 IF result IS NULL THEN RETURN true; END IF;
 INSERT INTO public.entity_mentions(workspace_id,project_id,answer_id,revision,position,data)
    SELECT v.workspace_id,v.project_id,v.answer_id,v.revision,n,item FROM jsonb_array_elements(result->'mentions') WITH ORDINALITY AS x(item,n);
 INSERT INTO public.answer_queries(workspace_id,project_id,answer_id,revision,position,data)
    SELECT v.workspace_id,v.project_id,v.answer_id,v.revision,n,item FROM jsonb_array_elements(result->'queries') WITH ORDINALITY AS x(item,n);
 INSERT INTO public.answer_sources(workspace_id,project_id,answer_id,revision,position,data)
    SELECT v.workspace_id,v.project_id,v.answer_id,v.revision,n,item FROM jsonb_array_elements(result->'sources') WITH ORDINALITY AS x(item,n);
 RETURN true;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.due_analyses(),pedicule.analysis_input(uuid),pedicule.save_analysis(uuid,jsonb,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.due_analyses(),pedicule.analysis_input(uuid),pedicule.save_analysis(uuid,jsonb,text) TO pedicule_worker;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.complete_check(check_key uuid,token uuid,amount bigint,result jsonb,suggestions jsonb,failure text,result_state text,evidence jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.checks; a public.check_attempts;
BEGIN
  SELECT * INTO c FROM public.checks WHERE id=check_key AND lease=token AND status='analyzing' FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO STRICT a FROM public.check_attempts WHERE check_id=c.id;
  IF amount IS NULL AND a.raw::json->>'status'='failed'
    AND a.raw::json#>>'{error,code}'='credit_balance_exhausted'
    AND a.raw::json->>'usage' IS NULL AND json_array_length(a.raw::json->'output')=0
    AND a.raw::json#>>'{tool_usage,web_search,num_requests}'='0' THEN
    PERFORM pedicule.end_check(c.id,'failed','OPENAI_QUOTA_EXHAUSTED',NULL);
    RETURN true;
  END IF;
  IF amount IS NULL OR amount<0 OR a.raw IS NULL OR a.receipt_id IS NULL THEN
    PERFORM pedicule.end_check(c.id,'unresolved','USAGE_UNCONFIRMED',NULL);
    RETURN false;
  END IF;
  INSERT INTO public.usage_events(workspace_id,project_id,hold_id,attempt_id,supplier,account,receipt,amount_micros,units)
    VALUES(c.workspace_id,c.project_id,c.hold_id,a.attempt_id,c.input#>>'{route,supplier}',a.account,a.receipt_id,amount,1)
    ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN
    PERFORM pedicule.end_check(c.id,'unresolved','RECEIPT_CONFLICT',NULL);
    RETURN false;
  END IF;
  UPDATE public.checks SET capture=evidence WHERE id=c.id;
  IF result_state IN ('refused','no_overview','unsupported') AND (result_state<>'no_overview' OR c.input#>>'{route,id}'='google-overview') THEN
    UPDATE public.checks SET outcome=result_state WHERE id=c.id;
    PERFORM pedicule.end_check(c.id,'completed',failure,amount);
  ELSIF failure IS NOT NULL OR result IS NULL OR result_state IS DISTINCT FROM 'answered' THEN
    PERFORM pedicule.end_check(c.id,'failed',coalesce(failure,'ANALYSIS_FAILED'),amount);
  ELSE
    UPDATE public.checks SET outcome='answered' WHERE id=c.id;
    IF c.input->>'purpose'='assessment' THEN
      INSERT INTO public.judgments(workspace_id,project_id,answer_id,revision,position,data)
        SELECT v.workspace_id,v.project_id,v.answer_id,v.revision,n,item FROM public.analysis_versions v
        CROSS JOIN LATERAL jsonb_array_elements(result->'judgments') WITH ORDINALITY AS j(item,n)
        WHERE v.assessment_id=c.id AND v.workspace_id=c.workspace_id AND v.project_id=c.project_id;
    ELSE
      INSERT INTO public.answers(workspace_id,project_id,check_id,data) VALUES(c.workspace_id,c.project_id,c.id,result);
    END IF;
    IF c.input->>'purpose'='onboarding' THEN UPDATE public.checks SET proposals=suggestions WHERE id=c.id; END IF;
    PERFORM pedicule.end_check(c.id,'completed',NULL,amount);
  END IF;
  RETURN true;
END $$;
