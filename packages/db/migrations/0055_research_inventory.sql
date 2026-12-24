ALTER TABLE "search_inspections" ADD COLUMN "indexed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "content_connections" ADD COLUMN "articles_per_week" smallint DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "content_connections" ADD COLUMN "idea_backlog" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "content_connections" ADD COLUMN "search_health" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "content_briefs" ADD COLUMN "manually_ordered" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "content_connections" ADD CONSTRAINT "article_frequency" CHECK ("content_connections"."articles_per_week" between 1 and 7);
--> statement-breakpoint
GRANT UPDATE(articles_per_week,idea_backlog) ON content_connections TO pedicule_runtime;
GRANT UPDATE(manually_ordered) ON content_briefs TO pedicule_runtime;
CREATE FUNCTION pedicule.reset_reserve() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF OLD.launch_id IS DISTINCT FROM NEW.launch_id THEN NEW.idea_backlog='[]'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pedicule.reset_reserve() FROM PUBLIC;
CREATE TRIGGER clear_reserve BEFORE UPDATE ON content_connections FOR EACH ROW EXECUTE FUNCTION pedicule.reset_reserve();
CREATE FUNCTION pedicule.research_paused(target uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS (SELECT FROM public.content_connections c WHERE c.launch_id=target AND c.search_health->>'pausedAt' IS NOT NULL
   AND (session_user='pedicule_worker' OR pedicule.assigned(c.workspace_id,c.project_id)))
$$;
REVOKE ALL ON FUNCTION pedicule.research_paused(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.research_paused(uuid) TO pedicule_runtime,pedicule_worker;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.content_authorized(w uuid,p uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT (session_user='pedicule_worker' OR pedicule.assigned(w,p)) AND EXISTS (
    SELECT FROM public.content_connections c
    JOIN public.tasks t ON (t.workspace_id,t.project_id,t.id)=(w,p,c.launch_id)
    JOIN public.workspaces ws ON ws.id=w
    WHERE c.workspace_id=w AND c.project_id=p AND c.queue_revoked_at IS NULL AND c.search_health->>'pausedAt' IS NULL
      AND t.kind='content_launch' AND t.status='completed'
      AND (ws.owner_id=t.requester_id OR EXISTS (
        SELECT FROM public.project_access a JOIN public.workspace_members m USING(workspace_id,user_id)
        WHERE (a.workspace_id,a.project_id,a.user_id)=(w,p,t.requester_id) AND m.role='admin'
      ))
  ) AND pedicule.launch_ready(w,p)
$$;
--> statement-breakpoint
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
    AND (refresh IS NULL OR refresh - ARRAY['cycle','topics','pages','difficultyCeiling','minVolume','exhaustedSeeds','measuredSeeds','company','description','indexedCount','purchaseStage','focus','clusters','proposeSeeds']::text[]='{}'::jsonb)
    AND i.research->>'connectionId'=stage->>'connectionId' AND i.research->>'version'=stage->>'version'
    AND i.research->>'mode'=stage->>'mode'
    AND (stage->>'phase'<>'evidence' OR (
      i.research->>'mode'='once' AND i.research->>'preparePlan'='true'
      AND EXISTS (SELECT FROM public.content_briefs b WHERE b.id=(stage->>'evidenceBrief')::uuid
        AND (b.workspace_id,b.project_id,b.grant_id)=(i.workspace_id,i.project_id,i.grant_id))));
  RETURN FOUND;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.research_allowed(b public.content_briefs) RETURNS boolean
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
  ) AND pedicule.content_authorized(b.workspace_id,b.project_id)
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.request_evidence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 UPDATE public.brief_research r SET due_at=now(),lease=NULL
 FROM public.content_briefs b WHERE b.grant_id=NEW.grant_id AND b.id=(NEW.research->>'evidenceBrief')::uuid
    AND r.brief_id=b.id AND (r.lease IS NULL OR r.due_at<=now());
 RETURN NEW;
END $$;
CREATE TRIGGER request_evidence AFTER UPDATE OF research ON content_intelligence FOR EACH ROW
 WHEN (NEW.research->>'phase'='evidence' AND OLD.research->>'evidenceBrief' IS DISTINCT FROM NEW.research->>'evidenceBrief')
 EXECUTE FUNCTION pedicule.request_evidence();
CREATE FUNCTION pedicule.report_evidence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 UPDATE public.content_intelligence i SET research_due_at=now(),research=i.research||'{"evidenceFinished":true}'::jsonb
 FROM public.content_briefs b WHERE b.id=NEW.brief_id AND b.grant_id=i.grant_id AND i.stopped_at IS NULL
    AND i.research->>'phase'='evidence' AND i.research->>'evidenceBrief'=b.id::text;
 RETURN NEW;
END $$;
CREATE TRIGGER report_evidence AFTER UPDATE OF sheet ON brief_research FOR EACH ROW
 WHEN (NEW.sheet IS NOT NULL AND NEW.lease IS NULL) EXECUTE FUNCTION pedicule.report_evidence();
REVOKE ALL ON FUNCTION pedicule.request_evidence(),pedicule.report_evidence() FROM PUBLIC;

--> statement-breakpoint
CREATE FUNCTION pedicule.record_indexing() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  NEW.indexed_at := CASE
    WHEN NEW.error IS NULL AND NEW.verdict='PASS'
    THEN coalesce(OLD.indexed_at, NEW.checked_at)
    WHEN NEW.error IS NOT NULL THEN OLD.indexed_at END;
  RETURN NEW;
END $$;
CREATE TRIGGER record_indexing BEFORE INSERT OR UPDATE OF verdict,checked_at,error ON search_inspections
  FOR EACH ROW EXECUTE FUNCTION pedicule.record_indexing();
UPDATE search_inspections SET indexed_at=checked_at WHERE verdict='PASS' AND error IS NULL;
CREATE TRIGGER queue_research_alert AFTER UPDATE OF search_health ON content_connections
 FOR EACH ROW WHEN (NEW.search_health IS DISTINCT FROM OLD.search_health) EXECUTE FUNCTION pedicule.schedule_report();
--> statement-breakpoint
CREATE FUNCTION pedicule.indexed_articles(w uuid,p uuid)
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
   CASE WHEN i.verdict='PASS' AND i.error IS NULL AND i.indexed_at>=d.published_at
     THEN i.indexed_at ELSE seen.first_at END,
   coalesce(i.error IS NULL AND i.verdict IN ('PASS','FAIL','NEUTRAL')
     AND i.checked_at>=greatest(d.published_at,now()-interval '14 days') AND i.checked_at<=now(),false),
   i.checked_at
 FROM latest d JOIN public.property_links l ON (l.workspace_id,l.project_id)=(w,p)
   AND l.service='search' AND l.unlinked_at IS NULL AND pedicule.google_link_error(l.id) IS NULL
 LEFT JOIN public.search_inspections i ON i.link_id=l.id AND i.page=d.url
 LEFT JOIN LATERAL (
   SELECT min(s.date)::timestamptz AS first_at FROM public.search_daily s
    WHERE s.link_id=l.id AND s.published AND s.report='pages' AND s.date>=d.published_at::date
      AND s.impressions>0 AND s.key=d.url
 ) seen ON true
 WHERE d.proof->>'rollback'='false'
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.article_inspections(target uuid,token uuid) RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT a.page FROM public.property_links l JOIN public.sync_cursors c ON c.link_id=l.id
   CROSS JOIN LATERAL pedicule.indexed_articles(l.workspace_id,l.project_id) a
 WHERE l.id=target AND c.lease=token AND c.report='pairs' AND c.next_offset=0 AND c.next_at>now()
   AND l.unlinked_at IS NULL AND l.service='search' AND octet_length(a.page)<=2048
   AND (a.checked IS NULL OR a.checked<=now()-interval '7 days')
   AND pedicule.content_authorized(l.workspace_id,l.project_id)
 ORDER BY a.checked NULLS FIRST,a.published DESC LIMIT 8
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.research_health(w uuid,p uuid,target uuid,token uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  source_link uuid;
  state jsonb;
  days jsonb;
  articles jsonb;
BEGIN
  SELECT r.id,r.workspace_id,r.project_id,c.search_health INTO source_link,w,p,state FROM public.property_links r
   JOIN public.content_connections c USING(workspace_id,project_id)
   JOIN public.sync_cursors s ON s.link_id=r.id
   WHERE r.unlinked_at IS NULL AND r.service='search' AND NOT r.limited
     AND NOT c.search_health ? 'pausedAt' AND pedicule.content_authorized(r.workspace_id,r.project_id)
     AND CASE WHEN session_user='pedicule_worker' THEN r.id=target AND
       CASE WHEN token IS NULL THEN r.synced_at=now() AND s.status='ready'
         ELSE s.report='pairs' AND s.lease=token AND s.next_at>now() END
       ELSE (r.workspace_id,r.project_id)=(w,p) AND pedicule.manages_site(w,p) AND s.status<>'failed' END;
  IF NOT FOUND THEN RETURN NULL; END IF;
  WITH totals AS (
    SELECT s.date,s.impressions FROM public.search_daily s
    WHERE s.link_id=source_link AND s.published AND s.report='totals'
      AND s.date >= (now() AT TIME ZONE 'UTC')::date-120
  ), pages AS (
    SELECT s.date, CASE WHEN count(*)<100 THEN
      jsonb_agg(jsonb_build_object('page',s.key,'impressions',s.impressions)) END AS values_list
      FROM public.search_daily s
    WHERE s.link_id=source_link AND s.published AND s.report='pages'
      AND s.date >= (now() AT TIME ZONE 'UTC')::date-120 GROUP BY s.date
  )
  SELECT jsonb_agg(jsonb_build_object('date',t.date,'impressions',t.impressions,
    'pages',CASE WHEN t.impressions=0 AND a.date IS NULL THEN '[]'::jsonb ELSE a.values_list END))
    INTO days FROM totals t LEFT JOIN pages a USING(date);
  IF days IS NULL THEN RETURN NULL; END IF;
  SELECT jsonb_agg(jsonb_build_object('url',a.page,'publishedAt',a.published,
    'indexedAt',a.indexed,'inspected',a.inspected)) INTO articles
    FROM pedicule.indexed_articles(w,p) a;
  RETURN jsonb_build_object('link',source_link,'state',state,'days',days,'articles',coalesce(articles,'[]'));
END $$;
--> statement-breakpoint
CREATE FUNCTION pedicule.pause_research(target uuid,resumed text,cause text,message text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  c public.content_connections;
  state jsonb;
BEGIN
  SELECT r.* INTO c FROM public.content_connections r JOIN public.property_links l USING(workspace_id,project_id)
    WHERE l.id=target AND l.service='search' AND l.unlinked_at IS NULL
      AND pedicule.content_authorized(r.workspace_id,r.project_id)
      AND CASE WHEN session_user='pedicule_worker' THEN l.synced_at=now()
        ELSE pedicule.manages_site(r.workspace_id,r.project_id) END
    FOR UPDATE OF r;
  IF NOT FOUND OR cause NOT IN ('collapse','low-index','zero-impressions') THEN RETURN NULL; END IF;
  state:=c.search_health;
  IF state ? 'pausedAt' OR state->>'resumedAt' IS DISTINCT FROM resumed THEN RETURN state; END IF;
  state:=state || jsonb_build_object('pausedAt',now(),'rule',cause,'reason',left(message,500));
  IF coalesce((state->'announced'->>cause)::timestamptz,'-infinity')<=now()-interval '28 days' THEN
    state:=state || jsonb_build_object('announced',coalesce(state->'announced','{}')||jsonb_build_object(cause,now()));
  END IF;
  UPDATE public.content_connections SET search_health=state
   WHERE (workspace_id,project_id)=(c.workspace_id,c.project_id);
  RETURN state;
END $$;
--> statement-breakpoint
CREATE FUNCTION pedicule.resume_research(w uuid,p uuid) RETURNS jsonb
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
  RETURN state;
END $$;
REVOKE ALL ON FUNCTION pedicule.record_indexing(),pedicule.indexed_articles(uuid,uuid),
  pedicule.article_inspections(uuid,uuid),pedicule.research_health(uuid,uuid,uuid,uuid),
  pedicule.pause_research(uuid,text,text,text),pedicule.resume_research(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.indexed_articles(uuid,uuid),pedicule.resume_research(uuid,uuid) TO pedicule_runtime;
GRANT EXECUTE ON FUNCTION pedicule.article_inspections(uuid,uuid) TO pedicule_worker;
GRANT EXECUTE ON FUNCTION pedicule.research_health(uuid,uuid,uuid,uuid),pedicule.pause_research(uuid,text,text,text) TO pedicule_worker,pedicule_runtime;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.due_keyword_cycles()
RETURNS TABLE(id uuid,workspace_id uuid,project_id uuid,actor_id text)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT i.id,i.workspace_id,i.project_id,i.actor_id FROM public.content_intelligence i
  WHERE i.research_due_at<=now() AND i.due_at IS NULL AND i.stopped_at IS NULL AND i.error IS NULL
    AND NOT EXISTS (SELECT FROM public.content_connections c
      WHERE c.launch_id=i.grant_id AND c.search_health->>'pausedAt' IS NOT NULL)
    AND NOT EXISTS (SELECT FROM public.keyword_runs k
      WHERE k.analysis_id=i.id AND k.status IN ('queued','running'))
  ORDER BY i.research_due_at,i.id LIMIT 8
$$;
CREATE FUNCTION pedicule.keyword_held(analysis uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS(SELECT FROM public.content_intelligence i
    JOIN public.content_connections c ON c.launch_id=i.grant_id
    WHERE i.id=analysis AND i.stopped_at IS NULL AND c.search_health->>'pausedAt' IS NOT NULL)
$$;
REVOKE ALL ON FUNCTION pedicule.keyword_held(uuid) FROM PUBLIC;
CREATE OR REPLACE FUNCTION pedicule.due_keywords() RETURNS SETOF uuid
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT id FROM public.keyword_runs WHERE status IN ('queued','running')
    AND next_at<=now() AND NOT pedicule.keyword_held(analysis_id) ORDER BY next_at LIMIT 20
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.claim_keywords(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  r public.keyword_runs;
  c public.provider_connections;
  unpaid jsonb;
BEGIN
  SELECT * INTO r FROM public.keyword_runs WHERE id=target AND status IN ('queued','running')
    AND next_at<=now() AND NOT pedicule.keyword_held(analysis_id) FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT step INTO unpaid FROM jsonb_array_elements(r.steps) step WHERE step->'receipts'='[]' LIMIT 1;
  IF r.lease IS NOT NULL AND unpaid IS NOT NULL THEN
    UPDATE public.keyword_runs SET status='uncertain',lease=NULL,reserved_micros=(unpaid->>'estimate')::int,
      reserved_units=CASE WHEN unpaid->>'operation'='rank' THEN jsonb_array_length(unpaid->'keywords') ELSE 1 END
      WHERE id=target;
    RETURN NULL;
  END IF;
  PERFORM set_config('pedicule.actor',r.actor_id,true),set_config('pedicule.workspace',r.workspace_id::text,true),
    set_config('pedicule.project',r.project_id::text,true);
  SELECT * INTO c FROM public.provider_connections WHERE id=r.connection_id
    AND workspace_id=r.workspace_id AND project_id=r.project_id AND version=r.version
    AND supplier='dataforseo' AND status='verified' AND pedicule.owns(r.workspace_id)
    AND pedicule.connection_granted(workspace_id,project_id,owner_id);
  IF NOT FOUND OR (unpaid IS NOT NULL AND (r.period<>to_char(now() AT TIME ZONE 'UTC','YYYY-MM')
      OR greatest(r.created_at,(
        SELECT (cc.search_health->>'resumedAt')::timestamptz FROM public.content_intelligence i
        JOIN public.content_connections cc ON cc.launch_id=i.grant_id
        WHERE i.id=r.analysis_id AND i.stopped_at IS NULL
      ))<now()-interval '30 minutes'
      OR (r.analysis_id IS NOT NULL AND NOT EXISTS (
        SELECT FROM public.content_intelligence i WHERE i.id=r.analysis_id
          AND (i.workspace_id,i.project_id,i.actor_id)=(r.workspace_id,r.project_id,r.actor_id)
          AND i.research->>'runId'=r.id::text AND i.research->>'phase'='measuring'
          AND i.research->>'connectionId'=r.connection_id::text AND i.research->>'version'=r.version::text
          AND pedicule.analysis_active(i)))
      OR NOT EXISTS (SELECT FROM public.site_profiles WHERE workspace_id=r.workspace_id AND project_id=r.project_id
        AND regexp_replace(hostname,'^www\.','')=regexp_replace(r.domain,'^www\.','')))) THEN
    UPDATE public.keyword_runs SET status='partial',lease=NULL,reserved_micros=0,reserved_units=0 WHERE id=target;
    RETURN NULL;
  END IF;
  UPDATE public.keyword_runs SET lease=gen_random_uuid(),status='running',next_at=now()+interval '3 minutes'
    WHERE id=target RETURNING lease INTO r.lease;
  RETURN jsonb_build_object('id',target,'lease',r.lease,'country',r.country,'domain',r.domain,
    'createdAt',r.created_at,'steps',r.steps,'key',jsonb_build_object('id',c.id,'ownerId',c.owner_id,
       'workspaceId',c.workspace_id,'projectId',c.project_id,'supplier',c.supplier,'version',c.version,'sealed',c.sealed));
END $$;
