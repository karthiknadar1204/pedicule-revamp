CREATE TABLE "brief_research" (
	"brief_id" uuid PRIMARY KEY NOT NULL,
	"lease" uuid,
	"due_at" timestamp with time zone NOT NULL,
	"sheet" jsonb,
	CONSTRAINT "research_progress" CHECK ("brief_research"."lease" is not null or "brief_research"."sheet" is not null)
);
--> statement-breakpoint
ALTER TABLE "brief_research" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "research_pages" (
	"grant_id" uuid NOT NULL,
	"url" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"page" jsonb NOT NULL,
	CONSTRAINT "research_pages_grant_id_url_pk" PRIMARY KEY("grant_id","url"),
	CONSTRAINT "research_source" CHECK (octet_length("research_pages"."url")<=2048 and "research_pages"."page"->>'url'="research_pages"."url")
);
--> statement-breakpoint
ALTER TABLE "research_pages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "brief_research" ADD CONSTRAINT "brief_research_brief_id_content_briefs_id_fk" FOREIGN KEY ("brief_id") REFERENCES "public"."content_briefs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_pages" ADD CONSTRAINT "research_pages_grant_id_tasks_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.content_authorized(w uuid,p uuid) RETURNS boolean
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
CREATE POLICY read_research ON brief_research FOR SELECT TO pedicule_runtime
  USING (EXISTS (SELECT FROM content_briefs b WHERE b.id=brief_id));
GRANT SELECT(brief_id,due_at,sheet) ON brief_research TO pedicule_runtime;
--> statement-breakpoint
CREATE FUNCTION pedicule.research_allowed(b public.content_briefs) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM public.actions a JOIN public.content_connections c USING(workspace_id,project_id)
    WHERE (a.workspace_id,a.project_id,a.id)=(b.workspace_id,b.project_id,b.action_id)
      AND a.status='accepted' AND c.launch_id=b.grant_id AND c.queue_revoked_at IS NULL
  ) AND pedicule.content_authorized(b.workspace_id,b.project_id)
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.due_research() RETURNS SETOF uuid
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT id FROM (
    SELECT DISTINCT ON (b.grant_id) b.id,b.created_at FROM public.content_briefs b
    LEFT JOIN public.brief_research r ON r.brief_id=b.id
    WHERE (r.due_at IS NULL OR r.due_at<=now()) AND pedicule.research_allowed(b)
      AND NOT EXISTS (
        SELECT FROM public.content_briefs busy JOIN public.brief_research running ON running.brief_id=busy.id
        WHERE busy.grant_id=b.grant_id AND running.lease IS NOT NULL AND running.due_at>now()
      )
    ORDER BY b.grant_id,b.position,b.id
  ) q ORDER BY created_at,id LIMIT 8
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.claim_research(target uuid) RETURNS jsonb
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
    'site',s.url,'brands',jsonb_build_array(s.company) || (s.brand_names->'aliases'),'exclusions',s.exclusions)
    FROM public.site_profiles s WHERE s.workspace_id=b.workspace_id AND s.project_id=b.project_id);
END $$;
--> statement-breakpoint
CREATE FUNCTION pedicule.research_step(target uuid,token uuid,request_url text,receipt jsonb,expiry timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE b public.content_briefs; cached jsonb;
BEGIN
  SELECT * INTO b FROM public.content_briefs WHERE id=target;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(b.workspace_id::text,0));
  IF NOT pedicule.research_allowed(b) THEN RETURN NULL; END IF;
  UPDATE public.brief_research SET due_at=now()+interval '90 seconds'
    WHERE brief_id=target AND lease=token AND due_at>now();
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF receipt IS NOT NULL THEN
    IF expiry<=now() OR expiry>(receipt->>'retrievedAt')::timestamptz+interval '45 days' THEN RETURN NULL; END IF;
    INSERT INTO public.research_pages(grant_id,url,expires_at,page)
      VALUES(b.grant_id,receipt->>'url',expiry,receipt)
      ON CONFLICT(grant_id,url) DO UPDATE SET expires_at=excluded.expires_at,page=excluded.page;
  END IF;
  SELECT page INTO cached FROM public.research_pages
    WHERE grant_id=b.grant_id AND url=request_url AND expires_at>now();
  RETURN jsonb_build_object('page',cached);
END $$;
--> statement-breakpoint
CREATE FUNCTION pedicule.finish_research(target uuid,token uuid,result jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE b public.content_briefs; until_at timestamptz := (result->>'expiresAt')::timestamptz;
BEGIN
  SELECT * INTO b FROM public.content_briefs WHERE id=target;
  IF NOT FOUND OR until_at<=now() THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(b.workspace_id::text,0));
  IF NOT pedicule.research_allowed(b) THEN RETURN false; END IF;
  IF EXISTS (
    SELECT FROM jsonb_array_elements(result->'sources') s
    LEFT JOIN public.research_pages p ON p.grant_id=b.grant_id AND p.url=s->>'url'
    WHERE p.url IS NULL OR p.expires_at<until_at OR p.page->>'retrievedAt' IS DISTINCT FROM s->>'retrievedAt'
  ) OR EXISTS (
    SELECT FROM jsonb_array_elements(result->'facts') f
    LEFT JOIN public.research_pages p ON p.grant_id=b.grant_id AND p.url=f->>'url'
    WHERE p.url IS NULL OR p.expires_at<until_at OR p.page->>'error' IS NOT NULL
      OR coalesce(strpos(p.page->>'text',f->>'quote'),0)=0
  ) THEN RETURN false; END IF;
  UPDATE public.brief_research SET sheet=result,lease=NULL,due_at=until_at
    WHERE brief_id=target AND lease=token AND due_at>now();
  RETURN FOUND;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.research_allowed(public.content_briefs),pedicule.due_research(),
  pedicule.claim_research(uuid),pedicule.research_step(uuid,uuid,text,jsonb,timestamptz),
  pedicule.finish_research(uuid,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.due_research(),pedicule.claim_research(uuid),
  pedicule.research_step(uuid,uuid,text,jsonb,timestamptz),pedicule.finish_research(uuid,uuid,jsonb) TO pedicule_worker;
