CREATE TABLE "answers" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"check_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "answers_check_id_unique" UNIQUE("check_id")
);
--> statement-breakpoint
ALTER TABLE "answers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "check_attempts" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"check_id" uuid NOT NULL,
	"attempt_id" uuid PRIMARY KEY NOT NULL,
	"account" text NOT NULL,
	"receipt_id" text,
	"submitted_at" timestamp with time zone,
	"received_at" timestamp with time zone,
	"raw" text,
	"recovered" boolean DEFAULT false NOT NULL,
	CONSTRAINT "check_attempts_check_id_unique" UNIQUE("check_id"),
	CONSTRAINT "check_receipt" UNIQUE("account","receipt_id")
);
--> statement-breakpoint
ALTER TABLE "check_attempts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "checks" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text NOT NULL,
	"request_key" uuid NOT NULL,
	"quote_id" uuid NOT NULL,
	"hold_id" uuid NOT NULL,
	"input" jsonb NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"due_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease" uuid,
	"cost_micros" bigint,
	"proposals" jsonb,
	"decision" jsonb,
	CONSTRAINT "checks_quote_id_unique" UNIQUE("quote_id"),
	CONSTRAINT "checks_hold_id_unique" UNIQUE("hold_id"),
	CONSTRAINT "check_scope" UNIQUE("workspace_id","project_id","id"),
	CONSTRAINT "check_request" UNIQUE("workspace_id","project_id","request_key"),
	CONSTRAINT "check_state" CHECK ("checks"."status" in ('queued','submitting','waiting','analyzing','completed','failed','unresolved'))
);
--> statement-breakpoint
ALTER TABLE "checks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "observations" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"check_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"prompt_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"target" text NOT NULL,
	"capability_version" integer NOT NULL,
	"market" text NOT NULL,
	"repeat" integer NOT NULL,
	CONSTRAINT "observations_check_id_unique" UNIQUE("check_id"),
	CONSTRAINT "observation_key" UNIQUE("project_id","check_id","prompt_id","revision","market","target","capability_version","repeat")
);
--> statement-breakpoint
ALTER TABLE "observations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "spend_quotes" ALTER COLUMN "set_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "answers" ADD CONSTRAINT "answers_workspace_id_project_id_check_id_checks_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","check_id") REFERENCES "public"."checks"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "check_attempts" ADD CONSTRAINT "check_attempts_attempt_id_billable_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."billable_attempts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "check_attempts" ADD CONSTRAINT "check_attempts_workspace_id_project_id_check_id_checks_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","check_id") REFERENCES "public"."checks"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checks" ADD CONSTRAINT "checks_workspace_id_project_id_quote_id_spend_quotes_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","quote_id") REFERENCES "public"."spend_quotes"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checks" ADD CONSTRAINT "checks_workspace_id_project_id_hold_id_spend_holds_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","hold_id") REFERENCES "public"."spend_holds"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "observations" ADD CONSTRAINT "observations_workspace_id_project_id_check_id_checks_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","check_id") REFERENCES "public"."checks"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "observations" ADD CONSTRAINT "observations_workspace_id_project_id_prompt_id_revision_prompt_revisions_workspace_id_project_id_prompt_id_revision_fk" FOREIGN KEY ("workspace_id","project_id","prompt_id","revision") REFERENCES "public"."prompt_revisions"("workspace_id","project_id","prompt_id","revision") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "check_due" ON "checks" USING btree ("due_at") WHERE finished_at is null;--> statement-breakpoint
ALTER TABLE "spend_quotes" ADD CONSTRAINT "spend_quotes_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
INSERT INTO price_versions(id,target_id,rates) VALUES
 ('nano-search-2026-03-17-v1','nano-search','{"currency":"USD","input":200000,"output":1250000,"search":90000,"observation":0,"judgment":5000,"rendering":1000}');
