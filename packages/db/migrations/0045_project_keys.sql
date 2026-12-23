UPDATE agent_grants SET scopes=array_remove(scopes,'checks') WHERE 'checks'=ANY(scopes);
UPDATE agent_requests SET scopes=array_remove(scopes,'checks') WHERE 'checks'=ANY(scopes);
UPDATE writing_grants SET stopped_at=now() WHERE stopped_at IS NULL AND method IS NOT NULL;
UPDATE content_intelligence SET stopped_at=now() WHERE stopped_at IS NULL;
UPDATE assessment_approvals SET stopped_at=now() WHERE stopped_at IS NULL AND funding<>'customer';
UPDATE assessment_jobs j SET finished_at=now(), error='CONNECTION_UNAVAILABLE'
  FROM assessment_approvals a WHERE a.id=j.approval_id AND a.funding<>'customer' AND j.finished_at IS NULL;
UPDATE schedules s SET status='paused',reason='CONNECTION_UNAVAILABLE',next_due_at=NULL
  FROM spend_quotes q WHERE s.quote_id=q.id AND q.data#>>'{plan,funding}' IS DISTINCT FROM 'customer' AND s.status='active';
--> statement-breakpoint
ALTER TABLE "writing_grants" DROP CONSTRAINT "writing_permission";--> statement-breakpoint
ALTER TABLE "content_intelligence" DROP CONSTRAINT "analysis_limit";--> statement-breakpoint
ALTER TABLE "content_intelligence" ALTER COLUMN "expires_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "writing_grants" ADD COLUMN "connection_id" uuid;--> statement-breakpoint
ALTER TABLE "writing_grants" ADD COLUMN "connection_version" integer;--> statement-breakpoint
ALTER TABLE "content_intelligence" ADD COLUMN "connection_id" uuid;--> statement-breakpoint
ALTER TABLE "content_intelligence" ADD COLUMN "connection_version" integer;--> statement-breakpoint
ALTER TABLE "writing_grants" DROP COLUMN "limit_micros";--> statement-breakpoint
ALTER TABLE "content_intelligence" DROP COLUMN "limit_micros";--> statement-breakpoint
ALTER TABLE "content_intelligence" DROP COLUMN "limit_units";--> statement-breakpoint
ALTER TABLE "writing_grants" ADD CONSTRAINT "writing_permission" CHECK ((mode='agent' and method is null) or (mode in ('once','monthly') and method is not null and method in ('batch','managed')));
--> statement-breakpoint
GRANT INSERT (connection_id,connection_version) ON content_intelligence TO pedicule_runtime;
CREATE FUNCTION pedicule.project_credential(w uuid,p uuid,actor text,key_id uuid,key_version integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('id',k.id,'workspaceId',w,'projectId',p,'ownerId',k.owner_id,
    'supplier',k.supplier,'version',k.version,'sealed',k.sealed)
 FROM public.provider_connections k JOIN public.workspaces ws ON ws.id=k.workspace_id
 WHERE k.id=key_id AND k.version=key_version AND k.status='verified' AND k.supplier='openai'
   AND k.workspace_id=w AND k.project_id=p AND ws.owner_id=actor AND (
     k.owner_id=ws.owner_id OR EXISTS(
       SELECT FROM public.workspace_members m JOIN public.project_access a USING(workspace_id,user_id)
       WHERE m.workspace_id=w AND a.project_id=p AND m.user_id=k.owner_id AND m.role='admin'))
$$;
REVOKE ALL ON FUNCTION pedicule.project_credential(uuid,uuid,text,uuid,integer) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.analysis_active(i public.content_intelligence)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT i.stopped_at IS NULL AND (i.expires_at IS NULL OR i.expires_at>now()) AND pedicule.content_authorized(i.workspace_id,i.project_id)
   AND EXISTS (SELECT FROM public.content_connections c JOIN public.workspaces w ON w.id=c.workspace_id
     JOIN public.site_profiles s ON (s.workspace_id,s.project_id)=(c.workspace_id,c.project_id)
     WHERE c.launch_id=i.grant_id AND c.workspace_id=i.workspace_id AND c.project_id=i.project_id
       AND w.owner_id=i.actor_id
       AND s.url=i.context->>'site' AND s.exclusions=i.context->'exclusions'
       AND c.repository->>'sha'=i.context#>>'{repository,sha}')
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.analysis_credential(target uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT pedicule.project_credential(i.workspace_id,i.project_id,i.actor_id,i.connection_id,i.connection_version)
 FROM public.content_intelligence i WHERE i.id=target AND pedicule.analysis_active(i)
$$;
REVOKE ALL ON FUNCTION pedicule.analysis_credential(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.analysis_credential(uuid) TO pedicule_worker;
CREATE FUNCTION pedicule.stop_key_jobs() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  UPDATE public.content_intelligence SET stopped_at=now()
    WHERE connection_id=OLD.id AND stopped_at IS NULL;
  UPDATE public.writing_grants SET stopped_at=now()
    WHERE connection_id=OLD.id AND stopped_at IS NULL;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pedicule.stop_key_jobs() FROM PUBLIC;
CREATE TRIGGER stop_key_jobs AFTER UPDATE ON provider_connections FOR EACH ROW
  WHEN (OLD.version<>NEW.version OR NEW.status<>'verified') EXECUTE FUNCTION pedicule.stop_key_jobs();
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
      UPDATE public.writing_runs SET status='stopped',reserved_micros=0,error='Reconnect the project OpenAI key.' WHERE id=target;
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
  RETURN jsonb_build_object('credential',credential,'task',payload,'method',g.method,'batchId',r.batch_id);
END $$;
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
     account_key:='connection:'||(q#>>'{plan,connectionId}');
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
       AND k.id=(q#>>'{plan,connectionId}')::uuid AND k.version=(q->>'connectionVersion')::int
       AND k.status='verified' AND k.supplier=t->>'supplier' AND k.verified_models ? (t->>'model')
       AND pedicule.connection_granted(w,p,k.owner_id)
   ) THEN RETURN 'CONNECTION_UNAVAILABLE'; END IF;
 END LOOP;
 RETURN NULL;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.take_window(schedule_key uuid,intended timestamptz,following timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 s public.schedules; q public.spend_quotes; w uuid; p uuid; reason_code text;
 stamp timestamptz; late boolean; request_id uuid:=gen_random_uuid(); quote_key uuid; hold_key uuid;
 usage_month text; first_job uuid;
 zone text; next_local timestamp;
BEGIN
 SELECT workspace_id INTO w FROM public.schedules WHERE id=schedule_key AND status='active' AND next_due_at=intended;
 IF NOT FOUND OR intended>clock_timestamp() OR following<=intended OR following IS NULL THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(w::text,0));
 SELECT * INTO s FROM public.schedules WHERE id=schedule_key AND status='active' AND next_due_at=intended FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 zone:=s.timing->>'timeZone';
 next_local:=((intended AT TIME ZONE zone)::date+CASE s.timing->>'cadence'
   WHEN 'daily' THEN 1 WHEN 'weekly' THEN 7
   WHEN 'custom' THEN (s.timing->>'intervalDays')::int END)
   +(s.timing->>'time')::time;
 IF next_local IS NULL OR next_local::date-(intended AT TIME ZONE zone)::date NOT BETWEEN 1 AND 90 THEN RETURN false; END IF;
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
 usage_month:=to_char(stamp AT TIME ZONE 'UTC','YYYY-MM');
 reason_code:=pedicule.schedule_problem(s,q.data,s.approved_at);
 IF reason_code IS NOT NULL THEN
   UPDATE public.schedules SET status='paused',reason=reason_code,next_due_at=NULL WHERE id=s.id;
   INSERT INTO public.schedule_occurrences(workspace_id,project_id,schedule_id,due_at,status,reason)
     VALUES(w,p,s.id,intended,'blocked',reason_code);
   RETURN true;
 END IF;
 INSERT INTO public.spend_quotes(workspace_id,project_id,set_id,creator_id,data,expires_at)
   VALUES(w,p,q.set_id,s.owner_id,q.data,stamp) RETURNING id INTO quote_key;
 INSERT INTO public.spend_holds(workspace_id,project_id,quote_id,owner_id,request_key,fingerprint,period,funding,status,amount_micros,units,expires_at)
   VALUES(w,p,quote_key,s.owner_id,request_id,request_id::text,usage_month,q.data#>>'{plan,funding}','reserved',s.cap_micros,
     (q.data->>'eligible')::int,stamp+interval '15 minutes') RETURNING id INTO hold_key;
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
CREATE OR REPLACE FUNCTION pedicule.end_check(check_key uuid,outcome text,failure text,amount bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE h uuid;
BEGIN
  UPDATE public.checks SET status=$2,error=failure,finished_at=clock_timestamp(),lease=NULL,
    outcome=CASE WHEN $2='canceled' THEN 'canceled'
      WHEN $2='failed' AND failure IN ('MONITORING_REQUIRED','SCHEDULE_PAUSED','ACCESS_REVOKED','AUTHORIZATION_CHANGED') THEN 'skipped'
      WHEN $2='unresolved' THEN 'unknown_submission' WHEN $2='failed' THEN
      CASE WHEN failure IN ('UNSUPPORTED_PLAN','UNSUPPORTED_MARKET','UNSUPPORTED_QUESTION','ROUTE_UNAVAILABLE') THEN 'unsupported' ELSE 'failed' END
      ELSE checks.outcome END,
    cost_micros=CASE WHEN failure='OPENAI_QUOTA_EXHAUSTED' THEN 0 ELSE amount END
    WHERE id=check_key RETURNING hold_id INTO h;
  UPDATE public.external_tasks SET finished_at=clock_timestamp() WHERE check_id=check_key;
  IF failure IN ('ACCESS_REVOKED','MONITORING_REQUIRED','AUTHORIZATION_CHANGED','ROUTE_UNAVAILABLE','CONNECTION_UNAVAILABLE',
     'PROVIDER_UNAVAILABLE','OPENAI_QUOTA_EXHAUSTED','OPENAI_SPEND_LIMIT') OR failure ~ '_(401|403)$' THEN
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
    IF pedicule.owns(ws) IS NOT TRUE OR secret IS NULL THEN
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
CREATE OR REPLACE FUNCTION pedicule.schedule_assessment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE approval public.assessment_approvals;
BEGIN
 SELECT g.* INTO approval FROM public.assessment_approvals g
 JOIN public.answers a ON a.id=NEW.answer_id
 JOIN public.checks c ON c.id=a.check_id AND c.workspace_id=g.workspace_id AND c.project_id=g.project_id
 JOIN public.workspaces w ON w.id=g.workspace_id AND w.owner_id=g.actor_id
 WHERE g.workspace_id=NEW.workspace_id AND g.project_id=NEW.project_id AND g.mode='future'
   AND g.stopped_at IS NULL AND c.created_at>=g.created_at AND g.funding='customer'
   AND c.input->>'purpose'='measurement'
 FOR UPDATE OF g;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF (SELECT count(*) FROM public.assessment_jobs j WHERE j.workspace_id=approval.workspace_id
   AND j.project_id=approval.project_id AND j.approval_id=approval.id) < approval.quantity THEN
   INSERT INTO public.assessment_jobs(workspace_id,project_id,approval_id,answer_id,revision)
   VALUES(NEW.workspace_id,NEW.project_id,approval.id,NEW.answer_id,NEW.revision) ON CONFLICT DO NOTHING;
 END IF;
 RETURN NULL;
END $$;
--> statement-breakpoint
DROP TRIGGER enable_funding ON workspaces;
DROP FUNCTION pedicule.initialize_funding();
DROP FUNCTION pedicule.schedule_budget(public.schedules,jsonb,text);
DROP FUNCTION pedicule.lock_entitlement(uuid,text);
DROP TABLE spend_budgets;
DROP TABLE funding_entitlements;
DROP TABLE agent_approvals;
