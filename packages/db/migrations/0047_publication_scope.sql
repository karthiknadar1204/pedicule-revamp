CREATE OR REPLACE FUNCTION pedicule.next_page_build() RETURNS TABLE(w uuid,p uuid,actor text,revision uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $$
DECLARE
  candidate record;
  previous_workspace text := coalesce(current_setting('pedicule.workspace',true),'');
  previous_project text := coalesce(current_setting('pedicule.project',true),'');
  previous_actor text := coalesce(current_setting('pedicule.actor',true),'');
BEGIN
  FOR candidate IN
    SELECT c.workspace_id,c.project_id,s.actor AS owner_id,d.id
    FROM public.publication_settings s
    JOIN public.content_connections c ON c.launch_id=s.launch_id AND c.repository->>'sha'=s.sha
    JOIN public.workspaces ws ON ws.id=c.workspace_id AND ws.owner_id=s.actor
    JOIN public.content_briefs b ON b.grant_id=s.launch_id
      AND b.workspace_id=c.workspace_id AND b.project_id=c.project_id
    JOIN public.article_revisions d ON d.brief_id=b.id
    JOIN public.brief_research r ON r.brief_id=b.id
    LEFT JOIN public.page_builds j ON j.launch_id=s.launch_id AND j.revision_id=d.id AND j.sha=s.sha
    WHERE c.queue_revoked_at IS NULL AND b.data#>>'{policy,sha}'=s.sha
      AND b.data#>>'{policy,repositoryId}'=c.repository->>'repositoryId'
      AND d.data->>'researchAt'=r.sheet->>'createdAt'
      AND (
        (j.status IN ('queued','building','publishing') AND j.due<=now())
        OR (s.mode<>'off' AND (j.id IS NULL OR (j.status='preview' AND s.mode='pull_request')
          OR (j.status='failed' AND j.attempts=0 AND j.report->>'error'='STALE_DRAFT')))
      )
      AND (
        (j.kind='preview' AND j.status IN ('queued','building'))
        OR (d.review->>'status'='ready' AND d.due_at IS NULL
          AND jsonb_array_length(d.review#>'{evidence,claims}')>0
          AND (NOT c.require_approval OR d.approved_by IS NOT NULL))
      )
      AND NOT EXISTS(SELECT FROM public.page_builds active WHERE active.launch_id=s.launch_id
        AND active.lease IS NOT NULL AND active.due>now())
    ORDER BY j.due NULLS LAST,d.created_at,d.id
  LOOP
    PERFORM set_config('pedicule.workspace',candidate.workspace_id::text,true),
      set_config('pedicule.project',candidate.project_id::text,true),
      set_config('pedicule.actor',candidate.owner_id,true);
    IF EXISTS (SELECT FROM public.article_revisions d WHERE d.id=candidate.id AND pedicule.editorial_allowed(d)) THEN
      RETURN QUERY SELECT candidate.workspace_id,candidate.project_id,candidate.owner_id,candidate.id;
      EXIT;
    END IF;
  END LOOP;
  PERFORM set_config('pedicule.workspace',previous_workspace,true),
    set_config('pedicule.project',previous_project,true),
    set_config('pedicule.actor',previous_actor,true);
END $$;
--> statement-breakpoint
CREATE FUNCTION pedicule.invalidate_page_build() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  UPDATE public.page_builds j
    SET status='failed', attempts=0, lease=NULL, artifact=NULL, desktop=NULL, mobile=NULL,
      report=(j.report-ARRAY['stage','design','files','summary','path','checks'])||'{"error":"STALE_DRAFT"}'::jsonb
    FROM public.article_revisions d
    WHERE d.brief_id=NEW.brief_id AND d.revision<=NEW.revision AND d.id=j.revision_id AND j.status<>'opened';
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pedicule.invalidate_page_build() FROM PUBLIC;
CREATE TRIGGER retire_page_build AFTER INSERT ON article_revisions
  FOR EACH ROW WHEN (NEW.revision>1) EXECUTE FUNCTION pedicule.invalidate_page_build();
CREATE TRIGGER recheck_page_build AFTER UPDATE OF review,approved_by ON article_revisions
  FOR EACH ROW WHEN (NEW.review IS NULL
    OR (OLD.approved_by IS NOT NULL AND NEW.approved_by IS NULL))
  EXECUTE FUNCTION pedicule.invalidate_page_build();
