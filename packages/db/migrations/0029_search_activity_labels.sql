CREATE OR REPLACE FUNCTION pedicule.activity_feed(w uuid, selected uuid, kind text, term text, first_day date, last_day date, skip_count integer)
RETURNS TABLE(event_id text, project uuid, project_name text, category text, actor text, label text, occurred_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF pedicule.owns(w) IS NOT TRUE THEN RETURN; END IF;
  RETURN QUERY
  WITH events(eid, pid, group_name, person, detail, stamp) AS (
    SELECT a.id::text,a.project_id,'workspace',a.actor_name,
      concat(CASE a.action
        WHEN 'workspace.created' THEN 'Created workspace'
        WHEN 'project.created' THEN 'Created project'
        WHEN 'project.renamed' THEN 'Renamed project'
        WHEN 'schedule.enabled' THEN 'Enabled scheduled work for'
        WHEN 'schedule.disabled' THEN 'Disabled scheduled work for'
        WHEN 'invitation.created' THEN 'Invited'
        WHEN 'invitation.revoked' THEN 'Revoked invitation for'
        WHEN 'invitation.accepted' THEN 'Accepted invitation for'
        WHEN 'member.updated' THEN 'Changed access for'
        WHEN 'member.removed' THEN 'Removed'
        WHEN 'ownership.transferred' THEN 'Transferred ownership to'
        WHEN 'action.update' THEN 'Updated action'
        WHEN 'insight.review' THEN 'Reviewed insight'
        WHEN 'site.key_issued' THEN 'Enabled traffic collection for'
        WHEN 'site.key_rotated' THEN 'Rotated traffic key for'
        WHEN 'site.key_revoked' THEN 'Revoked traffic key for'
        WHEN 'site.logs_imported' THEN 'Imported server logs for'
        ELSE a.action END,' ',a.subject),a.created_at
    FROM public.audit_events a WHERE a.workspace_id=w
    UNION ALL
    SELECT r.id::text,r.project_id,'questions',r.actor_name,
      concat('Question · ',r.status,' · revision ',r.revision,' · ',v.data->>'text'),r.created_at
    FROM public.prompt_reviews r JOIN public.prompt_revisions v USING (workspace_id,project_id,prompt_id,revision)
    WHERE r.workspace_id=w
    UNION ALL
    SELECT s.id::text,s.project_id,'approvals',s.actor_name,concat('Saved approved question set · version ',s.version),s.created_at
    FROM public.prompt_sets s WHERE s.workspace_id=w
    UNION ALL
    SELECT c.id::text,c.project_id,'checks',coalesce(u.name,'System'),
      concat(c.input#>>'{route,assistant}',' · ',c.status,' · ',c.input->>'market',' · ',
        CASE WHEN c.input->>'purpose'='measurement' THEN c.input->>'question'
          WHEN c.input->>'purpose'='assessment' THEN 'Answer assessment'
          WHEN c.input ? 'variation' THEN 'Topic variations' ELSE 'Onboarding suggestions' END),
      coalesce(c.finished_at,c.created_at)
    FROM public.checks c LEFT JOIN public."user" u ON u.id=c.owner_id WHERE c.workspace_id=w
    UNION ALL
    SELECT a.id::text,a.project_id,'approvals',a.actor_name,concat('Approved ',a.quantity,' assessments · ',a.mode,' · ',a.funding),a.created_at
    FROM public.assessment_approvals a WHERE a.workspace_id=w
    UNION ALL
    SELECT a.id::text||'-stop',a.project_id,'approvals','System','Assessment approval ended',a.stopped_at
    FROM public.assessment_approvals a WHERE a.workspace_id=w AND a.stopped_at IS NOT NULL
    UNION ALL
    SELECT r.id::text,r.project_id,'competitors',r.actor_name,
      concat('Competitor · ',r.action,' · ',c.name),r.created_at
    FROM public.competitor_reviews r JOIN public.competitor_candidates c
      ON c.workspace_id=w AND c.project_id=r.project_id AND c.id=r.candidate_id WHERE r.workspace_id=w
    UNION ALL
    SELECT r.id::text,r.project_id,'claims',r.actor_name,
      concat('Claim · ',r.action,' · ',c.company,' · ',c.attribute),r.created_at
    FROM public.claim_reviews r JOIN public.claims c
      ON c.workspace_id=w AND c.project_id=r.project_id AND c.id=r.claim_id WHERE r.workspace_id=w
    UNION ALL
    SELECT a.id::text,a.project_id,'claims',a.actor_name,concat('Approved fact · ',a.company,' · ',a.attribute),a.created_at
    FROM public.approved_facts a WHERE a.workspace_id=w
    UNION ALL
    SELECT s.id::text,s.project_id,'schedules',coalesce(u.name,'System'),concat('Approved schedule · ',s.hostname,' · ',s.status),s.approved_at
    FROM public.schedules s LEFT JOIN public."user" u ON u.id=s.owner_id WHERE s.workspace_id=w
    UNION ALL
    SELECT o.id::text,o.project_id,'schedules','System',concat('Scheduled run · ',s.hostname,' · ',o.status),coalesce(o.started_at,o.due_at)
    FROM public.schedule_occurrences o JOIN public.schedules s
      ON s.workspace_id=w AND s.project_id=o.project_id AND s.id=o.schedule_id WHERE o.workspace_id=w
  )
  SELECT e.eid,e.pid,p.name::text,e.group_name,e.person,e.detail,e.stamp
  FROM events e LEFT JOIN public.projects p ON p.workspace_id=w AND p.id=e.pid
  WHERE (selected IS NULL OR selected=e.pid)
    AND (kind IS NULL OR kind=e.group_name)
    AND (first_day IS NULL OR e.stamp >= (first_day::timestamp AT TIME ZONE 'UTC'))
    AND (last_day IS NULL OR e.stamp < ((last_day+1)::timestamp AT TIME ZONE 'UTC'))
    AND (term IS NULL OR strpos(lower(concat_ws(' ',e.detail,e.person,p.name,e.group_name)),lower(term))>0)
  ORDER BY e.stamp DESC,e.eid DESC LIMIT 26 OFFSET greatest(skip_count,0);
END $$;
