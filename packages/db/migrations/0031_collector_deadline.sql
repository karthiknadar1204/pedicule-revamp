DO $migration$
DECLARE
  claim_sql text:=pg_get_functiondef('pedicule.claim_check(uuid)'::regprocedure);
  old_deadline text:=$expr$WHEN c.input#>>'{route,channel}'='app' THEN interval '150 seconds'$expr$;
BEGIN
  IF strpos(claim_sql,old_deadline)=0 THEN
    RAISE EXCEPTION 'Expected app collection lease is missing';
  END IF;
  EXECUTE replace(claim_sql,old_deadline,
    $expr$WHEN c.input#>>'{route,id}'='google-overview' THEN interval '300 seconds'
         WHEN c.input#>>'{route,channel}'='app' THEN interval '150 seconds'$expr$);
END $migration$;
