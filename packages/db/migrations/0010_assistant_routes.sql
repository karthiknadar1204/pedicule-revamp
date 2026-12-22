CREATE TABLE "callback_receipts" (
	"event_id" text PRIMARY KEY NOT NULL,
	"external_id" text NOT NULL,
	"kind" text NOT NULL,
	"digest" text NOT NULL,
	"state" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "callback_state" CHECK ("callback_receipts"."state" in ('waiting','matched','quarantined'))
);
--> statement-breakpoint
ALTER TABLE "callback_receipts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "external_tasks" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"check_id" uuid NOT NULL,
	"supplier" text NOT NULL,
	"account" text NOT NULL,
	"external_id" text NOT NULL,
	"polls" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "external_tasks_check_id_unique" UNIQUE("check_id"),
	CONSTRAINT "external_identity" UNIQUE("supplier","account","external_id")
);
--> statement-breakpoint
ALTER TABLE "external_tasks" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "provider_capabilities" (
	"id" text PRIMARY KEY NOT NULL,
	"version" integer NOT NULL,
	"permission_at" timestamp with time zone,
	"verified_at" timestamp with time zone,
	"reason" text NOT NULL,
	"settings" jsonb NOT NULL,
	"rate" text
);
--> statement-breakpoint
ALTER TABLE "provider_capabilities" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "checks" DROP CONSTRAINT "checks_quote_id_unique";
--> statement-breakpoint
ALTER TABLE "checks" DROP CONSTRAINT "checks_hold_id_unique";
--> statement-breakpoint
ALTER TABLE "checks" ADD COLUMN "comparison_id" uuid;
--> statement-breakpoint
ALTER TABLE "checks" ADD COLUMN "ordinal" integer;
--> statement-breakpoint
ALTER TABLE "checks" ADD COLUMN "outcome" text DEFAULT 'pending' NOT NULL;
--> statement-breakpoint
ALTER TABLE "checks" ADD COLUMN "capture" jsonb;
--> statement-breakpoint
ALTER TABLE "external_tasks" ADD CONSTRAINT "external_tasks_workspace_id_project_id_check_id_checks_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","check_id") REFERENCES "public"."checks"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "callback_external" ON "callback_receipts" USING btree ("external_id");
--> statement-breakpoint
CREATE INDEX "check_hold" ON "checks" USING btree ("hold_id");
--> statement-breakpoint
ALTER TABLE "checks" ADD CONSTRAINT "check_quote_position" UNIQUE("quote_id","ordinal");
--> statement-breakpoint
ALTER TABLE "checks" ADD CONSTRAINT "comparison_position" UNIQUE("workspace_id","project_id","comparison_id","ordinal");
--> statement-breakpoint
ALTER TABLE "checks" ADD CONSTRAINT "check_outcome" CHECK ("checks"."outcome" in ('pending','answered','refused','no_overview','failed','unknown_submission','unsupported'));
--> statement-breakpoint
GRANT SELECT ON provider_capabilities TO pedicule_runtime;
--> statement-breakpoint
CREATE POLICY read_capabilities ON provider_capabilities FOR SELECT TO pedicule_runtime USING (true);
--> statement-breakpoint
INSERT INTO price_versions(id,target_id,rates) VALUES
 ('claude-v1','claude','{"currency":"USD","input":1000000,"output":5000000,"observation":0,"search":0,"judgment":0,"rendering":0}'),
 ('gemini-api-v1','gemini-api','{"currency":"USD","input":250000,"output":1500000,"observation":0,"search":0,"judgment":0,"rendering":0}'),
 ('perplexity-v1','perplexity','{"currency":"USD","input":250000,"output":2500000,"observation":0,"search":0,"judgment":0,"rendering":0}'),
 ('app-v1','app','{"currency":"USD","input":0,"output":0,"observation":4000,"search":0,"judgment":0,"rendering":0}'),
 ('gemini-app-v1','gemini-app','{"currency":"USD","input":0,"output":0,"observation":4000,"search":0,"judgment":0,"rendering":0}'),
 ('google-overview-v1','google-overview','{"currency":"USD","input":0,"output":0,"observation":4000,"search":0,"judgment":0,"rendering":0}'),
 ('google-mode-v1','google-mode','{"currency":"USD","input":0,"output":0,"observation":4000,"search":0,"judgment":0,"rendering":0}');
