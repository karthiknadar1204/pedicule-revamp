CREATE FUNCTION pedicule.usable_crawl(w uuid,p uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT CASE WHEN t.status='completed' THEN c.task_id END
  FROM public.site_profiles s
  JOIN public.site_crawls c USING(workspace_id,project_id)
  JOIN public.tasks t ON (t.workspace_id,t.project_id,t.id)=(w,p,c.task_id)
  WHERE c.workspace_id=w AND c.project_id=p
    AND (session_user='pedicule_worker' OR pedicule.assigned(w,p))
    AND c.checkpoint->>'url'=s.url AND c.checkpoint->'exclusions'=s.exclusions
    AND t.kind='site_crawl' AND t.status IN ('completed','cancelled','review')
    AND NOT (
      t.status='review' AND COALESCE(t.last_error,'')='empty_crawl'
      AND COALESCE(jsonb_array_length(c.checkpoint->'skipped'),0)>0
      AND NOT EXISTS (
        SELECT FROM jsonb_array_elements(c.checkpoint->'skipped') skipped
        WHERE COALESCE(skipped->>'reason','') !~ '^(network_error|timeout|http_(408|5[0-9]{2}))$'
      )
    )
  ORDER BY c.created_at DESC,c.task_id LIMIT 1
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.usable_crawl(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.usable_crawl(uuid,uuid) TO pedicule_runtime,pedicule_worker;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.launch_ready(w uuid,p uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM public.site_profiles s
    JOIN public.content_connections r USING(workspace_id,project_id)
    JOIN public.property_links l USING(workspace_id,project_id)
    JOIN public.sync_cursors g ON g.link_id=l.id
    WHERE s.workspace_id=w AND s.project_id=p
      AND (session_user='pedicule_worker' OR pedicule.assigned(w,p))
      AND pedicule.current_proof(w,p,s.hostname)
      AND pedicule.usable_crawl(w,p) IS NOT NULL
      AND r.repository#>>'{report,status}' IN ('ready','blog_required')
      AND l.service='search' AND l.unlinked_at IS NULL AND g.status<>'failed'
      AND pedicule.google_link_error(l.id) IS NULL
      AND CASE WHEN starts_with(l.property->>'id','sc-domain:') THEN
          right('.'||s.hostname,length(l.property->>'id')-9)='.'||lower(substr(l.property->>'id',11))
        ELSE starts_with(s.url,rtrim(l.property->>'id','/')||'/') OR s.url=l.property->>'id' END
  )
$$;
