CREATE TABLE "article_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"idea_id" uuid NOT NULL,
	"requester_id" text NOT NULL,
	"context" jsonb NOT NULL,
	"input" jsonb NOT NULL,
	"memo" jsonb NOT NULL,
	"status" text NOT NULL,
	"stage" text NOT NULL,
	"step" text NOT NULL,
	"reason" text,
	"evidence" jsonb,
	"unread" jsonb,
	"plan" jsonb,
	"signature" jsonb,
	"draft" jsonb,
	"task" jsonb,
	"next_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "article_state" CHECK (status in ('queued','running','waiting','paused','failed','uncertain','parked','completed','cancelled') and stage in ('research','plan','write') and (status in ('queued','running','waiting'))=(next_at is not null) and (status<>'completed' or draft is not null))
);
--> statement-breakpoint
ALTER TABLE "article_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "article_runs" ADD CONSTRAINT "article_runs_idea_id_content_ideas_id_fk" FOREIGN KEY ("idea_id") REFERENCES "public"."content_ideas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article_runs" ADD CONSTRAINT "article_runs_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "article_history" ON "article_runs" USING btree ("workspace_id","project_id","created_at");--> statement-breakpoint
CREATE INDEX "article_due" ON "article_runs" USING btree ("next_at") WHERE next_at is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "article_active" ON "article_runs" USING btree ("workspace_id","project_id") WHERE status in ('queued','running','waiting','paused','failed','uncertain');
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE(memo,status,stage,step,reason,evidence,unread,plan,signature,draft,task,next_at,updated_at) ON article_runs TO pedicule_runtime;
CREATE POLICY article_read ON article_runs FOR SELECT TO pedicule_runtime
 USING (pedicule.in_project(workspace_id,project_id) AND pedicule.assigned(workspace_id,project_id));
CREATE POLICY article_owner ON article_runs TO pedicule_runtime
 USING (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id))
 WITH CHECK (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id)
 AND EXISTS (SELECT FROM content_ideas i WHERE i.id=idea_id AND i.project_id=article_runs.project_id AND i.workspace_id=article_runs.workspace_id));
--> statement-breakpoint
CREATE FUNCTION pedicule.article_due(target uuid)
RETURNS TABLE ("workspaceId" uuid,"projectId" uuid,"actorId" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT a.workspace_id,a.project_id,w.owner_id FROM public.article_runs a JOIN public.workspaces w ON a.workspace_id=w.id
 WHERE a.next_at<=now() AND (target IS NULL OR target=a.project_id) ORDER BY a.next_at LIMIT 500
$$;
REVOKE ALL ON FUNCTION pedicule.article_due(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.article_due(uuid) TO pedicule_runtime;
--> statement-breakpoint
CREATE FUNCTION pedicule.article_signatures(w uuid,p uuid,topic text,country text,lang text)
RETURNS TABLE (signature jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT recent.signature FROM (SELECT a.signature,a.input->'market' AS market FROM public.article_runs a WHERE a.workspace_id=w AND a.project_id<>p AND pedicule.in_project(w,p)
 AND pedicule.owns(w) AND a.status='completed' AND a.signature IS NOT NULL AND a.input->>'keyword'=topic AND a.created_at>now()-interval '183 days' ORDER BY a.created_at DESC LIMIT 20) recent WHERE recent.market->>'country'=country AND recent.market->>'language'=lang LIMIT 8
$$;
REVOKE ALL ON FUNCTION pedicule.article_signatures(uuid,uuid,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.article_signatures(uuid,uuid,text,text,text) TO pedicule_runtime;
