CREATE TABLE "content_intelligence" (
	"id" uuid PRIMARY KEY NOT NULL,
	"grant_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"period" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"stopped_at" timestamp with time zone,
	"due_at" timestamp with time zone DEFAULT now(),
	"lease" uuid,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"limit_micros" integer NOT NULL,
	"limit_units" integer NOT NULL,
	"context" jsonb NOT NULL,
	"profile" jsonb,
	"discovery" jsonb,
	CONSTRAINT "analysis_limit" CHECK ("content_intelligence"."limit_micros" between 1 and 25000000 and "content_intelligence"."limit_units" between 1 and 200 and "content_intelligence"."expires_at">"content_intelligence"."created_at")
);
--> statement-breakpoint
ALTER TABLE "content_intelligence" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "intelligence_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"analysis_id" uuid NOT NULL,
	"stage" text NOT NULL,
	"fingerprint" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reserved_micros" integer NOT NULL,
	"spent_micros" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'sending' NOT NULL,
	"receipt" jsonb,
	"result" jsonb,
	CONSTRAINT "analysis_spend" CHECK ("intelligence_calls"."status" in ('sending','uncertain','rejected','complete','failed') and "intelligence_calls"."reserved_micros">=0 and "intelligence_calls"."spent_micros">=0)
);
--> statement-breakpoint
ALTER TABLE "intelligence_calls" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "content_intelligence" ADD CONSTRAINT "content_intelligence_grant_id_tasks_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intelligence_calls" ADD CONSTRAINT "intelligence_calls_analysis_id_content_intelligence_id_fk" FOREIGN KEY ("analysis_id") REFERENCES "public"."content_intelligence"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "one_analysis" ON "content_intelligence" USING btree ("grant_id") WHERE "content_intelligence"."stopped_at" is null;--> statement-breakpoint
CREATE INDEX "analysis_project" ON "content_intelligence" USING btree ("workspace_id","project_id","created_at");--> statement-breakpoint
CREATE INDEX "analysis_due" ON "content_intelligence" USING btree ("due_at") WHERE "content_intelligence"."stopped_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "one_intelligence_request" ON "intelligence_calls" USING btree ("analysis_id","fingerprint") WHERE "intelligence_calls"."status"<>'rejected';--> statement-breakpoint
CREATE INDEX "analysis_history" ON "intelligence_calls" USING btree ("analysis_id","created_at");
--> statement-breakpoint
CREATE FUNCTION pedicule.analysis_active(i public.content_intelligence)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT i.stopped_at IS NULL AND i.expires_at>now() AND pedicule.content_authorized(i.workspace_id,i.project_id)
   AND EXISTS (SELECT FROM public.content_connections c JOIN public.workspaces w ON w.id=c.workspace_id
     JOIN public.funding_entitlements e ON e.workspace_id=c.workspace_id
     JOIN public.site_profiles s ON (s.workspace_id,s.project_id)=(c.workspace_id,c.project_id)
     WHERE c.launch_id=i.grant_id AND c.workspace_id=i.workspace_id AND c.project_id=i.project_id
       AND w.owner_id=i.actor_id AND e.funding='trial' AND e.enabled
       AND s.url=i.context->>'site' AND s.exclusions=i.context->'exclusions'
       AND c.repository->>'sha'=i.context#>>'{repository,sha}')
$$;
REVOKE ALL ON FUNCTION pedicule.analysis_active(public.content_intelligence) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.analysis_active(public.content_intelligence) TO pedicule_worker;
CREATE POLICY view_analysis ON content_intelligence FOR SELECT TO pedicule_runtime
 USING (pedicule.assigned(workspace_id,project_id));
CREATE POLICY start_analysis ON content_intelligence FOR INSERT TO pedicule_runtime
 WITH CHECK (actor_id=pedicule.actor() AND pedicule.owns(workspace_id) AND pedicule.content_authorized(workspace_id,project_id)
   AND EXISTS(SELECT FROM content_connections c WHERE (c.workspace_id,c.project_id,c.launch_id)=
    (content_intelligence.workspace_id,content_intelligence.project_id,content_intelligence.grant_id)));
CREATE POLICY stop_analysis ON content_intelligence FOR UPDATE TO pedicule_runtime
 USING (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id))
 WITH CHECK (stopped_at IS NOT NULL);
