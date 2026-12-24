ALTER POLICY reserve_writing ON writing_runs
  WITH CHECK (status='planned' AND spent_micros=0 AND EXISTS (
    SELECT FROM writing_grants g JOIN content_briefs b ON b.grant_id=g.launch_id
    WHERE b.id=writing_runs.brief_id AND g.id=writing_runs.grant_id AND g.stopped_at IS NULL
      AND pedicule.owns(g.workspace_id) AND g.actor_id=pedicule.actor() AND g.mode<>'agent'
      AND reserved_micros>0
      AND pedicule.content_authorized(g.workspace_id,g.project_id)));
