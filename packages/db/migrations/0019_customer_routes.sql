INSERT INTO price_versions(id,target_id,rates) VALUES
 ('router-v1','router','{"currency":"USD","input":750000,"output":4500000,"observation":0,"search":0,"judgment":0,"rendering":0}');
--> statement-breakpoint
UPDATE provider_capabilities
SET version=version+1, permission_at=now(),
    settings=jsonb_set(settings,'{capabilities,text}','true') || '{"customerOnly":true}'::jsonb,
    reason='Connect and verify a matching project API key.',
    rate=CASE WHEN id='router' THEN 'router-v1' ELSE rate END
WHERE id IN ('claude','gemini-api','perplexity','router') AND permission_at IS NULL AND verified_at IS NULL;
--> statement-breakpoint
DO $migration$
DECLARE
  schedule_sql text:=pg_get_functiondef('pedicule.schedule_problem(public.schedules,jsonb,timestamptz)'::regprocedure);
  claim_sql text:=pg_get_functiondef('pedicule.claim_check(uuid)'::regprocedure);
BEGIN
  IF strpos(schedule_sql,'AND c.verified_at IS NOT NULL')=0 OR strpos(claim_sql,'AND p.verified_at IS NOT NULL')=0 THEN
    RAISE EXCEPTION 'Expected provider verification guards are missing';
  END IF;
  EXECUTE replace(schedule_sql, 'AND c.verified_at IS NOT NULL',
    $guard$AND CASE WHEN c.settings->'customerOnly'='true'::jsonb THEN q#>>'{plan,funding}'='customer'
                    ELSE c.verified_at IS NOT NULL END$guard$);
  EXECUTE replace(claim_sql, 'AND p.verified_at IS NOT NULL',
    $guard$AND CASE WHEN p.settings->'customerOnly'='true'::jsonb THEN h.funding='customer' AND secret IS NOT NULL
                    ELSE p.verified_at IS NOT NULL END$guard$);
END $migration$;
