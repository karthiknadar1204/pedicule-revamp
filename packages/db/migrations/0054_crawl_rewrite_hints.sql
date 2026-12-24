CREATE OR REPLACE FUNCTION pedicule.site_input(target uuid,claim integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE t public.tasks; input jsonb;
BEGIN
  SELECT * INTO t FROM public.tasks WHERE id=target AND status='running' AND attempts=claim AND lease_until>now();
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF t.kind='content_launch' THEN
    IF NOT pedicule.summary_allowed(t) OR NOT pedicule.launch_ready(t.workspace_id,t.project_id) THEN RETURN NULL; END IF;
    RETURN (SELECT jsonb_build_object('kind','content_launch','repository',r.repository)
      FROM public.content_connections r WHERE r.workspace_id=t.workspace_id AND r.project_id=t.project_id AND r.launch_id=target);
  END IF;
  input:=pedicule.crawl_input(target,claim);
  IF t.kind='site_crawl' AND input#>>'{state,initialized}'='false'
      AND pedicule.content_authorized(t.workspace_id,t.project_id) THEN
    SELECT input || jsonb_build_object('repository',r.repository) INTO input
      FROM public.content_connections r WHERE r.workspace_id=t.workspace_id AND r.project_id=t.project_id;
  END IF;
  RETURN input;
END $$;
