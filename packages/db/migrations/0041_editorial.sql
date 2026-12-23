ALTER TABLE "article_revisions" DROP CONSTRAINT "article_origin";--> statement-breakpoint
ALTER TABLE "content_connections" ADD COLUMN "require_approval" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "article_revisions" ADD COLUMN "review" jsonb;--> statement-breakpoint
ALTER TABLE "article_revisions" ADD COLUMN "approved_by" text;--> statement-breakpoint
ALTER TABLE "article_revisions" ADD COLUMN "lease" uuid;--> statement-breakpoint
ALTER TABLE "article_revisions" ADD COLUMN "due_at" timestamp with time zone DEFAULT now();--> statement-breakpoint
ALTER TABLE "article_revisions" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "editorial_due" ON "article_revisions" USING btree ("due_at") WHERE due_at is not null;--> statement-breakpoint
ALTER TABLE "article_revisions" ADD CONSTRAINT "article_origin" CHECK (revision>0 and data->>'id'=id::text and data->>'briefId'=brief_id::text and (data->>'revision')::int=revision and
      (run_id is not null)=(data->>'method' in ('managed','batch')) and (agent_id is not null)=(data->>'method'='agent')
      and data->>'method' in ('manual','repair','agent','managed','batch'));
--> statement-breakpoint
REVOKE INSERT ON article_revisions FROM pedicule_runtime;
GRANT INSERT(id,brief_id,revision,data,agent_id) ON article_revisions TO pedicule_runtime;
GRANT UPDATE(require_approval) ON content_connections TO pedicule_runtime;
CREATE POLICY manual_drafts ON article_revisions FOR INSERT TO pedicule_runtime
  WITH CHECK (data->>'method'='manual' AND EXISTS (
    SELECT FROM content_briefs b JOIN content_connections c ON c.launch_id=b.grant_id
    JOIN actions a ON a.id=b.action_id JOIN brief_research r ON r.brief_id=b.id
    WHERE b.id=article_revisions.brief_id AND a.status='accepted' AND pedicule.owns(b.workspace_id)
      AND r.sheet->>'status'='ready' AND (r.sheet->>'expiresAt')::timestamptz>now()
      AND r.sheet->>'createdAt'=article_revisions.data->>'researchAt'
      AND pedicule.content_authorized(b.workspace_id,b.project_id)));
--> statement-breakpoint
UPDATE article_revisions d SET data=jsonb_set(d.data,'{sources}',(
  SELECT jsonb_agg(s.item||jsonb_build_object('quote',r.sheet->'facts'->(s.i::int-1)->>'quote') ORDER BY s.i)
  FROM jsonb_array_elements(d.data->'sources') WITH ORDINALITY s(item,i)))
  FROM brief_research r WHERE r.brief_id=d.brief_id AND r.sheet->>'createdAt'=d.data->>'researchAt';
UPDATE article_revisions d SET due_at=NULL WHERE EXISTS (
  SELECT FROM article_revisions newer WHERE newer.brief_id=d.brief_id AND newer.revision>d.revision);
--> statement-breakpoint
CREATE FUNCTION pedicule.reset_review() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME='brief_research' THEN
    UPDATE public.article_revisions SET due_at=now(),lease=NULL,review=NULL,attempts=0,approved_by=NULL
      WHERE id=(SELECT id FROM public.article_revisions WHERE brief_id=NEW.brief_id ORDER BY revision DESC LIMIT 1);
  ELSE
    UPDATE public.article_revisions SET due_at=NULL,lease=NULL
      WHERE brief_id=NEW.brief_id AND revision<NEW.revision AND due_at IS NOT NULL;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER invalidate_research_review AFTER UPDATE OF sheet ON brief_research
  FOR EACH ROW WHEN (OLD.sheet IS DISTINCT FROM NEW.sheet) EXECUTE FUNCTION pedicule.reset_review();
CREATE TRIGGER retire_review AFTER INSERT ON article_revisions
  FOR EACH ROW EXECUTE FUNCTION pedicule.reset_review();