--> statement-breakpoint
INSERT INTO provider_capabilities(id,version,permission_at,verified_at,reason,settings,rate) VALUES
 ('nano',1,now(),now(),'Live verification required.','{"assistant":"GPT-5.4 nano","channel":"api","supplier":"openai","model":"gpt-5.4-nano-2026-03-17","login":"api-key","search":false,"markets":["India","Canada","United States","United Kingdom","Australia"],"languages":["en"],"capabilities":{"text":true,"inlineCitations":false,"sources":false,"queries":false,"location":false}}','nano-2026-03-17-v1'),
 ('nano-search',1,now(),now(),'Live verification required.','{"assistant":"GPT-5.4 nano + web","channel":"api","supplier":"openai","model":"gpt-5.4-nano-2026-03-17","login":"api-key","search":true,"markets":["India","Canada","United States","United Kingdom","Australia"],"languages":["en"],"capabilities":{"text":true,"inlineCitations":true,"sources":true,"queries":true,"location":false}}','nano-search-2026-03-17-v1'),
 ('mini',1,now(),now(),'Live verification required.','{"assistant":"GPT-5.4 mini","channel":"api","supplier":"openai","model":"gpt-5.4-mini-2026-03-17","login":"api-key","search":false,"markets":["India","Canada","United States","United Kingdom","Australia"],"languages":["en"],"capabilities":{"text":true,"inlineCitations":false,"sources":false,"queries":false,"location":false}}','mini-2026-03-17-v1'),
 ('claude',1,NULL,NULL,'Requires verified Claude API access and a live cost check.','{"assistant":"Claude Haiku 4.5","channel":"api","supplier":"anthropic","model":"claude-haiku-4-5-20251001","login":"api-key","search":false,"markets":["India","Canada","United States","United Kingdom","Australia"],"languages":["en"],"capabilities":{"text":false,"inlineCitations":false,"sources":false,"queries":false,"location":false}}','claude-v1'),
 ('gemini-api',1,NULL,NULL,'Requires a verified Gemini API response. Google Search grounding is disabled.','{"assistant":"Gemini 3.1 Flash-Lite","channel":"api","supplier":"google","model":"gemini-3.1-flash-lite","login":"api-key","search":false,"markets":["India","Canada","United States","United Kingdom","Australia"],"languages":["en"],"capabilities":{"text":false,"inlineCitations":false,"sources":false,"queries":false,"location":false}}','gemini-api-v1'),
 ('perplexity',1,NULL,NULL,'Requires verified Perplexity API access and a live cost check.','{"assistant":"Perplexity Sonar","channel":"api","supplier":"perplexity","model":"perplexity/sonar","login":"api-key","search":false,"markets":["India","Canada","United States","United Kingdom","Australia"],"languages":["en"],"capabilities":{"text":false,"inlineCitations":false,"sources":false,"queries":false,"location":false}}','perplexity-v1'),
 ('app',1,NULL,NULL,'Collection permissions, signed-out access and market evidence have not been verified.','{"assistant":"ChatGPT","channel":"app","supplier":"dataforseo","model":"Web app","login":"signed-out","search":true,"markets":["India","Canada","United States","United Kingdom","Australia"],"languages":["en"],"capabilities":{"text":false,"inlineCitations":false,"sources":false,"queries":false,"location":false}}','app-v1'),
 ('gemini-app',1,NULL,NULL,'Collection permissions, signed-out access and market evidence have not been verified.','{"assistant":"Gemini","channel":"app","supplier":"dataforseo","model":"Web app","login":"signed-out","search":true,"markets":["India","Canada","United States","United Kingdom","Australia"],"languages":["en"],"capabilities":{"text":false,"inlineCitations":false,"sources":false,"queries":false,"location":false}}','gemini-app-v1'),
 ('google-overview',1,NULL,NULL,'Collection permissions, signed-out access and market evidence have not been verified.','{"assistant":"Google AI Overviews","channel":"app","supplier":"dataforseo","model":"Google Search","login":"signed-out","search":true,"markets":["India","Canada","United States","United Kingdom","Australia"],"languages":["en"],"capabilities":{"text":false,"inlineCitations":false,"sources":false,"queries":false,"location":false}}','google-overview-v1'),
 ('google-mode',1,NULL,NULL,'Collection permissions, signed-out access and market evidence have not been verified.','{"assistant":"Google AI Mode","channel":"app","supplier":"dataforseo","model":"Google Search","login":"signed-out","search":true,"markets":["India","Canada","United States","United Kingdom","Australia"],"languages":["en"],"capabilities":{"text":false,"inlineCitations":false,"sources":false,"queries":false,"location":false}}','google-mode-v1'),
 ('router',1,NULL,NULL,'Routing and tool prices have no verified hard cap.','{"assistant":"OpenRouter","channel":"router","supplier":"openrouter","model":"openai/gpt-5.4-mini","login":"api-key","search":false,"markets":["India","Canada","United States","United Kingdom","Australia"],"languages":["en"],"capabilities":{"text":false,"inlineCitations":false,"sources":false,"queries":false,"location":false}}',NULL);
