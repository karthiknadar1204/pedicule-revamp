CREATE OR REPLACE FUNCTION pedicule.finish_editorial(target uuid,token uuid,research_at text,verdict jsonb,repair jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE b public.content_briefs; draft public.article_revisions;
BEGIN
  SELECT q.* INTO b FROM public.content_briefs q JOIN public.article_revisions d ON d.brief_id=q.id WHERE d.id=target;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(b.workspace_id::text,0));
  SELECT d.* INTO draft FROM public.article_revisions d JOIN public.brief_research r ON r.brief_id=d.brief_id
    WHERE d.id=target AND d.lease=token AND d.due_at>now() AND r.sheet->>'createdAt'=research_at
      AND pedicule.editorial_allowed(d) FOR UPDATE OF d;
  IF NOT FOUND OR jsonb_array_length(verdict->'passes') NOT BETWEEN 1 AND 3
    OR (verdict->>'status'='ready') IS DISTINCT FROM (verdict->'passes'->-1='[]'::jsonb) THEN RETURN false; END IF;
  IF verdict->>'status'='ready' AND (
    coalesce(jsonb_array_length(verdict#>'{evidence,claims}'),0)=0 OR
    verdict#>'{evidence,findings}' IS DISTINCT FROM '[]'::jsonb OR
    (repair IS NULL AND draft.data->>'researchAt' IS DISTINCT FROM research_at)
  ) THEN RETURN false; END IF;
  IF repair IS NOT NULL THEN
    IF repair->>'method'<>'repair' OR repair->>'researchAt'<>research_at THEN RETURN false; END IF;
    INSERT INTO public.article_revisions(id,brief_id,revision,data,review,due_at)
      VALUES ((repair->>'id')::uuid,b.id,draft.revision+1,repair,verdict,NULL);
    verdict:=(verdict-'evidence')||jsonb_build_object('status','blocked','passes',jsonb_build_array(verdict->'passes'->0));
  END IF;
  UPDATE public.article_revisions SET due_at=NULL,lease=NULL,review=verdict WHERE id=target;
  RETURN true;
END $$;