--> statement-breakpoint
CREATE FUNCTION pedicule.editorial_allowed(d public.article_revisions) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM public.content_briefs b JOIN public.brief_research r ON r.brief_id=b.id
    WHERE b.id=d.brief_id AND r.sheet->>'status'='ready' AND (r.sheet->>'expiresAt')::timestamptz>now()
      AND NOT EXISTS (SELECT FROM public.article_revisions n WHERE n.brief_id=b.id AND n.revision>d.revision)
      AND pedicule.research_allowed(b)
  )
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.review_action(target uuid,approve boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE b public.content_briefs;
BEGIN
  SELECT q.* INTO b FROM public.content_briefs q JOIN public.article_revisions d ON d.brief_id=q.id WHERE d.id=target;
  IF NOT FOUND OR NOT pedicule.in_project(b.workspace_id,b.project_id) OR NOT pedicule.owns(b.workspace_id) THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(b.workspace_id::text,0));
  IF approve THEN
    UPDATE public.article_revisions d SET approved_by=pedicule.actor()
      WHERE d.id=target AND pedicule.editorial_allowed(d) AND d.review->>'status'='ready' AND d.due_at IS NULL
        AND EXISTS (SELECT FROM public.content_connections c WHERE c.launch_id=b.grant_id AND c.require_approval);
  ELSE
    UPDATE public.article_revisions d SET review=NULL,approved_by=NULL,due_at=now(),attempts=0,lease=NULL
      WHERE d.id=target AND pedicule.editorial_allowed(d) AND d.due_at IS NULL;
  END IF;
  RETURN FOUND;
END $$;
--> statement-breakpoint
CREATE FUNCTION pedicule.due_editorial() RETURNS SETOF uuid
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT d.id FROM public.article_revisions d WHERE d.due_at<=now() AND pedicule.editorial_allowed(d)
    ORDER BY d.due_at,d.id LIMIT 12
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.claim_editorial(target uuid) RETURNS jsonb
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
  UPDATE public.article_revisions SET lease=gen_random_uuid(),attempts=attempts+1,due_at=now()+interval '3 minutes'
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
CREATE FUNCTION pedicule.finish_editorial(target uuid,token uuid,research_at text,verdict jsonb,repair jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE b public.content_briefs; draft public.article_revisions;
BEGIN
  SELECT q.* INTO b FROM public.content_briefs q JOIN public.article_revisions d ON d.brief_id=q.id WHERE d.id=target;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(b.workspace_id::text,0));
  SELECT d.* INTO draft FROM public.article_revisions d JOIN public.brief_research r ON r.brief_id=d.brief_id
    WHERE d.id=target AND d.lease=token AND d.due_at>now() AND r.sheet->>'createdAt'=research_at
      AND pedicule.editorial_allowed(d) FOR UPDATE OF d;
  IF NOT FOUND OR jsonb_array_length(verdict->'passes') NOT BETWEEN 1 AND 3
    OR (verdict->>'status'='ready') IS DISTINCT FROM (verdict->'passes'->-1='[]'::jsonb) THEN RETURN false; END IF;
  IF repair IS NOT NULL THEN
    IF repair->>'method'<>'repair' OR repair->>'researchAt'<>research_at THEN RETURN false; END IF;
    INSERT INTO public.article_revisions(id,brief_id,revision,data,review,due_at)
      VALUES ((repair->>'id')::uuid,b.id,draft.revision+1,repair,verdict,NULL);
    verdict:=verdict||jsonb_build_object('status','blocked','passes',jsonb_build_array(verdict->'passes'->0));
  END IF;
  UPDATE public.article_revisions SET due_at=NULL,lease=NULL,review=verdict WHERE id=target;
  RETURN true;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.editorial_allowed(public.article_revisions),pedicule.reset_review(),
  pedicule.due_editorial(),pedicule.claim_editorial(uuid),pedicule.finish_editorial(uuid,uuid,text,jsonb,jsonb),
  pedicule.review_action(uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.due_editorial(),pedicule.claim_editorial(uuid),
  pedicule.finish_editorial(uuid,uuid,text,jsonb,jsonb) TO pedicule_worker;
GRANT EXECUTE ON FUNCTION pedicule.review_action(uuid,boolean) TO pedicule_runtime;
