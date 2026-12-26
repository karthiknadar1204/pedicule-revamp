ALTER TABLE "site_profiles" ADD COLUMN "setup" jsonb;
--> statement-breakpoint
CREATE UNIQUE INDEX setup_owner_repository ON site_profiles ((setup->'repository'->>'ownerId'),(setup->'repository'->>'repositoryId')) WHERE setup->'repository' IS NOT NULL;
--> statement-breakpoint
CREATE FUNCTION pedicule.setup_pending()
RETURNS TABLE ("workspaceId" uuid, "projectId" uuid, "ownerId" text, "inspection" text, "activation" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT s.workspace_id,s.project_id,w.owner_id,s.setup->>'inspection',
   CASE WHEN s.setup->'launch'->>'status'='queued' THEN s.setup->'launch'->>'id' END
 FROM public.site_profiles s JOIN public.workspaces w ON s.workspace_id=w.id
 WHERE s.setup->>'inspection' IS NOT NULL OR s.setup->'launch'->>'status'='queued'
$$;
REVOKE ALL ON FUNCTION pedicule.setup_pending() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.setup_pending() TO pedicule_runtime;
