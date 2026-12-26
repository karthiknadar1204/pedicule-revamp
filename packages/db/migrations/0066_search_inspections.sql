ALTER TABLE "property_links" ADD COLUMN "indexing" jsonb;
--> statement-breakpoint
CREATE FUNCTION pedicule.inspection_context(target uuid, token uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT jsonb_build_object(
    'site',s.url,'state',l.indexing->'state','limited',l.limited,
    'inventory',coalesce((
      SELECT jsonb_agg(jsonb_build_object('url',p->>'url','published',p->>'published','purpose',p->>'purpose'))
      FROM jsonb_array_elements(i.snapshot->'pages') AS p WHERE (p->>'exact')::boolean
    ),'[]'),
    'pages',coalesce((
      SELECT jsonb_agg(key) FROM (
        SELECT key FROM public.search_daily WHERE link_id=target AND published AND report='pages'
        GROUP BY key ORDER BY sum(impressions) DESC,key LIMIT 150
      ) p
    ),'[]'),
    'days',CASE WHEN jsonb_array_length(l.indexing->'state'->'pages')>=3 AND NOT l.limited THEN (
      SELECT jsonb_agg(jsonb_build_object('date',date,'pages',pages)) FROM (
        SELECT date,CASE WHEN count(*) FILTER(WHERE report='pages')<100
          THEN coalesce(jsonb_agg(key) FILTER(WHERE report='pages' AND impressions>0),'[]') END pages
        FROM public.search_daily WHERE link_id=target AND published AND report IN ('totals','pages')
        AND NOT provisional GROUP BY date HAVING bool_or(report='totals')
      ) d
    ) END)
  FROM public.property_links l JOIN public.sync_cursors c ON c.link_id=l.id
    JOIN public.site_profiles s ON s.workspace_id=l.workspace_id AND s.project_id=l.project_id
    LEFT JOIN public.site_inventories i ON i.project_id=s.project_id AND i.workspace_id=s.workspace_id
      AND i.url=s.url AND i.exclusions=s.exclusions AND i.snapshot->>'source' IS DISTINCT FROM 'repo'
  WHERE l.id=target AND c.lease=token AND c.next_at>now() AND l.service='search' AND l.unlinked_at IS NULL
    AND pedicule.google_link_error(target) IS NULL AND pedicule.current_proof(s.workspace_id,s.project_id,s.hostname)
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.record_inspections(target uuid, token uuid, batch jsonb) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  UPDATE public.property_links l SET indexing=jsonb_set(coalesce(l.indexing,'{}'),'{state}',batch)
  FROM public.sync_cursors c,public.site_profiles s
  WHERE l.id=target AND c.link_id=l.id AND c.lease=token AND c.next_at>now() AND l.service='search'
    AND s.workspace_id=l.workspace_id AND s.project_id=l.project_id AND l.unlinked_at IS NULL
    AND pedicule.google_link_error(target) IS NULL AND pedicule.current_proof(s.workspace_id,s.project_id,s.hostname)
    AND jsonb_array_length(batch->'pages')<=300
  RETURNING true
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.note_index_request(target uuid, page_url text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  UPDATE public.property_links l SET indexing=jsonb_set(coalesce(l.indexing,'{}'),'{requested}',
    coalesce(l.indexing->'requested','{}') || jsonb_build_object(page_url,now()))
  FROM public.site_profiles s JOIN public.site_inventories i USING(workspace_id,project_id)
  WHERE l.id=target AND l.service='search' AND l.unlinked_at IS NULL
    AND pedicule.manages_site(l.workspace_id,l.project_id) AND pedicule.google_link_error(target) IS NULL
    AND s.workspace_id=l.workspace_id AND s.project_id=l.project_id AND pedicule.current_proof(s.workspace_id,s.project_id,s.hostname)
    AND s.url=i.url AND s.exclusions=i.exclusions AND i.snapshot->>'source' IS DISTINCT FROM 'repo'
    AND EXISTS (SELECT FROM jsonb_array_elements(i.snapshot->'pages') p WHERE p->>'url'=page_url
      AND p->>'purpose'='article' AND (p->>'exact')::boolean AND (p->>'published')::timestamptz BETWEEN now()-interval '7 days' AND now())
    AND l.indexing->'requested'->page_url IS NULL
    AND NOT EXISTS (SELECT FROM jsonb_array_elements(l.indexing->'state'->'pages') p WHERE p->>'page'=page_url AND p->>'indexedAt' IS NOT NULL)
  RETURNING true
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.inspection_context(uuid,uuid), pedicule.record_inspections(uuid,uuid,jsonb), pedicule.note_index_request(uuid,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.inspection_context(uuid,uuid), pedicule.record_inspections(uuid,uuid,jsonb) TO pedicule_worker;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.note_index_request(uuid,text) TO pedicule_runtime;
