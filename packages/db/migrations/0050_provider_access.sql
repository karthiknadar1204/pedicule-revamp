CREATE TABLE "provider_verifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"supplier" text NOT NULL,
	"model" text NOT NULL,
	"search" boolean NOT NULL,
	"input_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"cached_tokens" integer NOT NULL,
	"searches" integer NOT NULL,
	"cost_micros" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "verification_usage" CHECK (version>0 AND input_tokens>=cached_tokens AND cached_tokens>=0 AND output_tokens>=0 AND searches>=0 AND cost_micros>=0)
);
--> statement-breakpoint
ALTER TABLE "provider_verifications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "provider_verifications" ADD CONSTRAINT "provider_verifications_connection_id_provider_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."provider_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_verifications" ADD CONSTRAINT "provider_verifications_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "verification_project" ON "provider_verifications" USING btree ("workspace_id","project_id","created_at");
--> statement-breakpoint
WITH models(id, assistant, supplier, model, input_rate, output_rate, search_allowance, plain) AS (
  VALUES
    ('mini', 'GPT-5.4 mini', 'openai', 'gpt-5.4-mini-2026-03-17', 750000, 4500000, 100000, false),
    ('claude', 'Claude Haiku 4.5', 'anthropic', 'claude-haiku-4-5-20251001', 1000000, 5000000, 50000, false),
    ('sonnet', 'Claude Sonnet 4.6', 'anthropic', 'claude-sonnet-4-6', 3000000, 15000000, 130000, true),
    ('gemini-api', 'Gemini 3.1 Flash-Lite', 'google', 'gemini-3.1-flash-lite', 250000, 1500000, 56000, false),
    ('gemini-flash', 'Gemini 3.6 Flash', 'google', 'gemini-3.6-flash', 1500000, 7500000, 56000, true),
    ('perplexity', 'Perplexity Sonar', 'perplexity', 'perplexity/sonar', 250000, 2500000, 5000, false),
    ('hydra', 'Perplexity Hydra 1 Flash', 'perplexity', 'perplexity/hydra-1-flash', 150000, 500000, 5000, true),
    ('router-claude', 'Claude Haiku 4.5 via OpenRouter', 'openrouter', 'anthropic/claude-haiku-4.5', 1000000, 5000000, 50000, true),
    ('router-gemini', 'Gemini 3.1 Flash-Lite via OpenRouter', 'openrouter', 'google/gemini-3.1-flash-lite', 250000, 1500000, 0, true),
    ('concentrate-gpt', 'GPT-5.4 mini via Concentrate', 'concentrate', 'openai/gpt-5.4-mini', 750000, 4500000, 100000, true),
    ('concentrate-claude', 'Claude Haiku 4.5 via Concentrate', 'concentrate', 'anthropic/claude-haiku-4-5', 1000000, 5000000, 50000, true),
    ('concentrate-gemini', 'Gemini 3.1 Flash-Lite via Concentrate', 'concentrate', 'google/gemini-3.1-flash-lite', 250000, 1500000, 56000, true),
    ('merge-gpt', 'GPT-5.4 mini via Merge', 'merge', 'openai/gpt-5.4-mini', 750000, 4500000, 100000, true),
    ('merge-claude', 'Claude Haiku 4.5 via Merge', 'merge', 'anthropic/claude-haiku-4-5', 1000000, 5000000, 50000, true),
    ('merge-gemini', 'Gemini 3.1 Flash-Lite via Merge', 'merge', 'google/gemini-3.1-flash-lite', 250000, 1500000, 0, true)
), targets AS (
  SELECT models.*, web, id || CASE WHEN web THEN '-search' ELSE '' END AS target
  FROM models CROSS JOIN (VALUES (false), (true)) AS modes(web)
  WHERE CASE WHEN web THEN search_allowance>0 ELSE plain END
), prices AS (
  INSERT INTO price_versions(id, target_id, rates)
  SELECT target || '-v1', target, jsonb_build_object(
    'currency','USD','input',input_rate,'output',output_rate,
    'observation',0,'search',CASE WHEN web THEN search_allowance ELSE 0 END,'judgment',0,'rendering',0)
  FROM targets RETURNING id, target_id
)
INSERT INTO provider_capabilities(id,version,permission_at,verified_at,reason,settings,rate)
SELECT t.target, 1, now(), NULL,
  CASE WHEN web AND supplier IN ('merge','concentrate','openrouter') THEN 'Verify this model with search on your router key.'
       ELSE 'Connect and verify a matching project API key.' END,
  jsonb_build_object(
    'assistant',assistant || CASE WHEN web THEN ' + web' ELSE '' END,
    'channel',CASE WHEN supplier IN ('merge','concentrate','openrouter') THEN 'router' ELSE 'api' END,
    'supplier', supplier,'model',model,'login','api-key','search',web,'customerOnly',true,
    'markets',base.settings->'markets','languages',base.settings->'languages',
    'capabilities',jsonb_build_object('text',true,'inlineCitations',web,'sources',web,'queries',web,'location',false)),
  p.id
