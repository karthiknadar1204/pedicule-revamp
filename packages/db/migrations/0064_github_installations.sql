CREATE FUNCTION pedicule.github_projects(installation bigint)
RETURNS TABLE ("workspaceId" uuid, "projectId" uuid, "ownerId" text, "review" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT s.workspace_id, s.project_id, w.owner_id, s.setup->>'githubJob'
  FROM public.site_profiles s JOIN public.workspaces w ON s.workspace_id=w.id
  WHERE s.setup->'repository'->>'ownerId' = w.owner_id
    AND CASE WHEN installation IS NULL THEN s.setup->>'githubJob' IS NOT NULL
      ELSE s.setup->'repository'->>'installationId' = installation::text END
$$;
REVOKE ALL ON FUNCTION pedicule.github_projects(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.github_projects(bigint) TO pedicule_runtime;
