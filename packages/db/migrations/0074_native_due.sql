CREATE FUNCTION pedicule.native_due(target uuid)
RETURNS TABLE ("workspaceId" uuid,"projectId" uuid,"actorId" text,"articleId" uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT a.workspace_id,a.project_id,w.owner_id,a.id
 FROM public.article_runs a JOIN public.workspaces w ON a.workspace_id=w.id
 WHERE a.status='completed' AND (target IS NULL OR target=a.project_id)
 AND a.context#>>'{native,view,status}' IN ('queued','running')
 AND (a.context#>>'{native,due}')::timestamptz <= now()
 ORDER BY a.context#>>'{native,due}',a.id LIMIT 100
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.native_due(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.native_due(uuid) TO pedicule_runtime;
