CREATE OR REPLACE FUNCTION pedicule.update_keyword_cycle(target uuid,stage jsonb,wake timestamptz,refresh jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  UPDATE public.content_intelligence i SET research=stage,research_due_at=wake,
     context=CASE WHEN refresh IS NULL THEN i.context ELSE i.context || refresh END,
     due_at=CASE WHEN refresh IS NOT NULL THEN now() END,
     attempts=CASE WHEN refresh IS NOT NULL THEN 0 ELSE attempts END,
     profile=CASE WHEN refresh IS NOT NULL AND stage->>'phase'='discovery' THEN NULL ELSE i.profile END,
     stopped_at=CASE WHEN stage->>'phase'='complete' THEN now() END
  WHERE i.id=target AND i.stopped_at IS NULL AND i.research IS NOT NULL AND i.due_at IS NULL
    AND pedicule.owns(i.workspace_id) AND i.actor_id=pedicule.actor() AND pedicule.in_project(i.workspace_id,i.project_id)
    AND (stage->>'phase'='blocked' OR pedicule.analysis_active(i))
    AND (refresh IS NULL OR refresh - ARRAY['cycle','topics','pages','difficultyCeiling','minVolume','exhaustedSeeds','measuredSeeds','company','description','indexedCount','purchaseStage','focus','clusters','proposeSeeds','screen','rating']::text[]='{}'::jsonb)
    AND i.research->>'connectionId'=stage->>'connectionId' AND i.research->>'version'=stage->>'version'
    AND i.research->>'mode'=stage->>'mode'
    AND (stage->>'phase'<>'evidence' OR (
      i.research->>'mode'='once' AND i.research->>'preparePlan'='true'
      AND EXISTS (SELECT FROM public.content_briefs b WHERE b.id=(stage->>'evidenceBrief')::uuid
        AND (b.workspace_id,b.project_id,b.grant_id)=(i.workspace_id,i.project_id,i.grant_id))));
  RETURN FOUND;
END $$;
