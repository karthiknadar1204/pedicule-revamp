CREATE TABLE pedicule.operators (
  user_id text PRIMARY KEY REFERENCES public."user"(id) ON DELETE CASCADE
);
--> statement-breakpoint
REVOKE ALL ON pedicule.operators FROM PUBLIC, pedicule_runtime;
--> statement-breakpoint
CREATE FUNCTION pedicule.is_operator() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM pedicule.operators o JOIN public."user" u ON u.id=o.user_id
  WHERE o.user_id=pedicule.actor() AND u.email_verified)
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.operator_overview(days int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  since timestamptz := (timezone('UTC',now())::date - (days-1))::timestamp AT TIME ZONE 'UTC';
BEGIN
 IF NOT pedicule.is_operator() OR days IS NULL OR days NOT IN (7,30,90) THEN RETURN NULL; END IF;
 RETURN (
 WITH runs AS MATERIALIZED (
  SELECT id,workspace_id,project_id,created_at,status,outcome,cost_micros,finished_at,
   input#>>'{route,supplier}' AS supplier, input->>'purpose' AS purpose,
   input->>'funding' AS funding, input#>>'{route,model}' AS model
  FROM public.checks WHERE created_at>=since
 ), providers AS (
  SELECT supplier, count(*) AS total, count(*) FILTER(WHERE status='completed') AS completed,
    count(*) FILTER(WHERE status IN ('failed','unresolved')) AS failed,
    count(*) FILTER(WHERE status IN ('queued','submitting','waiting','analyzing')) AS pending,
    count(*) FILTER(WHERE status='canceled') AS canceled,
    coalesce(sum(cost_micros),0) AS "costMicros"
  FROM runs GROUP BY supplier
 ), history AS (
  SELECT (created_at AT TIME ZONE 'UTC')::date AS day, count(*) AS checks,
    count(*) FILTER(WHERE purpose='measurement' AND outcome='answered') AS answers,
    count(DISTINCT (workspace_id,project_id)) AS projects FROM runs GROUP BY 1
 ), joined AS (
  SELECT (created_at AT TIME ZONE 'UTC')::date AS day,count(*) AS signups
  FROM public."user" WHERE created_at>=since GROUP BY 1
 ), adoption AS (
  SELECT p.id,
    EXISTS(SELECT FROM public.site_profiles s WHERE s.workspace_id=p.workspace_id AND s.project_id=p.id AND s.reviewed) AS reviewed,
    EXISTS(SELECT FROM public.prompt_sets ps WHERE ps.workspace_id=p.workspace_id AND ps.project_id=p.id) AS published,
    EXISTS(SELECT FROM public.provider_connections pc WHERE pc.workspace_id=p.workspace_id AND pc.project_id=p.id AND pc.status='verified') AS keyed,
    EXISTS(SELECT FROM public.schedules sc WHERE sc.workspace_id=p.workspace_id AND sc.project_id=p.id AND sc.status='active') AS scheduled,
    coalesce(m.sessions,0) AS sessions
  FROM public.projects p LEFT JOIN (
   SELECT workspace_id,project_id,count(DISTINCT comparison_id) AS sessions FROM public.checks
   WHERE status='completed' AND outcome='answered' AND input->>'purpose'='measurement' GROUP BY workspace_id,project_id
  ) m ON m.workspace_id=p.workspace_id AND m.project_id=p.id
 ), recent AS (
   SELECT left(id::text,8) AS reference, left(project_id::text,8) AS project,
    created_at AS "createdAt", finished_at AS "finishedAt", purpose,status,outcome,model,supplier,funding,
    cost_micros AS "costMicros"
   FROM runs ORDER BY created_at DESC,id DESC LIMIT 50
 )
 SELECT jsonb_build_object(
    'accounts',(SELECT count(*) FROM public."user"),
    'workspaces',(SELECT count(*) FROM public.workspaces),
    'activeProjects',(SELECT count(DISTINCT (workspace_id,project_id)) FROM runs),
    'providers',coalesce((SELECT jsonb_agg(p ORDER BY total DESC,supplier) FROM providers p),'[]'::jsonb),
    'recent',coalesce((SELECT jsonb_agg(r ORDER BY "createdAt" DESC) FROM recent r),'[]'::jsonb),
    'daily',coalesce((SELECT jsonb_agg(jsonb_build_object('day',day,'accounts',coalesce(signups,0),
      'checks',coalesce(checks,0),'answers',coalesce(answers,0),'projects',coalesce(projects,0)) ORDER BY day DESC)
      FROM history FULL JOIN joined USING(day)),'[]'::jsonb),
    'projects',count(*),
    'reviewed',count(*) FILTER(WHERE reviewed),
    'published',count(*) FILTER(WHERE published),
    'measured',count(*) FILTER(WHERE sessions>0),
    'returning',count(*) FILTER(WHERE sessions>1),
    'scheduled',count(*) FILTER(WHERE scheduled),
    'keyed',count(*) FILTER(WHERE keyed))
 FROM adoption);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.is_operator(),pedicule.operator_overview(int) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.is_operator(),pedicule.operator_overview(int) TO pedicule_runtime;
