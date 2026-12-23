CREATE TABLE "page_builds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"launch_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"sha" text NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"lease" uuid,
	"due" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"report" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"artifact" text,
	"desktop" text,
	"mobile" text,
	CONSTRAINT "page_build_revision" UNIQUE("launch_id","revision_id","sha"),
	CONSTRAINT "page_build_state" CHECK (status in ('queued','building','preview','publishing','opened','failed') and kind in ('preview','pull_request'))
);
--> statement-breakpoint
ALTER TABLE "page_builds" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "publication_settings" (
	"launch_id" uuid PRIMARY KEY NOT NULL,
	"actor" text NOT NULL,
	"sha" text NOT NULL,
	"mode" text NOT NULL,
	CONSTRAINT "publication_mode" CHECK (mode in ('off','preview','pull_request'))
);
--> statement-breakpoint
ALTER TABLE "publication_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "page_builds" ADD CONSTRAINT "page_builds_launch_id_publication_settings_launch_id_fk" FOREIGN KEY ("launch_id") REFERENCES "public"."publication_settings"("launch_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_builds" ADD CONSTRAINT "page_builds_revision_id_article_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."article_revisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publication_settings" ADD CONSTRAINT "publication_settings_launch_id_tasks_id_fk" FOREIGN KEY ("launch_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publication_settings" ADD CONSTRAINT "publication_settings_actor_user_id_fk" FOREIGN KEY ("actor") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "page_build_due" ON "page_builds" USING btree ("due") WHERE status in ('queued','building','publishing');
--> statement-breakpoint
CREATE POLICY publication_read ON publication_settings FOR SELECT TO pedicule_runtime USING (
  EXISTS (SELECT FROM content_connections c WHERE c.launch_id=publication_settings.launch_id
    AND pedicule.assigned(c.workspace_id,c.project_id) AND c.repository->>'sha'=publication_settings.sha));
CREATE POLICY publication_write ON publication_settings FOR ALL TO pedicule_runtime USING (
  actor=pedicule.actor() AND EXISTS (SELECT FROM content_connections c WHERE c.launch_id=publication_settings.launch_id
    AND pedicule.owns(c.workspace_id) AND pedicule.in_project(c.workspace_id,c.project_id)
    AND c.repository->>'sha'=publication_settings.sha AND pedicule.content_authorized(c.workspace_id,c.project_id)));
CREATE POLICY build_read ON page_builds FOR SELECT TO pedicule_runtime USING (
  EXISTS (SELECT FROM publication_settings s WHERE s.launch_id=page_builds.launch_id AND s.sha=page_builds.sha));
CREATE POLICY build_write ON page_builds FOR ALL TO pedicule_runtime USING (
  EXISTS (SELECT FROM publication_settings s JOIN article_revisions d ON d.id=page_builds.revision_id
    JOIN content_briefs b ON b.id=d.brief_id AND b.grant_id=s.launch_id
    WHERE s.launch_id=page_builds.launch_id AND s.actor=pedicule.actor() AND s.sha=page_builds.sha
      AND pedicule.owns(b.workspace_id) AND pedicule.in_project(b.workspace_id,b.project_id)
      AND pedicule.content_authorized(b.workspace_id,b.project_id)));
GRANT SELECT,INSERT,UPDATE(mode) ON publication_settings TO pedicule_runtime;
GRANT SELECT,INSERT,UPDATE(status,kind,lease,due,attempts,report,artifact,desktop,mobile) ON page_builds TO pedicule_runtime;
--> statement-breakpoint
CREATE FUNCTION pedicule.next_page_build() RETURNS TABLE(w uuid,p uuid,actor text,revision uuid)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT c.workspace_id,c.project_id,s.actor,d.id
 FROM public.publication_settings s JOIN public.content_connections c ON c.launch_id=s.launch_id AND c.repository->>'sha'=s.sha
 JOIN public.workspaces ws ON c.workspace_id=ws.id AND ws.owner_id=s.actor
 JOIN public.content_briefs b ON b.grant_id=s.launch_id
 JOIN public.article_revisions d ON d.brief_id=b.id
 LEFT JOIN public.page_builds j ON j.launch_id=s.launch_id AND j.revision_id=d.id AND j.sha=s.sha
 WHERE ((j.status IN ('queued','building','publishing') AND j.due<=now()) OR
   (s.mode<>'off' AND (j.id IS NULL OR (j.status='preview' AND s.mode='pull_request'))
    AND d.review->>'status'='ready' AND (NOT c.require_approval OR d.approved_by IS NOT NULL)))
 AND pedicule.editorial_allowed(d) AND pedicule.content_authorized(c.workspace_id,c.project_id)
 AND NOT EXISTS (SELECT FROM public.page_builds active WHERE active.launch_id=s.launch_id
   AND active.status IN ('building','publishing') AND active.due>now())
 ORDER BY j.due NULLS LAST,d.created_at LIMIT 1
$$;
REVOKE ALL ON FUNCTION pedicule.next_page_build() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.next_page_build() TO pedicule_runtime;