FROM targets t JOIN prices p ON p.target_id=t.target
JOIN provider_capabilities base ON base.id='nano';
--> statement-breakpoint
GRANT SELECT, INSERT ON provider_verifications TO pedicule_runtime;
CREATE POLICY read_provider_verifications ON provider_verifications FOR SELECT TO pedicule_runtime
 USING (pedicule.manages_site(workspace_id,project_id));
CREATE POLICY record_provider_verifications ON provider_verifications FOR INSERT TO pedicule_runtime
 WITH CHECK (pedicule.manages_site(workspace_id,project_id) AND EXISTS (
   SELECT FROM provider_connections c WHERE c.id=connection_id AND c.workspace_id=provider_verifications.workspace_id
     AND c.project_id=provider_verifications.project_id AND c.supplier=provider_verifications.supplier
 ));

--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.expand_run(reservation uuid,template jsonb) RETURNS uuid
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 h public.spend_holds; q jsonb; w public.provider_work;
 n int:=0; i int; pos int; repeats int; start_key uuid:=gen_random_uuid(); run_id uuid;
 item jsonb; spec jsonb; task uuid; attempt uuid; account_key text;
BEGIN
 SELECT * INTO STRICT h FROM public.spend_holds WHERE id=reservation;
 SELECT data INTO STRICT q FROM public.spend_quotes WHERE id=h.quote_id;
 repeats:=(q#>>'{plan,repeats}')::int;
 IF h.status<>'reserved' OR h.units<>jsonb_array_length(template)*repeats OR h.units>1000 OR repeats NOT BETWEEN 1 AND 13 THEN
   RAISE EXCEPTION 'Invalid comparison size';
 END IF;
 run_id:=CASE WHEN h.units=1 THEN start_key ELSE gen_random_uuid() END;
 FOR w IN SELECT b.* FROM public.provider_work b JOIN jsonb_array_elements(q->'coverage') WITH ORDINALITY t(data,idx)
    ON b.target_id=t.data->>'targetId' AND b.market=t.data->>'market' WHERE b.hold_id=h.id ORDER BY t.idx
 LOOP
   INSERT INTO public.check_groups(workspace_id,project_id,work_id,comparison_id) VALUES(h.workspace_id,h.project_id,w.id,run_id);
   pos:=0;
   FOR item IN SELECT value FROM jsonb_array_elements(template)
     WHERE value#>>'{input,route,id}'=w.target_id AND value#>>'{input,market}'=w.market
   LOOP
     spec:=item->'input';
     IF (spec->>'maximumMicros')::bigint IS DISTINCT FROM w.attempt_micros THEN RAISE EXCEPTION 'Invalid attempt cap'; END IF;
     IF h.funding<>'customer' OR q#>>'{plan,connectionId}' IS NULL THEN RAISE EXCEPTION 'Missing project connection'; END IF;
     account_key:='connection:' || coalesce(
       q#>>ARRAY['targetConnections',w.target_id,'id'],q#>>'{plan,connectionId}');
     FOR i IN 1..repeats LOOP
       attempt:=gen_random_uuid();
       task:=CASE WHEN n=0 THEN start_key ELSE gen_random_uuid() END;
       INSERT INTO public.billable_attempts(workspace_id,project_id,hold_id,id,work_id,slot,attempt)
         VALUES(h.workspace_id,h.project_id,h.id,attempt,w.id,pos,1);
       INSERT INTO public.checks(workspace_id,project_id,id,owner_id,request_key,quote_id,hold_id,comparison_id,ordinal,input)
         VALUES(h.workspace_id,h.project_id,task,h.owner_id,CASE WHEN n=0 THEN h.request_key ELSE gen_random_uuid() END,h.quote_id,h.id,run_id,n,
           spec||jsonb_build_object('attemptId',attempt,'repeat',i));
       INSERT INTO public.check_attempts(workspace_id,project_id,check_id,attempt_id,account)
         VALUES(h.workspace_id,h.project_id,task,attempt,account_key);
       IF spec->>'purpose'='measurement' THEN
         INSERT INTO public.observations(workspace_id,project_id,check_id,prompt_id,revision,target,capability_version,market,repeat)
           VALUES(h.workspace_id,h.project_id,task,(spec->>'promptId')::uuid,(item->>'revision')::int,w.target_id,
             (spec#>>'{route,capabilityVersion}')::int,w.market,i);
       END IF;
       pos:=pos+1;
       n:=n+1;
     END LOOP;
   END LOOP;
   IF pos<>w.quantity THEN RAISE EXCEPTION 'Group size changed'; END IF;
 END LOOP;
 IF n<>h.units THEN RAISE EXCEPTION 'Incomplete comparison'; END IF;
 RETURN start_key;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.schedule_problem(s public.schedules,q jsonb,approved timestamptz) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE t jsonb; w uuid:=s.workspace_id; p uuid:=s.project_id;
BEGIN
 IF pedicule.owns(w) IS NOT TRUE OR NOT EXISTS (
   SELECT FROM public.project_service_grants g JOIN public.site_profiles a USING(workspace_id,project_id)
   WHERE g.workspace_id=w AND g.project_id=p AND g.created_at<=approved AND a.hostname=s.hostname
     AND pedicule.current_proof(w,p,s.hostname)
 ) THEN RETURN 'MONITORING_REQUIRED'; END IF;
 IF (q#>>'{cost,total}')::bigint<>s.cap_micros OR (q->>'planned')::int<>(q->>'eligible')::int OR q->'plan'?'purpose'
   THEN RETURN 'APPROVAL_CHANGED'; END IF;
 FOR t IN SELECT value FROM jsonb_array_elements(q->'targets') LOOP
   IF NOT EXISTS (
     SELECT FROM public.provider_capabilities c JOIN public.price_versions r ON c.rate=r.id AND r.target_id=c.id
       WHERE c.id=t->>'id' AND c.version=(t->>'capabilityVersion')::int AND c.permission_at IS NOT NULL AND (c.settings->'customerOnly'='true'::jsonb OR c.verified_at IS NOT NULL)
       AND (c.settings || jsonb_build_object('id',c.id,'capabilityVersion',c.version,'price',r.rates||jsonb_build_object('id',r.id)))
        = (t-ARRAY['unavailable','disabledMarkets'])
   ) OR EXISTS(SELECT FROM public.target_markets m WHERE m.workspace_id=w AND m.project_id=p
      AND m.target_id=t->>'id' AND q#>'{plan,markets}' ? m.market)
   THEN RETURN 'ROUTE_UNAVAILABLE'; END IF;
   IF q#>>'{plan,funding}' IS DISTINCT FROM 'customer' OR NOT EXISTS (
     SELECT FROM public.provider_connections k WHERE k.workspace_id=w AND k.project_id=p
       AND k.id=coalesce(q#>>ARRAY['targetConnections',t->>'id','id'],q#>>'{plan,connectionId}')::uuid
       AND k.version=coalesce(q#>>ARRAY['targetConnections',t->>'id','version'],q->>'connectionVersion')::int
       AND (t->>'channel'<>'router' OR t->>'search'<>'true' OR k.verified_models ? ('search:'||(t->>'model')))
       AND k.status='verified' AND k.supplier=t->>'supplier' AND k.verified_models ? (t->>'model')
       AND pedicule.connection_granted(w,p,k.owner_id)
   ) THEN RETURN 'CONNECTION_UNAVAILABLE'; END IF;
 END LOOP;
 RETURN NULL;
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
  schedule_row public.schedules;
  why text;
  supplier_key text;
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
        id=coalesce(q#>>ARRAY['targetConnections',c.input#>>'{route,id}','id'],q#>>'{plan,connectionId}')::uuid
        AND version=coalesce(q#>>ARRAY['targetConnections',c.input#>>'{route,id}','version'],q->>'connectionVersion')::int
        AND status='verified'
        AND (c.input#>>'{route,channel}'<>'router' OR c.input->>'search'<>'true' OR verified_models ? ('search:'||(c.input->>'model')))
        AND supplier=c.input#>>'{route,supplier}' AND verified_models ? (c.input->>'model')
        AND pedicule.connection_granted(ws,c.project_id,owner_id);
      IF FOUND THEN
        secret:=jsonb_build_object('id',k.id,'workspaceId',ws,'projectId',k.project_id,'ownerId',k.owner_id,
          'version',k.version,'supplier',k.supplier,'sealed',k.sealed);
      END IF;
    END IF;
    IF pedicule.owns(ws) IS NOT TRUE OR secret IS NULL THEN
      PERFORM pedicule.end_check(c.id,CASE WHEN a.receipt_id IS NULL THEN 'failed' ELSE 'unresolved' END,'ACCESS_REVOKED',NULL);
      RETURN NULL;
    END IF;
    IF c.status='queued' THEN
      SELECT s.* INTO schedule_row FROM public.schedules s JOIN public.schedule_occurrences o ON o.schedule_id=s.id
        JOIN public.checks root ON root.id=o.check_id WHERE root.hold_id=h.id;
      IF FOUND THEN
        why:=pedicule.schedule_problem(schedule_row,q,schedule_row.approved_at);
        IF q ? 'targetConnections' AND why IN ('CONNECTION_UNAVAILABLE','ROUTE_UNAVAILABLE') THEN why:=NULL; END IF;
        IF schedule_row.reason IS NOT NULL AND NOT (q ? 'targetConnections' AND
          (schedule_row.reason IN ('ACCESS_REVOKED','ROUTE_UNAVAILABLE','CONNECTION_UNAVAILABLE','PROVIDER_UNAVAILABLE',
            'OPENAI_QUOTA_EXHAUSTED','OPENAI_SPEND_LIMIT') OR schedule_row.reason ~ '_(401|403)$'))
          THEN why:='SCHEDULE_PAUSED'; END IF;
        IF why IS NOT NULL THEN
          PERFORM pedicule.end_check(c.id,'failed',why,NULL);
          RETURN NULL;
        END IF;
      END IF;
      IF NOT EXISTS (
        SELECT FROM public.provider_capabilities p WHERE p.id=c.input#>>'{route,id}'
          AND p.version=(c.input#>>'{route,capabilityVersion}')::int
          AND p.permission_at IS NOT NULL AND (p.settings->'customerOnly'='true'::jsonb OR p.verified_at IS NOT NULL) AND p.rate=c.input#>>'{price,id}'
          AND p.settings->>'supplier'=c.input#>>'{route,supplier}' AND p.settings->>'channel'=c.input#>>'{route,channel}'
          AND p.settings->>'model'=c.input->>'model' AND p.settings->'search'=c.input->'search'
          AND p.settings->'markets' ? (c.input->>'market') AND p.settings->'languages' ? (c.input->>'language')
      ) THEN
        PERFORM pedicule.end_check(c.id,'failed','ROUTE_UNAVAILABLE',NULL);
        RETURN NULL;
      END IF;
      IF h.status NOT IN ('reserved','running') OR h.owner_id<>c.owner_id
        OR (h.status='reserved' AND h.expires_at<=clock_timestamp())
        OR EXISTS(SELECT FROM public.target_markets t WHERE t.workspace_id=ws AND t.project_id=c.project_id
          AND t.target_id=c.input#>>'{route,id}' AND t.market=c.input->>'market')
        OR NOT EXISTS(SELECT FROM public.provider_outbox WHERE work_id=(SELECT work_id FROM public.billable_attempts WHERE id=a.attempt_id))
      THEN
        PERFORM pedicule.end_check(c.id,'failed','AUTHORIZATION_CHANGED',NULL);
        RETURN NULL;
      END IF;
      supplier_key:=c.input#>>'{route,supplier}';
      PERFORM pg_advisory_xact_lock(hashtextextended('supplier/'||supplier_key,0));
      IF (SELECT count(*) FROM public.checks x WHERE x.status IN ('submitting','waiting')
        AND x.input#>>'{route,supplier}'=supplier_key)>=4
        OR (SELECT count(*) FROM public.check_attempts a1 JOIN public.checks x ON x.id=a1.check_id
          WHERE a1.submitted_at>clock_timestamp()-interval '1 second' AND x.input#>>'{route,supplier}'=supplier_key)>=12 THEN
        UPDATE public.checks SET due_at=clock_timestamp()+interval '1 second' WHERE id=c.id;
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
    CASE WHEN c.input#>>'{route,id}'='google-overview' THEN interval '300 seconds'
         WHEN c.input#>>'{route,channel}'='app' THEN interval '150 seconds' ELSE interval '90 seconds' END WHERE id=c.id;
  RETURN jsonb_build_object('lease',token,'input',c.input,'receiptId',a.receipt_id,'raw',a.raw,'receivedAt',a.received_at,'credential',secret);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.invalidate_connection() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  WITH released AS (
    UPDATE public.spend_holds h SET status='released'
    FROM public.spend_quotes q WHERE h.quote_id=q.id AND h.workspace_id=OLD.workspace_id
      AND h.project_id=OLD.project_id AND h.status='reserved'
      AND (q.data->'plan'->>'connectionId'=OLD.id::text OR EXISTS (
        SELECT FROM jsonb_each_text(q.data#>'{plan,targetConnections}') mapping WHERE mapping.value=OLD.id::text))
      AND (NOT q.data ? 'targetConnections' OR NOT EXISTS (
        SELECT FROM public.checks c WHERE c.hold_id=h.id))
    RETURNING h.id
  )
  DELETE FROM public.provider_outbox o USING public.provider_work w,released r
    WHERE w.hold_id=r.id AND o.work_id=w.id;
  RETURN NEW;
END $$;
