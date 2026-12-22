CREATE TABLE "check_groups" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"work_id" uuid PRIMARY KEY NOT NULL,
	"comparison_id" uuid NOT NULL,
	"summary" jsonb
);
--> statement-breakpoint
ALTER TABLE "check_groups" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "schedule_occurrences" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"schedule_id" uuid NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"started_at" timestamp with time zone,
	"status" text NOT NULL,
	"reason" text,
	"check_id" uuid,
	CONSTRAINT "schedule_occurrences_check_id_unique" UNIQUE("check_id"),
	CONSTRAINT "scheduled_window" UNIQUE("schedule_id","due_at"),
	CONSTRAINT "occurrence_state" CHECK ("schedule_occurrences"."status" in ('started','late','missed','blocked') and ("schedule_occurrences"."status" in ('started','late'))=("schedule_occurrences"."check_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "schedule_occurrences" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "schedules" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text NOT NULL,
	"hostname" text NOT NULL,
	"quote_id" uuid NOT NULL,
	"request_key" uuid NOT NULL,
	"timing" jsonb NOT NULL,
	"missed" text NOT NULL,
	"cap_micros" bigint NOT NULL,
	"template" jsonb NOT NULL,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"reason" text,
	"next_due_at" timestamp with time zone,
	CONSTRAINT "schedules_quote_id_unique" UNIQUE("quote_id"),
	CONSTRAINT "schedule_scope" UNIQUE("workspace_id","project_id","id"),
	CONSTRAINT "schedule_request" UNIQUE("workspace_id","project_id","request_key"),
	CONSTRAINT "schedule_rules" CHECK ("schedules"."status" in ('active','paused','canceled') and ("schedules"."status"='active')=("schedules"."next_due_at" is not null) and "schedules"."missed" in ('skip','fresh') and "schedules"."cap_micros">0)
);
--> statement-breakpoint
ALTER TABLE "schedules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "checks" DROP CONSTRAINT "check_outcome";--> statement-breakpoint
ALTER TABLE "checks" DROP CONSTRAINT "check_state";--> statement-breakpoint
ALTER TABLE "checks" ADD COLUMN "throttles" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "check_groups" ADD CONSTRAINT "check_groups_workspace_id_project_id_work_id_provider_work_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","work_id") REFERENCES "public"."provider_work"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_occurrences" ADD CONSTRAINT "schedule_occurrences_workspace_id_project_id_schedule_id_schedules_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","schedule_id") REFERENCES "public"."schedules"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_occurrences" ADD CONSTRAINT "schedule_occurrences_workspace_id_project_id_check_id_checks_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","check_id") REFERENCES "public"."checks"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_workspace_id_project_id_quote_id_spend_quotes_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","quote_id") REFERENCES "public"."spend_quotes"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "run_groups" ON "check_groups" USING btree ("comparison_id");--> statement-breakpoint
CREATE INDEX "schedule_due" ON "schedules" USING btree ("next_due_at") WHERE status='active';--> statement-breakpoint
ALTER TABLE "checks" ADD CONSTRAINT "check_outcome" CHECK ("checks"."outcome" in ('pending','answered','refused','no_overview','failed','unknown_submission','unsupported','skipped','canceled'));--> statement-breakpoint
ALTER TABLE "checks" ADD CONSTRAINT "check_state" CHECK ("checks"."status" in ('queued','submitting','waiting','analyzing','completed','failed','unresolved','canceled'));
--> statement-breakpoint
CREATE POLICY schedule_owner ON schedules TO pedicule_runtime
  USING (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id))
  WITH CHECK (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY occurrence_owner ON schedule_occurrences FOR SELECT TO pedicule_runtime
  USING (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY group_read ON check_groups FOR SELECT TO pedicule_runtime USING (pedicule.assigned(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY group_write ON check_groups FOR INSERT TO pedicule_runtime
  WITH CHECK (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id));
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE(status,reason,next_due_at,hostname,approved_at) ON schedules TO pedicule_runtime;
--> statement-breakpoint
GRANT SELECT ON schedule_occurrences TO pedicule_runtime;
--> statement-breakpoint
GRANT SELECT,INSERT ON check_groups TO pedicule_runtime;
--> statement-breakpoint
INSERT INTO check_groups(workspace_id,project_id,work_id,comparison_id)
 SELECT DISTINCT c.workspace_id,c.project_id,w.id,c.comparison_id FROM checks c JOIN provider_work w ON w.hold_id=c.hold_id;
--> statement-breakpoint
CREATE FUNCTION pedicule.expand_run(reservation uuid,template jsonb) RETURNS uuid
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
     account_key:=CASE WHEN h.funding='customer' THEN 'connection:'||(q#>>'{plan,connectionId}')
       WHEN spec#>>'{route,supplier}'='openai' THEN 'platform' ELSE 'platform:'||(spec#>>'{route,supplier}') END;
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
REVOKE ALL ON FUNCTION pedicule.expand_run(uuid,jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.expand_run(uuid,jsonb) TO pedicule_runtime;
--> statement-breakpoint
CREATE FUNCTION pedicule.run_progress(run_id uuid) RETURNS jsonb
LANGUAGE sql STABLE STRICT SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object(
  'planned',count(*),'pending',count(*) FILTER(WHERE outcome='pending'),
  'answered',count(*) FILTER(WHERE outcome='answered'),'noOverview',count(*) FILTER(WHERE outcome='no_overview'),
  'failed',count(*) FILTER(WHERE outcome IN ('refused','failed')),
  'skipped',count(*) FILTER(WHERE outcome IN ('unsupported','skipped')),
  'canceled',count(*) FILTER(WHERE outcome='canceled'),'unknown',count(*) FILTER(WHERE outcome='unknown_submission'),
  'partial',bool_or(outcome NOT IN ('answered','no_overview','pending')),
  'finishedAt',CASE WHEN bool_and(finished_at IS NOT NULL) THEN max(finished_at) END,'spentMicros',coalesce(sum(cost_micros),0))
 FROM public.checks WHERE comparison_id=run_id HAVING count(*)>0
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.run_progress(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.run_progress(uuid) TO pedicule_runtime;
--> statement-breakpoint
CREATE FUNCTION pedicule.cancel_check(w uuid,p uuid,job uuid,one_slot boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE run_id uuid; r record;
BEGIN
 IF (pedicule.owns(w) AND pedicule.in_project(w,p)) IS NOT TRUE THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(w::text,0));
 SELECT comparison_id INTO run_id FROM public.checks WHERE workspace_id=w AND project_id=p AND id=job;
 IF NOT FOUND THEN RETURN NULL; END IF;
 FOR r IN SELECT id,status FROM public.checks WHERE workspace_id=w AND project_id=p AND comparison_id=run_id
   AND (NOT one_slot OR id=job) AND status IN ('submitting','queued') ORDER BY ordinal FOR UPDATE
 LOOP
   IF r.status='queued' THEN
     PERFORM pedicule.end_check(r.id,'canceled',NULL,0);
   ELSE
     UPDATE public.checks SET error='CANCEL_REQUESTED' WHERE id=r.id;
   END IF;
 END LOOP;
 RETURN pedicule.run_progress(run_id);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.cancel_check(uuid,uuid,uuid,boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.cancel_check(uuid,uuid,uuid,boolean) TO pedicule_runtime;
--> statement-breakpoint
CREATE FUNCTION pedicule.due_schedules() RETURNS TABLE(id uuid,due timestamptz,rule jsonb)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT s.id,s.next_due_at,s.timing FROM public.schedules s
 WHERE s.status='active' AND s.next_due_at<=now() ORDER BY s.next_due_at,s.id LIMIT 32
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.schedule_problem(s public.schedules,q jsonb,approved timestamptz) RETURNS text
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
       WHERE c.id=t->>'id' AND c.version=(t->>'capabilityVersion')::int AND c.permission_at IS NOT NULL AND c.verified_at IS NOT NULL
       AND (c.settings || jsonb_build_object('id',c.id,'capabilityVersion',c.version,'price',r.rates||jsonb_build_object('id',r.id)))
        = (t-ARRAY['unavailable','disabledMarkets'])
   ) OR EXISTS(SELECT FROM public.target_markets m WHERE m.workspace_id=w AND m.project_id=p
      AND m.target_id=t->>'id' AND q#>'{plan,markets}' ? m.market)
   THEN RETURN 'ROUTE_UNAVAILABLE'; END IF;
   IF q#>>'{plan,funding}'='customer' AND NOT EXISTS (
     SELECT FROM public.provider_connections k WHERE k.workspace_id=w AND k.project_id=p
       AND k.id=(q#>>'{plan,connectionId}')::uuid AND k.version=(q->>'connectionVersion')::int
       AND k.status='verified' AND k.supplier=t->>'supplier' AND k.verified_models ? (t->>'model')
       AND pedicule.connection_granted(w,p,k.owner_id)
   ) THEN RETURN 'CONNECTION_UNAVAILABLE'; END IF;
 END LOOP;
 RETURN NULL;
END $$;
--> statement-breakpoint
CREATE FUNCTION pedicule.schedule_budget(s public.schedules,q jsonb,billing_month text) RETURNS boolean
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE funding_type text:=q#>>'{plan,funding}'; slots int:=(q->>'planned')::int; permitted boolean;
BEGIN
 PERFORM pedicule.lock_entitlement(s.workspace_id,funding_type);
 INSERT INTO public.spend_budgets(workspace_id,project_id,funding,period,limit_micros,limit_units)
   VALUES(s.workspace_id,s.project_id,funding_type,billing_month,CASE WHEN funding_type='trial' THEN 1000000 ELSE 0 END,
     CASE WHEN funding_type='trial' THEN 100 ELSE 0 END) ON CONFLICT DO NOTHING;
 WITH balances AS (
   SELECT h.project_id,
     greatest(coalesce(sum(u.amount_micros),0),CASE WHEN h.status='running' OR h.status='reserved' AND h.expires_at>now() THEN h.amount_micros ELSE 0 END) amount,
     greatest(coalesce(sum(u.units),0),CASE WHEN h.status='running' OR h.status='reserved' AND h.expires_at>now() THEN h.units ELSE 0 END) used
   FROM public.spend_holds h LEFT JOIN public.usage_events u ON h.id=u.hold_id
   WHERE h.workspace_id=s.workspace_id AND h.funding=funding_type AND h.period=billing_month GROUP BY h.id
 ), totals AS (
   SELECT coalesce(sum(amount),0) spent,coalesce(sum(used),0) units,
     coalesce(sum(amount) FILTER(WHERE project_id=s.project_id),0) local_spent,
     coalesce(sum(used) FILTER(WHERE project_id=s.project_id),0) local_units FROM balances
 )
 SELECT e.enabled AND e.limit_micros>=spent+s.cap_micros AND e.limit_units>=units+slots
   AND b.limit_micros>=local_spent+s.cap_micros AND b.limit_units>=local_units+slots INTO permitted
 FROM totals,public.funding_entitlements e JOIN public.spend_budgets b USING (workspace_id,funding)
 WHERE e.workspace_id=s.workspace_id AND e.funding=funding_type AND b.project_id=s.project_id AND b.period=billing_month;
 RETURN coalesce(permitted,false);
END $$;
--> statement-breakpoint
CREATE FUNCTION pedicule.take_window(schedule_key uuid,intended timestamptz,following timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 s public.schedules; q public.spend_quotes; w uuid; p uuid; reason_code text;
 stamp timestamptz; late boolean; request_id uuid:=gen_random_uuid(); quote_key uuid; hold_key uuid;
 billing_month text; month_end timestamptz; first_job uuid;
 zone text; next_local timestamp;
BEGIN
 SELECT workspace_id INTO w FROM public.schedules WHERE id=schedule_key AND status='active' AND next_due_at=intended;
 IF NOT FOUND OR intended>clock_timestamp() OR following<=intended OR following IS NULL THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(w::text,0));
 SELECT * INTO s FROM public.schedules WHERE id=schedule_key AND status='active' AND next_due_at=intended FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 zone:=s.timing->>'timeZone';
 next_local:=((intended AT TIME ZONE zone)::date+CASE WHEN s.timing->>'cadence'='weekly' THEN 7 ELSE 1 END)
   +(s.timing->>'time')::time;
 IF (following AT TIME ZONE zone)<>next_local AND following<>(next_local AT TIME ZONE zone) THEN RETURN false; END IF;
 stamp:=clock_timestamp();
 p:=s.project_id;
 late:=stamp>intended+interval '1 minute';
 PERFORM set_config('pedicule.workspace',w::text,true),set_config('pedicule.project',p::text,true),set_config('pedicule.actor',s.owner_id,true);
 SELECT * INTO STRICT q FROM public.spend_quotes WHERE id=s.quote_id AND workspace_id=w AND project_id=p AND creator_id=s.owner_id;
 UPDATE public.schedules SET next_due_at=following WHERE id=s.id;
 IF following<=stamp OR (late AND s.missed='skip') THEN
   INSERT INTO public.schedule_occurrences(workspace_id,project_id,schedule_id,due_at,status,reason)
    VALUES(w,p,s.id,intended,'missed','WINDOW_MISSED');
   RETURN true;
 END IF;
 billing_month:=to_char(stamp AT TIME ZONE 'UTC','YYYY-MM');
 month_end:=(date_trunc('month',stamp AT TIME ZONE 'UTC')+interval '1 month') AT TIME ZONE 'UTC';
 reason_code:=pedicule.schedule_problem(s,q.data,s.approved_at);
 IF reason_code IS NULL AND NOT pedicule.schedule_budget(s,q.data,billing_month) THEN reason_code:='BUDGET_EXCEEDED'; END IF;
 IF reason_code IS NOT NULL THEN
   UPDATE public.schedules SET status='paused',reason=reason_code,next_due_at=NULL WHERE id=s.id;
   INSERT INTO public.schedule_occurrences(workspace_id,project_id,schedule_id,due_at,status,reason)
     VALUES(w,p,s.id,intended,'blocked',reason_code);
   RETURN true;
 END IF;
 INSERT INTO public.spend_quotes(workspace_id,project_id,set_id,creator_id,data,expires_at)
   VALUES(w,p,q.set_id,s.owner_id,q.data,stamp) RETURNING id INTO quote_key;
 INSERT INTO public.spend_holds(workspace_id,project_id,quote_id,owner_id,request_key,fingerprint,period,funding,status,amount_micros,units,expires_at)
   VALUES(w,p,quote_key,s.owner_id,request_id,request_id::text,billing_month,q.data#>>'{plan,funding}','reserved',s.cap_micros,
     (q.data->>'eligible')::int,least(month_end,stamp+interval '15 minutes')) RETURNING id INTO hold_key;
 WITH batches AS (
   INSERT INTO public.provider_work(workspace_id,project_id,hold_id,target_id,market,quantity,attempt_micros)
    SELECT w,p,hold_key,t->>'targetId',t->>'market',(t->>'count')::int,(t#>>'{cost,total}')::bigint/(t->>'count')::int
    FROM jsonb_array_elements(q.data->'coverage') t RETURNING id
 )
 INSERT INTO public.provider_outbox(workspace_id,project_id,work_id) SELECT w,p,id FROM batches;
 first_job:=pedicule.expand_run(hold_key,s.template);
 INSERT INTO public.schedule_occurrences(workspace_id,project_id,schedule_id,due_at,started_at,status,check_id)
   VALUES(w,p,s.id,intended,stamp,CASE WHEN late THEN 'late' ELSE 'started' END,first_job);
 RETURN true;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.schedule_problem(public.schedules,jsonb,timestamptz),pedicule.schedule_budget(public.schedules,jsonb,text),pedicule.due_schedules(),pedicule.take_window(uuid,timestamptz,timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.due_schedules(),pedicule.take_window(uuid,timestamptz,timestamptz) TO pedicule_worker;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.end_check(check_key uuid,outcome text,failure text,amount bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE h uuid; maximum bigint;
BEGIN
  UPDATE public.checks SET status=$2,error=failure,finished_at=clock_timestamp(),lease=NULL,
    outcome=CASE WHEN $2='canceled' THEN 'canceled'
      WHEN $2='failed' AND failure IN ('MONITORING_REQUIRED','SCHEDULE_PAUSED','ACCESS_REVOKED','AUTHORIZATION_CHANGED','BUDGET_EXCEEDED') THEN 'skipped'
      WHEN $2='unresolved' THEN 'unknown_submission' WHEN $2='failed' THEN
      CASE WHEN failure IN ('UNSUPPORTED_PLAN','UNSUPPORTED_MARKET','UNSUPPORTED_QUESTION','ROUTE_UNAVAILABLE') THEN 'unsupported' ELSE 'failed' END
      ELSE checks.outcome END,
    cost_micros=CASE WHEN failure='OPENAI_QUOTA_EXHAUSTED' THEN 0 ELSE amount END
    WHERE id=check_key RETURNING hold_id,(input->>'maximumMicros')::bigint INTO h,maximum;
  IF amount>maximum THEN failure:='BUDGET_EXCEEDED'; END IF;
  UPDATE public.external_tasks SET finished_at=clock_timestamp() WHERE check_id=check_key;
  IF failure IN ('ACCESS_REVOKED','MONITORING_REQUIRED','AUTHORIZATION_CHANGED','ROUTE_UNAVAILABLE','CONNECTION_UNAVAILABLE',
     'BUDGET_EXCEEDED','PROVIDER_UNAVAILABLE','OPENAI_QUOTA_EXHAUSTED','OPENAI_SPEND_LIMIT') OR failure ~ '_(401|403)$' THEN
    UPDATE public.schedules SET status='paused',reason=failure,next_due_at=NULL
      WHERE status='active' AND id IN (
        SELECT o.schedule_id FROM public.schedule_occurrences o JOIN public.checks root ON root.id=o.check_id WHERE root.hold_id=h
      );
  END IF;
  PERFORM FROM public.spend_holds WHERE id=h FOR NO KEY UPDATE;
  IF EXISTS (SELECT FROM public.checks WHERE hold_id=h AND finished_at IS NULL) THEN RETURN; END IF;
  IF NOT EXISTS (SELECT FROM public.checks WHERE hold_id=h AND status='unresolved') THEN
    UPDATE public.spend_holds SET status=CASE WHEN EXISTS(SELECT FROM public.usage_events WHERE hold_id=h)
      THEN 'settled' ELSE 'released' END WHERE id=h AND status IN ('reserved','running');
  END IF;
  UPDATE public.check_groups g SET summary=pedicule.run_progress(g.comparison_id)
    FROM public.provider_work w WHERE w.hold_id=h AND g.work_id=w.id;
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
      SELECT s.* INTO schedule_row FROM public.schedules s JOIN public.schedule_occurrences o ON o.schedule_id=s.id
        JOIN public.checks root ON root.id=o.check_id WHERE root.hold_id=h.id;
      IF FOUND THEN
        why:=pedicule.schedule_problem(schedule_row,q,schedule_row.approved_at);
        IF schedule_row.reason IS NOT NULL THEN why:='SCHEDULE_PAUSED'; END IF;
        IF why IS NOT NULL THEN
          PERFORM pedicule.end_check(c.id,'failed',why,NULL);
          RETURN NULL;
        END IF;
      END IF;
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
      IF h.status NOT IN ('reserved','running') OR h.owner_id<>c.owner_id
        OR (h.status='reserved' AND h.expires_at<=clock_timestamp())
        OR h.period<>to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM')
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
  IF stage='rejected' AND c.status='submitting' AND c.error='CANCEL_REQUESTED' THEN
    PERFORM pedicule.end_check(c.id,'canceled',NULL,0);
  ELSIF stage='rejected' AND failure='OPENAI_429' AND c.status='submitting' AND a.receipt_id IS NULL AND c.throttles<2 THEN
    UPDATE public.checks SET lease=NULL,status='queued',throttles=throttles+1,
      due_at=clock_timestamp()+CASE WHEN throttles=0 THEN interval '30 seconds' ELSE interval '90 seconds' END WHERE id=c.id;
  ELSIF stage='rejected' AND c.status='submitting' THEN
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
    UPDATE public.checks SET error=NULL,lease=NULL,status=CASE WHEN stage='final' THEN 'analyzing' ELSE 'waiting' END,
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
CREATE OR REPLACE FUNCTION pedicule.due_checks() RETURNS SETOF uuid
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT id FROM (
   SELECT id, due_at, status, row_number() OVER (PARTITION BY workspace_id,input#>>'{route,supplier}' ORDER BY status='queued',due_at,ordinal) turn
   FROM public.checks WHERE finished_at IS NULL AND due_at<=now()
 ) AS ready ORDER BY status='queued',turn,due_at,id LIMIT 32
$$;
--> statement-breakpoint
CREATE INDEX supplier_submissions ON check_attempts(submitted_at) WHERE submitted_at IS NOT NULL;
--> statement-breakpoint
CREATE INDEX supplier_active ON checks((input#>>'{route,supplier}')) WHERE status IN ('submitting','waiting');