CREATE POLICY inspect_analysis_calls ON intelligence_calls FOR SELECT TO pedicule_runtime
 USING (EXISTS (SELECT FROM content_intelligence i WHERE i.id=analysis_id));
GRANT SELECT(id,grant_id,workspace_id,project_id,created_at,expires_at,stopped_at,due_at,attempts,error,profile,discovery,period,limit_units,limit_micros),
 INSERT(id,grant_id,workspace_id,project_id,actor_id,context,limit_micros,limit_units,period,expires_at),UPDATE(stopped_at) ON content_intelligence TO pedicule_runtime;
GRANT SELECT(id,analysis_id,stage,created_at,status,spent_micros,reserved_micros,receipt) ON intelligence_calls TO pedicule_runtime;
CREATE POLICY run_analysis ON content_intelligence FOR ALL TO pedicule_worker
 USING (pedicule.analysis_active(content_intelligence));
CREATE POLICY run_analysis_calls ON intelligence_calls FOR ALL TO pedicule_worker
 USING (EXISTS(SELECT FROM public.content_intelligence i WHERE i.id=analysis_id));
GRANT SELECT, UPDATE(profile,discovery,lease,attempts,due_at,error) ON content_intelligence TO pedicule_worker;
GRANT SELECT,INSERT ON intelligence_calls TO pedicule_worker;
--> statement-breakpoint
CREATE FUNCTION pedicule.save_analysis_call(target uuid,outcome text,charge integer,usage jsonb,output jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 UPDATE public.intelligence_calls SET status=outcome,spent_micros=charge,receipt=usage,result=output,
   reserved_micros=CASE WHEN outcome='uncertain' THEN reserved_micros ELSE 0 END
   WHERE id=target AND status='sending' AND outcome IN ('uncertain','complete','failed','rejected');
 RETURN FOUND OR EXISTS(SELECT FROM public.intelligence_calls WHERE id=target AND status=outcome);
END $$;
REVOKE ALL ON FUNCTION pedicule.save_analysis_call(uuid,text,integer,jsonb,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.save_analysis_call(uuid,text,integer,jsonb,jsonb) TO pedicule_worker;
CREATE FUNCTION pedicule.after_analysis() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  UPDATE public.brief_research r SET due_at=now(),lease=NULL FROM public.content_briefs b
    WHERE b.grant_id=NEW.grant_id AND b.id=r.brief_id AND r.sheet IS NOT NULL
    AND (r.lease IS NULL OR r.due_at<=now()) AND pedicule.research_allowed(b);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pedicule.after_analysis() FROM PUBLIC;
CREATE TRIGGER activate_research AFTER UPDATE OF discovery ON content_intelligence FOR EACH ROW
 WHEN (NEW.discovery IS NOT NULL AND OLD.discovery IS NULL) EXECUTE FUNCTION pedicule.after_analysis();
CREATE TRIGGER wake_discovery AFTER UPDATE OF discovery ON content_intelligence FOR EACH ROW
 WHEN (NEW.discovery IS NOT NULL) EXECUTE FUNCTION pedicule.wake_content();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.launch_ready(w uuid,p uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM public.site_profiles s
    JOIN public.content_connections r USING(workspace_id,project_id)
    JOIN public.property_links l USING(workspace_id,project_id)
    JOIN public.sync_cursors g ON g.link_id=l.id
    JOIN LATERAL (
      SELECT c.checkpoint,t.status FROM public.site_crawls c JOIN public.tasks t ON t.id=c.task_id
      WHERE c.workspace_id=w AND c.project_id=p AND t.status='completed' AND c.checkpoint->>'url'=s.url AND c.checkpoint->'exclusions'=s.exclusions ORDER BY c.created_at DESC LIMIT 1
    ) last_crawl ON last_crawl.status='completed'
    WHERE s.workspace_id=w AND s.project_id=p
      AND (session_user='pedicule_worker' OR pedicule.assigned(w,p))
      AND pedicule.current_proof(w,p,s.hostname)
      AND s.url=last_crawl.checkpoint->>'url' AND s.exclusions=last_crawl.checkpoint->'exclusions'
      AND r.repository#>>'{report,status}' IN ('ready','blog_required')
      AND l.service='search' AND l.unlinked_at IS NULL AND g.status<>'failed'
      AND pedicule.google_link_error(l.id) IS NULL
      AND CASE WHEN starts_with(l.property->>'id','sc-domain:') THEN
          right('.'||s.hostname,length(l.property->>'id')-9)='.'||lower(substr(l.property->>'id',11))
        ELSE starts_with(s.url,rtrim(l.property->>'id','/')||'/') OR s.url=l.property->>'id' END
  )
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.claim_research(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE b public.content_briefs; token uuid; citations jsonb;
BEGIN
  SELECT * INTO b FROM public.content_briefs WHERE id=target;
  IF NOT FOUND OR NOT pg_try_advisory_xact_lock(hashtextextended(b.workspace_id::text,0)) THEN RETURN NULL; END IF;
  IF NOT pedicule.research_allowed(b) OR EXISTS (
    SELECT FROM public.content_briefs other JOIN public.brief_research r ON other.id=r.brief_id
    WHERE other.grant_id=b.grant_id AND r.lease IS NOT NULL AND r.due_at>now()
  ) THEN RETURN NULL; END IF;
  INSERT INTO public.brief_research(brief_id,lease,due_at)
    VALUES (target,gen_random_uuid(),now()+interval '90 seconds')
    ON CONFLICT(brief_id) DO UPDATE SET lease=excluded.lease,due_at=excluded.due_at
    WHERE brief_research.due_at<=now() RETURNING lease INTO token;
  IF token IS NULL THEN RETURN NULL; END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('url',page,'title',title) ORDER BY uses DESC,page),'[]'::jsonb)
  INTO citations FROM (
    SELECT s.data->>'page' AS page,coalesce(max(s.data->>'title'),'') AS title,count(distinct o.id) AS uses
    FROM jsonb_array_elements(b.data#>'{topic,questions}') q
    CROSS JOIN LATERAL jsonb_array_elements_text(q->'observationIds') i
    JOIN public.observations o ON (o.workspace_id,o.project_id,o.id)=(b.workspace_id,b.project_id,i.value::uuid)
    JOIN public.answers a ON (a.workspace_id,a.project_id,a.check_id)=(b.workspace_id,b.project_id,o.check_id)
    JOIN LATERAL (
      SELECT v.revision FROM public.analysis_versions v
      WHERE v.answer_id=a.id AND v.status='ready' ORDER BY v.revision DESC LIMIT 1
    ) v ON true
    JOIN public.answer_sources s ON (s.answer_id,s.revision)=(a.id,v.revision)
    WHERE s.data->>'role'='cited' AND s.data->>'page' IS NOT NULL
    GROUP BY 1 ORDER BY uses DESC,page LIMIT 20
  ) ranked;
  RETURN (SELECT jsonb_build_object('brief',b.data,'lease',token,'citations',citations,
    'previous',(SELECT sheet FROM public.brief_research WHERE brief_id=target),'site',s.url,'brands',jsonb_build_array(s.company) || (s.brand_names->'aliases'),'exclusions',s.exclusions)
    FROM public.site_profiles s WHERE s.workspace_id=b.workspace_id AND s.project_id=b.project_id);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.claim_editorial(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE b public.content_briefs; draft public.article_revisions; others jsonb; pages jsonb;
BEGIN
  SELECT q.* INTO b FROM public.content_briefs q JOIN public.article_revisions d ON d.brief_id=q.id WHERE d.id=target;
  IF NOT FOUND OR NOT pg_try_advisory_xact_lock(hashtextextended(b.workspace_id::text,0)) THEN RETURN NULL; END IF;
  SELECT d.* INTO draft FROM public.article_revisions d
    WHERE d.id=target AND d.due_at<=now() AND pedicule.editorial_allowed(d) FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF draft.attempts>=3 THEN
    UPDATE public.article_revisions SET due_at=NULL,lease=NULL,review=jsonb_build_object(
      'status','blocked','canonical','','checkedAt',now(),'passes','[["Verification was interrupted three times. Recheck this draft."]]'::jsonb)
      WHERE id=target;
    RETURN NULL;
  END IF;
  UPDATE public.article_revisions SET lease=gen_random_uuid(),attempts=attempts+1,due_at=now()+interval '12 minutes'
    WHERE id=target RETURNING * INTO draft;

  SELECT coalesce(jsonb_agg(latest.article),'[]') INTO others FROM public.content_briefs q
    JOIN public.actions a ON a.id=q.action_id
    JOIN LATERAL (SELECT d.data->'article' article FROM public.article_revisions d
      WHERE d.brief_id=q.id ORDER BY d.revision DESC LIMIT 1) latest ON true
    WHERE q.grant_id=b.grant_id AND q.id<>b.id AND a.status NOT IN ('returned','closed');
  WITH latest AS (
    SELECT c.task_id FROM public.site_crawls c JOIN public.tasks t ON t.id=c.task_id
      JOIN public.site_profiles s ON (s.workspace_id,s.project_id)=(c.workspace_id,c.project_id)
      WHERE c.workspace_id=b.workspace_id AND c.project_id=b.project_id AND t.status='completed'
        AND c.checkpoint->>'url'=s.url AND c.checkpoint->'exclusions'=s.exclusions
      ORDER BY c.created_at DESC,c.task_id LIMIT 1
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('url',p.url,'title',coalesce(p.data->>'title',''),'text',coalesce(p.data->>'text',''))),'[]')
    INTO pages FROM (
      SELECT v.url,v.data FROM latest l JOIN public.site_crawl_pages cp USING(task_id)
        JOIN public.site_content_versions v USING(workspace_id,project_id,url,version)
      UNION ALL
      SELECT rp.url,rp.page FROM public.research_pages rp JOIN public.brief_research r ON r.brief_id=b.id
        WHERE rp.grant_id=b.grant_id AND rp.page->>'error' IS NULL AND rp.expires_at>now()
          AND EXISTS (SELECT FROM jsonb_array_elements(r.sheet->'sources') s WHERE s->>'url'=rp.url)
    ) p;
  RETURN (SELECT jsonb_build_object('id',target,'lease',draft.lease,'draft',draft.data,'pages',pages,'others',others,
    'site',s.url,'exclusions',s.exclusions,'task',jsonb_build_object('brief',b.data||jsonb_build_object('research',r.sheet),
    'company',s.company,'language',coalesce(nullif(s.language,''),'en'),'description',s.description,
    'baseRevision',draft.revision,'plan',draft.data->'plan'))
    FROM public.site_profiles s JOIN public.brief_research r ON r.brief_id=b.id
    WHERE s.workspace_id=b.workspace_id AND s.project_id=b.project_id);
END $$;
--> statement-breakpoint
CREATE TRIGGER content_action_moved AFTER UPDATE OF status ON actions FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION pedicule.wake_content();
--> statement-breakpoint
CREATE FUNCTION pedicule.wake_brief_queue() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  UPDATE public.content_connections c SET queue_due_at=now()
  FROM public.content_briefs b WHERE b.id=NEW.brief_id
    AND (c.workspace_id,c.project_id,c.launch_id)=(b.workspace_id,b.project_id,b.grant_id)
    AND c.queue_revoked_at IS NULL AND c.queue_due_at>now();
  RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.wake_brief_queue() FROM PUBLIC;
CREATE TRIGGER content_drafted AFTER INSERT ON article_revisions FOR EACH ROW EXECUTE FUNCTION pedicule.wake_brief_queue();
CREATE TRIGGER content_missing_sources AFTER INSERT OR UPDATE OF sheet ON brief_research FOR EACH ROW
  WHEN (NEW.sheet->>'status'='insufficient') EXECUTE FUNCTION pedicule.wake_brief_queue();
CREATE TRIGGER content_writer_stopped AFTER UPDATE OF status ON writing_runs FOR EACH ROW
  WHEN (NEW.status IN ('failed','uncertain','stopped')) EXECUTE FUNCTION pedicule.wake_brief_queue();
--> statement-breakpoint
UPDATE article_revisions d SET approved_by=NULL, review=d.review||jsonb_build_object(
  'status','blocked','passes',jsonb_build_array(jsonb_build_array('Earlier checks covered formatting and matching terms. Run AI analysis to verify the evidence and meaning.')))
WHERE d.review->>'status'='ready' AND NOT EXISTS
 (SELECT FROM article_revisions newer WHERE newer.brief_id=d.brief_id AND newer.revision>d.revision);