--> statement-breakpoint
UPDATE observations SET repeat=1 WHERE repeat=0;
--> statement-breakpoint
UPDATE checks c SET comparison_id=c.id,ordinal=0,
  input=c.input||jsonb_build_object('repeat',1,'promptId',(SELECT prompt_id FROM observations WHERE check_id=c.id),
    'route',(q.data->'targets'->0)-ARRAY['markets','languages','capabilities','disabledMarkets','unavailable','price']),
  outcome=CASE c.status WHEN 'completed' THEN 'answered' WHEN 'failed' THEN 'failed' WHEN 'unresolved' THEN 'unknown_submission' ELSE 'pending' END
 FROM spend_quotes q WHERE c.quote_id=q.id;
--> statement-breakpoint
ALTER TABLE checks ALTER COLUMN comparison_id SET NOT NULL, ALTER COLUMN ordinal SET NOT NULL;
--> statement-breakpoint
INSERT INTO external_tasks(workspace_id,project_id,check_id,supplier,account,external_id,created_at,finished_at)
 SELECT c.workspace_id,c.project_id,c.id,'openai',a.account,a.receipt_id,coalesce(a.submitted_at,c.created_at),c.finished_at
 FROM checks c JOIN check_attempts a ON a.check_id=c.id WHERE a.receipt_id IS NOT NULL;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.end_check(check_key uuid,outcome text,failure text,amount bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE h uuid;
BEGIN
  UPDATE public.checks SET status=$2,error=failure,finished_at=clock_timestamp(),lease=NULL,
    outcome=CASE $2 WHEN 'unresolved' THEN 'unknown_submission' WHEN 'failed' THEN
      CASE WHEN failure IN ('UNSUPPORTED_PLAN','UNSUPPORTED_MARKET','UNSUPPORTED_QUESTION','ROUTE_UNAVAILABLE') THEN 'unsupported' ELSE 'failed' END
      ELSE checks.outcome END,
    cost_micros=CASE WHEN failure='OPENAI_QUOTA_EXHAUSTED' THEN 0 ELSE amount END
    WHERE id=check_key RETURNING hold_id INTO h;
  UPDATE public.external_tasks SET finished_at=clock_timestamp() WHERE check_id=check_key;
  PERFORM FROM public.spend_holds WHERE id=h FOR NO KEY UPDATE;
  IF EXISTS (SELECT FROM public.checks WHERE hold_id=h AND finished_at IS NULL) THEN RETURN; END IF;
  IF NOT EXISTS (SELECT FROM public.checks WHERE hold_id=h AND status='unresolved') THEN
    UPDATE public.spend_holds SET status=CASE WHEN EXISTS(SELECT FROM public.usage_events WHERE hold_id=h)
      THEN 'settled' ELSE 'released' END WHERE id=h AND status IN ('reserved','running');
  END IF;
  DELETE FROM public.provider_outbox o USING public.provider_work w WHERE o.work_id=w.id AND w.hold_id=h;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.claim_check(check_key uuid) RETURNS jsonb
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
    SELECT * INTO STRICT h FROM public.spend_holds WHERE id=c.hold_id FOR NO KEY UPDATE;
    SELECT data INTO STRICT q FROM public.spend_quotes WHERE id=c.quote_id;
    PERFORM set_config('pedicule.workspace',ws::text,true),set_config('pedicule.project',c.project_id::text,true),set_config('pedicule.actor',c.owner_id,true);
    IF h.funding='customer' THEN
      SELECT * INTO k FROM public.provider_connections WHERE workspace_id=ws AND project_id=c.project_id AND
        id=(q->'plan'->>'connectionId')::uuid AND version=(q->>'connectionVersion')::int AND status='verified'
        AND supplier=c.input#>>'{route,supplier}' AND verified_models ? (c.input->>'model')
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
      IF NOT EXISTS (
        SELECT FROM public.provider_capabilities p WHERE p.id=c.input#>>'{route,id}'
          AND p.version=(c.input#>>'{route,capabilityVersion}')::int
          AND p.permission_at IS NOT NULL AND p.verified_at IS NOT NULL AND p.rate=c.input#>>'{price,id}'
          AND p.settings->>'supplier'=c.input#>>'{route,supplier}' AND p.settings->>'channel'=c.input#>>'{route,channel}'
          AND p.settings->>'model'=c.input->>'model' AND p.settings->'search'=c.input->'search'
          AND p.settings->'markets' ? (c.input->>'market') AND p.settings->'languages' ? (c.input->>'language')
      ) THEN
        PERFORM pedicule.end_check(c.id,'failed','ROUTE_UNAVAILABLE',NULL);
        RETURN NULL;
      END IF;
      IF EXISTS (
        SELECT FROM public.usage_events u JOIN public.billable_attempts b ON b.id=u.attempt_id
          JOIN public.provider_work w ON w.id=b.work_id
          WHERE u.hold_id=h.id AND u.amount_micros>w.attempt_micros
      ) THEN
        PERFORM pedicule.end_check(c.id,'failed','BUDGET_EXCEEDED',NULL);
        RETURN NULL;
      END IF;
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
      IF h.status NOT IN ('reserved','running') OR h.expires_at<=clock_timestamp() OR h.owner_id<>c.owner_id
        OR NOT EXISTS(SELECT FROM public.funding_entitlements e WHERE e.workspace_id=ws AND e.funding=h.funding
          AND e.enabled AND e.limit_units>=total_units AND e.limit_micros>=total_amount)
        OR NOT EXISTS(SELECT FROM public.spend_budgets b WHERE b.workspace_id=ws AND b.project_id=c.project_id AND b.funding=h.funding
          AND b.period=h.period AND b.limit_units>=project_units AND b.limit_micros>=project_amount)
        OR EXISTS(SELECT FROM public.target_markets t WHERE t.workspace_id=ws AND t.project_id=c.project_id
          AND t.target_id=c.input#>>'{route,id}' AND t.market=c.input->>'market')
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
  IF c.status='waiting' THEN UPDATE public.external_tasks SET polls=polls+1 WHERE check_id=c.id; END IF;
  UPDATE public.checks SET lease=token,due_at=clock_timestamp()+
    CASE WHEN c.input#>>'{route,channel}'='app' THEN interval '150 seconds' ELSE interval '90 seconds' END WHERE id=c.id;
  RETURN jsonb_build_object('lease',token,'input',c.input,'receiptId',a.receipt_id,'raw',a.raw,'receivedAt',a.received_at,'credential',secret);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.record_response(check_key uuid,token uuid,stage text,receipt text,body text,failure text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.checks; a public.check_attempts; provider text; delay_seconds int:=5;
BEGIN
  SELECT * INTO c FROM public.checks WHERE id=check_key AND lease=token AND status IN ('submitting','waiting') FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO STRICT a FROM public.check_attempts WHERE check_id=c.id;
  provider:=c.input#>>'{route,supplier}';
  IF c.status='waiting' THEN
    SELECT least(60,5*(1<<least(4,polls))) INTO STRICT delay_seconds FROM public.external_tasks WHERE check_id=c.id;
  END IF;
  IF stage='rejected' AND c.status='submitting' THEN
    PERFORM pedicule.end_check(c.id,'failed',failure,NULL);
  ELSIF stage='unknown' AND c.status='waiting' THEN
    UPDATE public.checks SET lease=NULL,due_at=clock_timestamp()+make_interval(secs=>delay_seconds) WHERE id=c.id;
  ELSIF stage IN ('pending','final') AND receipt IS NOT NULL AND length(receipt) BETWEEN 1 AND 256
    AND (a.receipt_id IS NULL OR a.receipt_id=receipt)
    AND (stage='pending' OR (body IS NOT NULL AND json_typeof(body::json)='object'
      AND (provider<>'openai' OR body::json->>'id'=receipt))) THEN
    IF a.receipt_id IS NULL THEN
      INSERT INTO public.external_tasks(workspace_id,project_id,check_id,supplier,account,external_id)
        VALUES(c.workspace_id,c.project_id,c.id,provider,a.account,receipt);
    END IF;
    IF provider='openai' AND a.account='platform' THEN
      UPDATE public.callback_receipts SET state='matched' WHERE external_id=receipt AND state='waiting';
      IF FOUND THEN delay_seconds:=0; END IF;
    END IF;
    UPDATE public.check_attempts SET receipt_id=receipt,raw=body,
      received_at=CASE WHEN body IS NOT NULL THEN clock_timestamp() END,
      recovered=recovered OR c.status='waiting' WHERE check_id=c.id;
    UPDATE public.checks SET lease=NULL,status=CASE WHEN stage='final' THEN 'analyzing' ELSE 'waiting' END,
      due_at=clock_timestamp()+make_interval(secs=>CASE WHEN stage='final' THEN 5 ELSE delay_seconds END) WHERE id=c.id;
  ELSE
    PERFORM pedicule.end_check(c.id,'unresolved',coalesce(failure,'RECEIPT_CONFLICT'),NULL);
  END IF;
  RETURN true;
EXCEPTION WHEN unique_violation THEN
  PERFORM pedicule.end_check(check_key,'unresolved','RECEIPT_CONFLICT',NULL);
  RETURN false;
END $$;
--> statement-breakpoint
DROP FUNCTION pedicule.complete_check(uuid,uuid,bigint,jsonb,jsonb,text);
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
    INSERT INTO public.answers(workspace_id,project_id,check_id,data) VALUES(c.workspace_id,c.project_id,c.id,result);
    IF c.input->>'purpose'='onboarding' THEN UPDATE public.checks SET proposals=suggestions WHERE id=c.id; END IF;
    PERFORM pedicule.end_check(c.id,'completed',NULL,amount);
  END IF;
  RETURN true;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.complete_check(uuid,uuid,bigint,jsonb,jsonb,text,text,jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.complete_check(uuid,uuid,bigint,jsonb,jsonb,text,text,jsonb) TO pedicule_worker;
--> statement-breakpoint
CREATE FUNCTION pedicule.openai_callback(event_key text,response_key text,event_kind text,fingerprint text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE saved public.callback_receipts; job uuid;
BEGIN
  INSERT INTO public.callback_receipts(event_id,external_id,kind,digest,state)
    VALUES(event_key,response_key,event_kind,fingerprint,'waiting') ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO STRICT saved FROM public.callback_receipts WHERE event_id=event_key;
    IF saved.digest<>fingerprint OR saved.external_id<>response_key OR saved.kind<>event_kind THEN
      UPDATE public.callback_receipts SET state='quarantined' WHERE event_id=event_key;
      RETURN 'quarantined';
    END IF;
    RETURN 'duplicate';
  END IF;
  SELECT check_id INTO job FROM public.external_tasks
    WHERE supplier='openai' AND account='platform' AND external_id=response_key;
  IF NOT FOUND THEN RETURN 'waiting'; END IF;
  UPDATE public.callback_receipts SET state='matched' WHERE event_id=event_key;
  UPDATE public.checks SET due_at=clock_timestamp() WHERE id=job AND status='waiting' AND lease IS NULL;
  RETURN 'matched';
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.openai_callback(text,text,text,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.openai_callback(text,text,text,text) TO pedicule_runtime;
