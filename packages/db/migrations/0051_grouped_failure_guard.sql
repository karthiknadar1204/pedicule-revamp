CREATE FUNCTION pedicule.credential_failure(failure text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog,pg_temp AS $$
 SELECT failure IN ('PROVIDER_UNAVAILABLE','OPENAI_QUOTA_EXHAUSTED','OPENAI_SPEND_LIMIT')
   OR failure ~ '_(401|402|403)$'
$$;
REVOKE ALL ON FUNCTION pedicule.credential_failure(text) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.end_check(check_key uuid,outcome text,failure text,amount bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE h uuid;
BEGIN
  UPDATE public.checks SET status=$2,error=failure,finished_at=clock_timestamp(),lease=NULL,
    outcome=CASE WHEN $2='canceled' THEN 'canceled'
      WHEN $2='failed' AND failure IN ('MONITORING_REQUIRED','SCHEDULE_PAUSED','ACCOUNT_PAUSED','ACCESS_REVOKED','AUTHORIZATION_CHANGED') THEN 'skipped'
      WHEN $2='unresolved' THEN 'unknown_submission' WHEN $2='failed' THEN
      CASE WHEN failure IN ('UNSUPPORTED_PLAN','UNSUPPORTED_MARKET','UNSUPPORTED_QUESTION','ROUTE_UNAVAILABLE') THEN 'unsupported' ELSE 'failed' END
      ELSE checks.outcome END,
    cost_micros=CASE WHEN failure='OPENAI_QUOTA_EXHAUSTED' THEN 0 ELSE amount END
    WHERE id=check_key RETURNING hold_id INTO h;
  UPDATE public.external_tasks SET finished_at=clock_timestamp() WHERE check_id=check_key;
  IF failure IN ('ACCESS_REVOKED','MONITORING_REQUIRED','AUTHORIZATION_CHANGED','ROUTE_UNAVAILABLE','CONNECTION_UNAVAILABLE')
     OR pedicule.credential_failure(failure) THEN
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
      IF q ? 'targetConnections' AND EXISTS (
        SELECT FROM public.checks sibling JOIN public.check_attempts attempt ON attempt.check_id=sibling.id
        WHERE sibling.hold_id=h.id AND sibling.status='failed' AND attempt.account=a.account
          AND pedicule.credential_failure(sibling.error)
      ) THEN
        PERFORM pedicule.end_check(c.id,'failed','ACCOUNT_PAUSED',0);
        RETURN NULL;
      END IF;
      SELECT s.* INTO schedule_row FROM public.schedules s JOIN public.schedule_occurrences o ON o.schedule_id=s.id
        JOIN public.checks root ON root.id=o.check_id WHERE root.hold_id=h.id;
      IF FOUND THEN
        why:=pedicule.schedule_problem(schedule_row,q,schedule_row.approved_at);
        IF q ? 'targetConnections' AND why IN ('CONNECTION_UNAVAILABLE','ROUTE_UNAVAILABLE') THEN why:=NULL; END IF;
        IF schedule_row.reason IS NOT NULL AND NOT (q ? 'targetConnections' AND
          (schedule_row.reason IN ('ACCESS_REVOKED','ROUTE_UNAVAILABLE','CONNECTION_UNAVAILABLE')
            OR pedicule.credential_failure(schedule_row.reason)))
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
