CREATE TABLE "research_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"requester_id" text NOT NULL,
	"request" jsonb NOT NULL,
	"input" jsonb NOT NULL,
	"status" text NOT NULL,
	"step" text,
	"reason" text,
	"checkpoints" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"next_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "research_status" CHECK (status in ('queued','running','completed','failed','skipped') and (status in ('queued','running'))=(next_at is not null) and (finished_at is null)=(next_at is not null) and (status <> 'completed' or result is not null))
);
--> statement-breakpoint
ALTER TABLE "research_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "keyword_markets" ADD COLUMN "research" jsonb;--> statement-breakpoint
ALTER TABLE "keyword_markets" ADD COLUMN "research_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "research_runs" ADD CONSTRAINT "research_runs_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "research_history" ON "research_runs" USING btree ("workspace_id","project_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "research_active" ON "research_runs" USING btree ("project_id") WHERE next_at is not null;--> statement-breakpoint
CREATE INDEX "research_due" ON "research_runs" USING btree ("next_at") WHERE next_at is not null;--> statement-breakpoint
CREATE INDEX "research_schedule" ON "keyword_markets" USING btree ("research_at") WHERE research_at is not null;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE(status,step,reason,checkpoints,result,next_at,finished_at) ON research_runs TO pedicule_runtime;
CREATE POLICY research_read ON research_runs FOR SELECT TO pedicule_runtime
 USING (pedicule.in_project(workspace_id,project_id) AND EXISTS (SELECT FROM projects p WHERE p.id=research_runs.project_id AND p.workspace_id=research_runs.workspace_id));
CREATE POLICY research_owner ON research_runs FOR ALL TO pedicule_runtime
 USING (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id))
 WITH CHECK (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id));
CREATE POLICY research_requester ON research_runs AS RESTRICTIVE FOR INSERT TO pedicule_runtime
 WITH CHECK (requester_id=current_setting('pedicule.actor',true));
--> statement-breakpoint
CREATE FUNCTION pedicule.research_due(target uuid)
RETURNS TABLE ("workspaceId" uuid,"projectId" uuid,"actorId" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT due.workspace_id,due.project_id,w.owner_id FROM (
    SELECT workspace_id,project_id FROM public.keyword_markets WHERE research_at<=now()
    UNION SELECT workspace_id,project_id FROM public.research_runs WHERE next_at<=now()
  ) due JOIN public.workspaces w ON w.id=due.workspace_id
  WHERE target IS NULL OR due.project_id=target
$$;
REVOKE ALL ON FUNCTION pedicule.research_due(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.research_due(uuid) TO pedicule_runtime;
