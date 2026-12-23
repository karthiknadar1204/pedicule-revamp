CREATE TABLE "content_briefs" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"grant_id" uuid NOT NULL,
	"topic_id" text NOT NULL,
	"action_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "content_briefs_action_id_unique" UNIQUE("action_id"),
	CONSTRAINT "content_topic" UNIQUE("workspace_id","project_id","grant_id","topic_id"),
	CONSTRAINT "brief_origin" CHECK ("content_briefs"."position">0 and "content_briefs"."data"->>'id'="content_briefs"."id"::text and "content_briefs"."data"->>'workspaceId'="content_briefs"."workspace_id"::text and "content_briefs"."data"->>'projectId'="content_briefs"."project_id"::text and "content_briefs"."data"#>>'{topic,id}'="content_briefs"."topic_id" and "content_briefs"."data"#>>'{policy,grantId}'="content_briefs"."grant_id"::text)
);
--> statement-breakpoint
ALTER TABLE "content_briefs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "content_connections" ADD COLUMN "queue_revoked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "content_connections" ADD COLUMN "queue_due_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "content_briefs" ADD CONSTRAINT "brief_action" FOREIGN KEY ("workspace_id","project_id","action_id") REFERENCES "public"."actions"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "content_due" ON "content_connections" USING btree ("queue_due_at") WHERE "content_connections"."launch_id" is not null and "content_connections"."queue_revoked_at" is null;
--> statement-breakpoint
CREATE FUNCTION pedicule.content_authorized(w uuid,p uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT pedicule.assigned(w,p) AND EXISTS (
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
CREATE POLICY read_briefs ON content_briefs FOR SELECT TO pedicule_runtime
  USING (pedicule.assigned(workspace_id,project_id));
CREATE POLICY prepare_briefs ON content_briefs FOR INSERT TO pedicule_runtime
  WITH CHECK (pedicule.manages_site(workspace_id,project_id) AND pedicule.content_authorized(workspace_id,project_id)
    AND EXISTS (SELECT FROM content_connections c JOIN tasks t ON t.id=c.launch_id
      WHERE (c.workspace_id,c.project_id,c.launch_id)=(content_briefs.workspace_id,content_briefs.project_id,content_briefs.grant_id)
        AND t.requester_id=pedicule.actor()));
CREATE POLICY prioritize_briefs ON content_briefs FOR UPDATE TO pedicule_runtime
  USING (pedicule.role_for(workspace_id) IN ('owner','admin','editor') AND pedicule.content_authorized(workspace_id,project_id)
    AND EXISTS (SELECT FROM content_connections c
      WHERE (c.workspace_id,c.project_id,c.launch_id)=(content_briefs.workspace_id,content_briefs.project_id,content_briefs.grant_id)));
GRANT SELECT,INSERT,UPDATE(position) ON content_briefs TO pedicule_runtime;
GRANT UPDATE(queue_revoked_at,queue_due_at) ON content_connections TO pedicule_runtime;
--> statement-breakpoint
CREATE FUNCTION pedicule.due_content() RETURNS SETOF uuid
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT c.launch_id FROM public.content_connections c
  JOIN public.tasks t ON t.id=c.launch_id
  WHERE t.status='completed' AND c.queue_revoked_at IS NULL AND c.queue_due_at<=now()
  ORDER BY c.queue_due_at,c.launch_id LIMIT 8
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.claim_content(target uuid)
RETURNS TABLE (workspace_id uuid,project_id uuid,requester_id text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE t public.tasks;
BEGIN
  SELECT * INTO t FROM public.tasks WHERE id=target AND kind='content_launch' AND status='completed';
  IF NOT FOUND OR NOT pg_try_advisory_xact_lock(hashtextextended(t.workspace_id::text,0)) THEN RETURN; END IF;
  UPDATE public.content_connections c SET queue_due_at=now()+interval '5 minutes'
    WHERE c.launch_id=target AND (c.workspace_id,c.project_id)=(t.workspace_id,t.project_id)
      AND c.queue_revoked_at IS NULL AND c.queue_due_at<=now();
  IF FOUND THEN RETURN QUERY SELECT t.workspace_id,t.project_id,t.requester_id; END IF;
END $$;
--> statement-breakpoint
CREATE FUNCTION pedicule.wake_content() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  UPDATE public.content_connections SET queue_due_at=now()
    WHERE workspace_id=NEW.workspace_id AND project_id=NEW.project_id
      AND launch_id IS NOT NULL AND queue_revoked_at IS NULL AND queue_due_at>now();
  RETURN NEW;
END $$;
CREATE TRIGGER content_keywords AFTER INSERT OR UPDATE OF status ON keyword_runs
  FOR EACH ROW WHEN (NEW.status IN ('complete','partial')) EXECUTE FUNCTION pedicule.wake_content();
CREATE TRIGGER content_insights AFTER UPDATE OF analyzed_at ON detection_passes
  FOR EACH ROW WHEN (NEW.analyzed_at IS NOT NULL) EXECUTE FUNCTION pedicule.wake_content();
CREATE TRIGGER content_ready AFTER UPDATE OF status ON tasks
  FOR EACH ROW WHEN (NEW.status='completed' AND NEW.kind IN ('site_crawl','content_launch')) EXECUTE FUNCTION pedicule.wake_content();
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.content_authorized(uuid,uuid),pedicule.due_content(),
  pedicule.claim_content(uuid),pedicule.wake_content() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.content_authorized(uuid,uuid),pedicule.due_content(),
  pedicule.claim_content(uuid) TO pedicule_runtime;
