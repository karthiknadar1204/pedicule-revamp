CREATE FUNCTION pedicule.research_context(target uuid, token uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  WITH active AS MATERIALIZED (
    SELECT b.id,b.workspace_id,b.project_id,b.grant_id,b.data->>'country' AS market,
      b.data#>>'{context,domain}' AS domain,
      lower(split_part(s.language,'-',1)) AS lang,
      lower(btrim(coalesce(b.data#>>'{topic,keywords,0,keyword}',b.data#>>'{topic,title}'))) AS term
    FROM public.content_briefs b
    JOIN public.brief_research r ON r.brief_id=b.id
    JOIN public.site_profiles s USING (workspace_id,project_id)
    WHERE b.id=target AND r.lease=token AND r.due_at>now() AND pedicule.research_allowed(b)
  ), rankings AS (
    SELECT receipt
    FROM active a JOIN public.keyword_runs k USING (workspace_id,project_id)
    CROSS JOIN LATERAL jsonb_array_elements(k.steps) AS steps(step)
    CROSS JOIN LATERAL jsonb_array_elements(step->'receipts') WITH ORDINALITY AS receipts(receipt,idx)
    WHERE k.country=a.market AND k.domain=a.domain AND k.created_at>now()-interval '7 days'
      AND step->>'operation' IN ('rank','snapshot') AND coalesce(step->>'language','en')=a.lang
      AND lower(btrim(step->'keywords'->>(idx::int-1)))=a.term
      AND receipt->>'status'='complete' AND jsonb_array_length(receipt->'results')>0
    ORDER BY k.created_at DESC LIMIT 1
  ), cached AS (
    SELECT r.sheet FROM active a JOIN public.content_briefs b USING(workspace_id,project_id,grant_id)
    JOIN public.brief_research r ON r.brief_id=b.id
    WHERE b.data->>'country'=a.market AND r.sheet#>>'{details,language}'=a.lang
      AND r.sheet#>>'{details,keyword}'=a.term
      AND (r.sheet->>'createdAt')::timestamptz>now()-interval '45 days'
      AND (r.sheet->>'expiresAt')::timestamptz>now()
      AND jsonb_array_length(r.sheet->'facts')>0
    ORDER BY (r.sheet->>'createdAt')::timestamptz DESC LIMIT 1
  ), recent AS (
    SELECT d.data->'article' AS article,d.data#>>'{plan,format}' AS format,
      coalesce(b.data#>>'{topic,keywords,0,keyword}',b.data#>>'{topic,title}') AS keyword
    FROM active a JOIN public.content_briefs b USING(workspace_id,project_id)
    JOIN LATERAL (SELECT data,created_at FROM public.article_revisions WHERE brief_id=b.id ORDER BY revision DESC LIMIT 1) d ON true
    WHERE b.id<>a.id AND b.data#>>'{topic,action}'='create'
    ORDER BY d.created_at DESC LIMIT 20
  ), other AS (
    SELECT d.data->'article' AS article,a.term
    FROM active a JOIN public.content_briefs b ON b.project_id<>a.project_id
    JOIN public.site_profiles s ON (s.workspace_id,s.project_id)=(b.workspace_id,b.project_id)
    JOIN LATERAL (
      SELECT data,created_at FROM public.article_revisions
      WHERE brief_id=b.id AND created_at>now()-interval '183 days' ORDER BY revision DESC LIMIT 1
    ) d ON true
    WHERE b.data->>'country'=a.market AND lower(split_part(s.language,'-',1))=a.lang
      AND lower(btrim(coalesce(b.data#>>'{topic,keywords,0,keyword}',b.data#>>'{topic,title}')))=a.term
      AND b.data#>>'{topic,action}'='create'
    ORDER BY d.created_at DESC LIMIT 8
  )
  SELECT jsonb_build_object('keyword',a.term,'language',a.lang,
    'rankings',(SELECT receipt FROM rankings),'cached',(SELECT sheet FROM cached),
    'guides',coalesce((SELECT jsonb_agg(jsonb_build_object(
      'title',article->>'title','slug',article->>'slug','format',format,'keyword',keyword,
      'opening',left(article->>'introduction',300),
      'headings',array(SELECT section->>'heading' FROM jsonb_array_elements(article->'sections') AS sections(section))
    )) FROM recent),'[]'::jsonb),
    'comparisons',coalesce((SELECT jsonb_agg(jsonb_build_object(
      'title',array(SELECT DISTINCT encode(sha256(convert_to(token::text || word,'UTF8')),'hex')
        FROM regexp_split_to_table(lower(article->>'title'),'[^[:alnum:]'']+') words(word) WHERE word<>''),
      'headings',array(SELECT DISTINCT encode(sha256(convert_to(token::text || heading,'UTF8')),'hex')
        FROM jsonb_array_elements(article->'sections') AS sections(section)
        CROSS JOIN LATERAL (
          SELECT string_agg(word,' ' ORDER BY idx) AS heading
          FROM regexp_split_to_table(lower(section->>'heading'),'[^[:alnum:]'']+') WITH ORDINALITY AS words(word,idx)
          WHERE word<>'' AND word<>ALL(regexp_split_to_array(term,'[^[:alnum:]'']+'))
        ) normalized WHERE heading IS NOT NULL)
    )) FROM other),'[]'::jsonb))
  FROM active a
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.research_context(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.research_context(uuid,uuid) TO pedicule_worker;
