CREATE TABLE "model_executions" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"request_key" uuid NOT NULL,
	"requester_id" text NOT NULL,
	"role" text NOT NULL,
	"plan" jsonb NOT NULL,
	"task" jsonb NOT NULL,
	"attempts" jsonb NOT NULL,
	"status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "model_executions_workspace_id_project_id_request_key_pk" PRIMARY KEY("workspace_id","project_id","request_key"),
	CONSTRAINT "model_execution_status" CHECK (status in ('running','completed','failed','uncertain') and jsonb_typeof(attempts)='array')
);
--> statement-breakpoint
ALTER TABLE "model_executions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "model_executions" ADD CONSTRAINT "model_executions_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "model_history" ON "model_executions" USING btree ("workspace_id","project_id","role","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "model_inflight" ON "model_executions" USING btree ("workspace_id","project_id","role") WHERE status='running';
--> statement-breakpoint
CREATE POLICY model_execution_owner ON model_executions FOR ALL TO pedicule_runtime
 USING (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id))
 WITH CHECK (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id) AND requester_id=current_setting('pedicule.actor',true));
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE(attempts,status,updated_at) ON model_executions TO pedicule_runtime;
