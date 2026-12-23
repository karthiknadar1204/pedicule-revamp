CREATE FUNCTION pedicule.queue_collector_dns_checks() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  due record;
  queued integer := 0;
BEGIN
  FOR due IN
    SELECT c.workspace_id, c.project_id, c.id, prior.requester_id
    FROM public.verification_challenges c
    JOIN public.site_collectors s USING(workspace_id,project_id,hostname)
    CROSS JOIN LATERAL (
      SELECT t.requester_id, t.status, t.created_at, pedicule.summary_allowed(t) AS allowed
      FROM public.tasks t
      WHERE t.workspace_id=c.workspace_id AND t.project_id=c.project_id
        AND t.kind='verification' AND t.challenge_id=c.id
      ORDER BY t.created_at DESC, t.id DESC LIMIT 1
    ) prior
    WHERE s.collection IS NOT NULL AND c.method='dns' AND c.verified_at IS NOT NULL
      AND c.expires_at>now() AND c.expires_at<=now()+interval '48 hours'
      AND prior.allowed AND prior.status IN ('completed','review')
      AND prior.created_at<=now()-interval '6 hours'
    ORDER BY c.expires_at,c.id LIMIT 100 FOR UPDATE OF c,s SKIP LOCKED
  LOOP
    IF NOT pg_try_advisory_xact_lock(hashtextextended(due.workspace_id::text,0)) THEN CONTINUE; END IF;
    IF EXISTS (
      SELECT FROM public.tasks WHERE workspace_id=due.workspace_id AND project_id=due.project_id
        AND challenge_id=due.id AND (status IN ('queued','running') OR created_at>now()-interval '6 hours')
    ) THEN CONTINUE; END IF;
    IF (SELECT count(*) FROM public.tasks WHERE workspace_id=due.workspace_id AND project_id=due.project_id
        AND kind='verification' AND created_at>now()-interval '1 hour')>=20 THEN CONTINUE; END IF;
    INSERT INTO public.tasks(workspace_id,project_id,requester_id,request_key,period,kind,challenge_id)
      VALUES(due.workspace_id,due.project_id,due.requester_id,gen_random_uuid(),'all','verification',due.id);
    queued := queued+1;
  END LOOP;
  RETURN queued;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.queue_collector_dns_checks() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.queue_collector_dns_checks() TO pedicule_worker;
