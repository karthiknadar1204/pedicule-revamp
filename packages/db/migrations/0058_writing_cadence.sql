CREATE FUNCTION pedicule.content_access(w uuid,p uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT (session_user='pedicule_worker' OR pedicule.assigned(w,p)) AND EXISTS (
    SELECT FROM public.content_connections c
    JOIN public.tasks t ON (t.workspace_id,t.project_id,t.id)=(w,p,c.launch_id)
    JOIN public.workspaces ws ON ws.id=w
    WHERE c.workspace_id=w AND c.project_id=p AND c.queue_revoked_at IS NULL
      AND t.kind='content_launch' AND t.status='completed'
      AND (ws.owner_id=t.requester_id OR EXISTS (
        SELECT FROM public.project_access a JOIN public.workspace_members m USING(workspace_id,user_id)
        WHERE (a.workspace_id,a.project_id,a.user_id)=(w,p,t.requester_id) AND m.role='admin'
      ))
  ) AND pedicule.launch_ready(w,p)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.content_access(uuid,uuid) FROM PUBLIC;
CREATE OR REPLACE FUNCTION pedicule.content_authorized(w uuid,p uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT pedicule.content_access(w,p) AND NOT EXISTS (
    SELECT FROM public.content_connections c WHERE c.workspace_id=w AND c.project_id=p AND c.search_health ? 'pausedAt'
  )
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.brief_access(b public.content_briefs) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM public.actions a JOIN public.content_connections c USING(workspace_id,project_id)
    WHERE (a.workspace_id,a.project_id,a.id)=(b.workspace_id,b.project_id,b.action_id)
      AND a.status='accepted' AND c.launch_id=b.grant_id AND c.queue_revoked_at IS NULL
  ) AND NOT EXISTS (
    SELECT FROM public.content_intelligence i WHERE i.grant_id=b.grant_id AND i.stopped_at IS NULL
      AND i.research->>'mode'='once'
      AND (i.research->>'phase' IS DISTINCT FROM 'evidence'
        OR i.research->>'evidenceBrief' IS DISTINCT FROM b.id::text
        OR i.research->>'evidenceFinished'='true'
        OR i.error IS NOT NULL OR NOT pedicule.analysis_active(i))
  ) AND pedicule.content_access(b.workspace_id,b.project_id)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.brief_access(public.content_briefs) FROM PUBLIC;
CREATE OR REPLACE FUNCTION pedicule.research_allowed(b public.content_briefs) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT pedicule.brief_access(b) AND NOT pedicule.research_paused(b.grant_id)
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.writing_allowed(r public.writing_runs)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM public.writing_grants g JOIN public.content_briefs b ON b.grant_id=g.launch_id
    JOIN public.brief_research s ON s.brief_id=b.id
    JOIN public.workspaces w ON w.id=g.workspace_id AND w.owner_id=g.actor_id
    WHERE b.id=r.brief_id AND g.id=r.grant_id AND g.stopped_at IS NULL
      AND s.sheet->>'status'='ready' AND s.sheet->>'createdAt'=r.research_at
      AND pedicule.brief_access(b)
      AND (r.status IN ('sending','batch') OR (
         (s.sheet->>'expiresAt')::timestamptz>now() AND NOT pedicule.research_paused(b.grant_id)
      ))
      AND NOT EXISTS (SELECT FROM public.article_revisions a WHERE a.brief_id=b.id)
  )
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.writing_fallback(target uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT pedicule.project_credential(g.workspace_id,g.project_id,g.actor_id,
   (pin->>'connectionId')::uuid,(pin->>'version')::integer)
 FROM public.writing_runs r JOIN public.writing_grants g ON g.id=r.grant_id
 CROSS JOIN LATERAL (SELECT g.model_routes->'writing'->1 AS pin) route
 WHERE r.id=target AND g.method='managed' AND r.status='sending'
 AND EXISTS (SELECT FROM public.brief_research e WHERE e.brief_id=r.brief_id AND (e.sheet->>'expiresAt')::timestamptz>now())
 AND NOT pedicule.research_paused(g.launch_id) AND r.next_at>now() AND pedicule.writing_allowed(r)
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.due_writing() RETURNS SETOF uuid
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT r.id FROM public.writing_runs r JOIN public.writing_grants g ON g.id=r.grant_id
  WHERE r.status IN ('planned','sending','batch')
    AND r.next_at<=now() AND (r.status<>'planned' OR g.stopped_at IS NOT NULL OR NOT pedicule.research_paused(g.launch_id))
  ORDER BY r.next_at,r.id LIMIT 12
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.writing_schedules()
RETURNS TABLE(id uuid,workspace_id uuid,project_id uuid,actor_id text)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT g.id,g.workspace_id,g.project_id,g.actor_id FROM public.writing_grants g
  JOIN public.workspaces w ON w.id=g.workspace_id AND w.owner_id=g.actor_id
  JOIN public.content_connections c ON c.launch_id=g.launch_id
  WHERE NOT c.search_health ? 'pausedAt' AND g.mode='monthly' AND g.stopped_at IS NULL AND g.next_at<=now()
  ORDER BY g.next_at,g.id LIMIT 12
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.claim_writing(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r public.writing_runs; g public.writing_grants; payload jsonb; credential jsonb;
BEGIN
  SELECT * INTO g FROM public.writing_grants WHERE id=(SELECT grant_id FROM public.writing_runs WHERE id=target);
  IF NOT FOUND OR NOT pg_try_advisory_xact_lock(hashtextextended(g.workspace_id::text,0)) THEN RETURN NULL; END IF;
  SELECT * INTO r FROM public.writing_runs WHERE id=target AND status IN ('planned','sending','batch') AND next_at<=now() FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF r.status='planned' AND g.stopped_at IS NULL THEN
    PERFORM FROM public.content_connections c WHERE c.launch_id=g.launch_id FOR SHARE;
    IF pedicule.research_paused(g.launch_id) THEN RETURN NULL; END IF;
  END IF;
  IF r.status='sending' OR (r.status='batch' AND r.created_at<now()-interval '36 hours') THEN
    UPDATE public.writing_runs SET status='uncertain',error='Receipt unavailable. No automatic retry.' WHERE id=target;
    RETURN NULL;
  END IF;
  IF pedicule.writing_allowed(r) THEN
    SELECT jsonb_build_object('brief',b.data||jsonb_build_object('research',s.sheet),'plan',r.plan,'baseRevision',0,
      'company',p.company,'description',p.description,'language',p.language) INTO payload
      FROM public.content_briefs b JOIN public.brief_research s ON s.brief_id=b.id
      JOIN public.site_profiles p USING (workspace_id,project_id) WHERE b.id=r.brief_id;
  END IF;

  credential:=pedicule.project_credential(g.workspace_id,g.project_id,g.actor_id,g.connection_id,g.connection_version);
  IF credential IS NULL THEN
    IF r.status='planned' THEN
      UPDATE public.writing_runs SET status='stopped',reserved_micros=0,error='Reconnect the project model key.' WHERE id=target;
    ELSE
      UPDATE public.writing_runs SET status='uncertain',error='The original OpenAI connection is unavailable. Check the batch receipt.' WHERE id=target;
    END IF;
    RETURN NULL;
  END IF;
  IF r.status='planned' THEN
    IF payload IS NULL THEN
      UPDATE public.writing_runs SET status='stopped',reserved_micros=0,error='Authorization or research changed before writing.' WHERE id=target;
      RETURN NULL;
    END IF;
    UPDATE public.writing_runs SET status='sending',created_at=now(),period=to_char(now() AT TIME ZONE 'UTC','YYYY-MM'),
      next_at=now()+interval '4 minutes' WHERE id=target;
  ELSE
    UPDATE public.writing_runs SET next_at=now()+interval '30 seconds' WHERE id=target;
  END IF;
  RETURN jsonb_build_object('credential',credential,'routes',g.model_routes->'writing','task',payload,'method',g.method,'batchId',r.batch_id);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.resume_research(w uuid,p uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE state jsonb;
BEGIN
  IF (pedicule.owns(w) AND pedicule.in_project(w,p)) IS NOT TRUE THEN RETURN NULL; END IF;
  SELECT search_health INTO state FROM public.content_connections
   WHERE workspace_id=w AND project_id=p FOR UPDATE;
  IF NOT FOUND OR NOT state ? 'pausedAt' THEN RETURN state; END IF;
  state:=(state - ARRAY['pausedAt','reason','rule'])||jsonb_build_object('resumedAt',now());
  UPDATE public.content_connections SET search_health=state,queue_due_at=now()
    WHERE workspace_id=w AND project_id=p;
  UPDATE public.content_intelligence SET research_due_at=now()
    WHERE workspace_id=w AND project_id=p AND stopped_at IS NULL AND error IS NULL
      AND research_due_at IS NOT NULL AND due_at IS NULL AND lease IS NULL
      AND research->>'phase' IN ('discovery','evaluating','waiting','measuring');
  UPDATE public.writing_grants SET next_at=now()
    WHERE workspace_id=w AND project_id=p AND stopped_at IS NULL AND mode='monthly';
  RETURN state;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.article_inspections(target uuid,token uuid) RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT a.page FROM public.property_links l JOIN public.sync_cursors c ON c.link_id=l.id
   CROSS JOIN LATERAL pedicule.indexed_articles(l.workspace_id,l.project_id) a
 WHERE l.id=target AND c.lease=token AND c.report='pairs' AND c.next_offset=0 AND c.next_at>now()
   AND l.unlinked_at IS NULL AND l.service='search' AND octet_length(a.page)<=2048
   AND (a.checked IS NULL OR a.checked<=now()-interval '7 days')
   AND pedicule.content_access(l.workspace_id,l.project_id)
 ORDER BY a.checked NULLS FIRST,a.published DESC LIMIT 8
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.indexed_articles(w uuid,p uuid)
RETURNS TABLE(page text, published timestamptz, indexed timestamptz, inspected boolean, checked timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 WITH latest AS (
   SELECT DISTINCT ON (d.url) d.url,d.published_at,d.proof
   FROM public.deployments d JOIN public.content_briefs b USING(workspace_id,project_id,action_id)
   WHERE (d.workspace_id,d.project_id)=(w,p) AND b.data#>>'{topic,action}'='create'
     AND (session_user='pedicule_worker' OR pedicule.assigned(w,p))
   ORDER BY d.url,d.published_at DESC,d.id DESC
 )
 SELECT d.url,d.published_at,
   CASE WHEN i.indexed_at>=d.published_at THEN i.indexed_at END,
   coalesce(i.error IS NULL AND i.verdict IN ('PASS','FAIL','NEUTRAL')
     AND i.checked_at>=greatest(d.published_at,now()-interval '14 days') AND i.checked_at<=now(),false),
   i.checked_at
 FROM latest d JOIN public.property_links l ON (l.workspace_id,l.project_id)=(w,p)
   AND l.service='search' AND l.unlinked_at IS NULL AND pedicule.google_link_error(l.id) IS NULL
 LEFT JOIN public.search_inspections i ON i.link_id=l.id AND i.page=d.url
 WHERE d.proof->>'rollback'='false'
$$;