--> statement-breakpoint
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['checks','observations','answers'] LOOP
    EXECUTE format('CREATE POLICY read_check ON %I FOR SELECT TO pedicule_runtime
      USING (pedicule.assigned(workspace_id,project_id))',relation);
  END LOOP;
  FOREACH relation IN ARRAY ARRAY['checks','observations','check_attempts'] LOOP
    EXECUTE format('CREATE POLICY authorize_check ON %I TO pedicule_runtime
      USING (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id))',relation);
  END LOOP;
END $$;
--> statement-breakpoint
GRANT SELECT,INSERT ON checks,observations,check_attempts TO pedicule_runtime;
--> statement-breakpoint
GRANT SELECT ON answers TO pedicule_runtime;
--> statement-breakpoint
GRANT UPDATE(decision) ON checks TO pedicule_runtime;
--> statement-breakpoint
CREATE FUNCTION pedicule.due_checks() RETURNS SETOF uuid
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT c.id FROM public.checks c WHERE c.finished_at IS NULL AND c.due_at<=now()
    ORDER BY c.due_at LIMIT 32
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.end_check(check_key uuid,outcome text,failure text,amount bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE h uuid;
BEGIN
  UPDATE public.checks SET status=outcome,error=failure,finished_at=clock_timestamp(),lease=NULL,cost_micros=CASE WHEN failure='OPENAI_QUOTA_EXHAUSTED' THEN 0 ELSE amount END
    WHERE id=check_key RETURNING hold_id INTO h;
  IF outcome<>'unresolved' THEN
    UPDATE public.spend_holds SET status=CASE WHEN amount IS NULL THEN 'released' ELSE 'settled' END WHERE id=h AND status IN ('reserved','running');
  END IF;
  DELETE FROM public.provider_outbox o USING public.provider_work w WHERE o.work_id=w.id AND w.hold_id=h;
END $$;
--> statement-breakpoint
CREATE FUNCTION pedicule.claim_check(check_key uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  c public.checks;
  a public.check_attempts;
  h public.spend_holds;
  k public.provider_connections;
  q jsonb;
  secret jsonb;
  token uuid:=gen_random_uuid();
  ws uuid;
  total_amount numeric;
  total_units numeric;
  project_amount numeric;
  project_units numeric;
BEGIN
  SELECT workspace_id INTO ws FROM public.checks WHERE id=check_key AND finished_at IS NULL AND due_at<=clock_timestamp();
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(ws::text,0));
  SELECT * INTO c FROM public.checks WHERE id=check_key AND finished_at IS NULL AND due_at<=clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO STRICT a FROM public.check_attempts WHERE check_id=c.id;
  IF c.status='submitting' THEN
    PERFORM pedicule.end_check(c.id,'unresolved','SUBMISSION_UNCERTAIN',NULL);
    RETURN NULL;
  END IF;
  IF c.status<>'analyzing' THEN
    SELECT * INTO STRICT h FROM public.spend_holds WHERE id=c.hold_id FOR UPDATE;
    SELECT data INTO STRICT q FROM public.spend_quotes WHERE id=c.quote_id;
    PERFORM set_config('pedicule.workspace',ws::text,true),set_config('pedicule.project',c.project_id::text,true),set_config('pedicule.actor',c.owner_id,true);
    IF h.funding='customer' THEN
      SELECT * INTO k FROM public.provider_connections WHERE workspace_id=ws AND project_id=c.project_id AND
        id=(q->'plan'->>'connectionId')::uuid AND version=(q->>'connectionVersion')::int AND status='verified'
        AND supplier='openai' AND verified_models ? (c.input->>'model')
        AND pedicule.connection_granted(ws,c.project_id,owner_id);
      IF FOUND THEN
        secret:=jsonb_build_object('id',k.id,'workspaceId',ws,'projectId',k.project_id,'ownerId',k.owner_id,
          'version',k.version,'supplier',k.supplier,'sealed',k.sealed);
      END IF;
    END IF;
    IF NOT pedicule.owns(ws) OR (h.funding='customer' AND secret IS NULL) THEN
      PERFORM pedicule.end_check(c.id,CASE WHEN a.receipt_id IS NULL THEN 'failed' ELSE 'unresolved' END,'ACCESS_REVOKED',NULL);
      RETURN NULL;
    END IF;
    IF c.status='queued' THEN
      PERFORM pedicule.lock_entitlement(ws,h.funding);
      WITH reserved AS (
        SELECT s.project_id,s.amount_micros,s.units,
               s.status='running' OR (s.status='reserved' AND s.expires_at>now()) AS active,
               coalesce(sum(u.amount_micros),0) AS spent,coalesce(sum(u.units),0) AS counted
          FROM public.spend_holds s LEFT JOIN public.usage_events u ON u.hold_id=s.id
          WHERE s.workspace_id=ws AND s.period=h.period AND s.funding=h.funding
          GROUP BY s.id
      ), usage AS (
        SELECT project_id,greatest(spent,CASE WHEN active THEN amount_micros ELSE 0 END) AS amount,
               greatest(counted,CASE WHEN active THEN units ELSE 0 END) AS used FROM reserved
      )
      SELECT sum(amount),sum(used),sum(amount) FILTER(WHERE project_id=c.project_id),sum(used) FILTER(WHERE project_id=c.project_id)
        INTO total_amount,total_units,project_amount,project_units FROM usage;
      IF h.status<>'reserved' OR h.expires_at<=clock_timestamp() OR h.owner_id<>c.owner_id
        OR NOT EXISTS(SELECT FROM public.funding_entitlements e WHERE e.workspace_id=ws AND e.funding=h.funding
          AND e.enabled AND e.limit_units>=total_units AND e.limit_micros>=total_amount)
        OR NOT EXISTS(SELECT FROM public.spend_budgets b WHERE b.workspace_id=ws AND b.project_id=c.project_id AND b.funding=h.funding
          AND b.period=h.period AND b.limit_units>=project_units AND b.limit_micros>=project_amount)
        OR EXISTS(SELECT FROM public.target_markets t WHERE t.workspace_id=ws AND t.project_id=c.project_id
          AND t.target_id=q->'plan'->'targetIds'->>0 AND t.market=c.input->>'market')
        OR NOT EXISTS(SELECT FROM public.provider_outbox WHERE work_id=(SELECT work_id FROM public.billable_attempts WHERE id=a.attempt_id))
      THEN
        PERFORM pedicule.end_check(c.id,'failed','AUTHORIZATION_CHANGED',NULL);
        RETURN NULL;
      END IF;
      UPDATE public.spend_holds SET status='running' WHERE id=h.id;
      UPDATE public.check_attempts SET submitted_at=clock_timestamp() WHERE check_id=c.id;
      UPDATE public.checks SET status='submitting' WHERE id=c.id;
    ELSIF c.status='waiting' AND a.submitted_at<clock_timestamp()-interval '10 minutes' THEN
      PERFORM pedicule.end_check(c.id,'unresolved','RETRIEVAL_UNCERTAIN',NULL);
      RETURN NULL;
    END IF;
  END IF;
  UPDATE public.checks SET lease=token,due_at=clock_timestamp()+interval '60 seconds' WHERE id=c.id;
  RETURN jsonb_build_object('lease',token,'input',c.input,'receiptId',a.receipt_id,'raw',a.raw,'credential',secret);
END $$;
--> statement-breakpoint
CREATE FUNCTION pedicule.record_response(check_key uuid,token uuid,stage text,receipt text,body text,failure text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.checks; a public.check_attempts;
BEGIN
  SELECT * INTO c FROM public.checks WHERE id=check_key AND lease=token AND status IN ('submitting','waiting') FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO STRICT a FROM public.check_attempts WHERE check_id=c.id;
  IF stage='rejected' AND c.status='submitting' THEN
    PERFORM pedicule.end_check(c.id,'failed',failure,NULL);
  ELSIF stage='unknown' AND c.status='waiting' THEN
    UPDATE public.checks SET lease=NULL,due_at=clock_timestamp()+interval '10 seconds' WHERE id=c.id;
  ELSIF stage IN ('pending','final') AND receipt IS NOT NULL AND (a.receipt_id IS NULL OR a.receipt_id=receipt)
    AND (stage='pending' OR (body IS NOT NULL AND body::json->>'id'=receipt)) THEN
    UPDATE public.check_attempts SET receipt_id=receipt,raw=body,
      received_at=CASE WHEN body IS NOT NULL THEN clock_timestamp() END,
      recovered=recovered OR c.status='waiting' WHERE check_id=c.id;
    UPDATE public.checks SET lease=NULL,status=CASE WHEN stage='final' THEN 'analyzing' ELSE 'waiting' END,
      due_at=clock_timestamp()+interval '5 seconds' WHERE id=c.id;
  ELSE
    PERFORM pedicule.end_check(c.id,'unresolved',coalesce(failure,'SUBMISSION_UNCERTAIN'),NULL);
  END IF;
  RETURN true;
EXCEPTION WHEN unique_violation THEN
  PERFORM pedicule.end_check(check_key,'unresolved','RECEIPT_CONFLICT',NULL);
  RETURN false;
END $$;
--> statement-breakpoint
CREATE FUNCTION pedicule.complete_check(check_key uuid,token uuid,amount bigint,result jsonb,suggestions jsonb,failure text) RETURNS boolean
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
    VALUES(c.workspace_id,c.project_id,c.hold_id,a.attempt_id,'openai',a.account,a.receipt_id,amount,1)
    ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN
    PERFORM pedicule.end_check(c.id,'unresolved','RECEIPT_CONFLICT',NULL);
    RETURN false;
  END IF;
  IF failure IS NOT NULL OR result IS NULL THEN
    PERFORM pedicule.end_check(c.id,'failed',coalesce(failure,'ANALYSIS_FAILED'),amount);
  ELSE
    INSERT INTO public.answers(workspace_id,project_id,check_id,data) VALUES(c.workspace_id,c.project_id,c.id,result);
    IF c.input->>'purpose'='onboarding' THEN UPDATE public.checks SET proposals=suggestions WHERE id=c.id; END IF;
    PERFORM pedicule.end_check(c.id,'completed',NULL,amount);
  END IF;
  RETURN true;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.end_check(uuid,text,text,bigint),pedicule.due_checks(),pedicule.claim_check(uuid),
 pedicule.record_response(uuid,uuid,text,text,text,text),pedicule.complete_check(uuid,uuid,bigint,jsonb,jsonb,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.due_checks(),pedicule.claim_check(uuid),
 pedicule.record_response(uuid,uuid,text,text,text,text),pedicule.complete_check(uuid,uuid,bigint,jsonb,jsonb,text) TO pedicule_worker;
