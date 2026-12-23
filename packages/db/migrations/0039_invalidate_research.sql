CREATE FUNCTION pedicule.invalidate_research() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  DELETE FROM public.brief_research r USING public.content_briefs b
    WHERE b.id=r.brief_id AND (b.workspace_id,b.project_id)=(NEW.workspace_id,NEW.project_id);
  DELETE FROM public.research_pages p USING public.tasks t
    WHERE t.id=p.grant_id AND (t.workspace_id,t.project_id)=(NEW.workspace_id,NEW.project_id)
      AND p.page->>'kind'='owned';
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.invalidate_research() FROM PUBLIC;
CREATE TRIGGER invalidate_research AFTER UPDATE OF exclusions ON site_profiles
  FOR EACH ROW WHEN (OLD.exclusions IS DISTINCT FROM NEW.exclusions)
  EXECUTE FUNCTION pedicule.invalidate_research();
