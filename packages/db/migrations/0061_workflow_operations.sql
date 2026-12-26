CREATE TABLE "workflow_operations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"requester_id" text NOT NULL,
	"request_key" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"role" text NOT NULL,
	"model" text NOT NULL,
	"price_id" text NOT NULL,
	"mode" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"stage" text DEFAULT 'probe' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"generation" integer DEFAULT 1 NOT NULL,
	"claim" text,
	"submitted_at" timestamp with time zone,
	"response_id" text,
	"error" text,
	"next_at" timestamp with time zone DEFAULT now(),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workflow_request" UNIQUE("workspace_id","project_id","request_key"),
	CONSTRAINT "workflow_state" CHECK (status in ('queued','running','waiting','uncertain','cancelled','failed','completed')
 and stage in ('probe','submit','collect','finish') and mode in ('access','test')
 and generation>0 and attempts>=0 and version>0
 and (status in ('queued','running','waiting'))=(next_at is not null)
 and (status='running')=(claim is not null)
 and (status<>'completed' or stage='finish')
 and (submitted_at is null or mode='test')
 and (status<>'uncertain' or submitted_at is not null))
);
--> statement-breakpoint
ALTER TABLE "workflow_operations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "api_builds" ADD COLUMN "workflow_observed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workflow_operations" ADD CONSTRAINT "workflow_operations_connection_id_provider_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."provider_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_operations" ADD CONSTRAINT "workflow_operations_price_id_price_versions_id_fk" FOREIGN KEY ("price_id") REFERENCES "public"."price_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_operations" ADD CONSTRAINT "workflow_operations_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_active" ON "workflow_operations" USING btree ("connection_id","model","mode") WHERE status in ('queued','running','waiting','uncertain');--> statement-breakpoint
CREATE INDEX "workflow_due" ON "workflow_operations" USING btree ("next_at") WHERE next_at is not null;--> statement-breakpoint
CREATE INDEX "workflow_project" ON "workflow_operations" USING btree ("workspace_id","project_id","created_at");
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON workflow_operations TO pedicule_runtime;
GRANT UPDATE (workflow_observed_at) ON api_builds TO pedicule_runtime;
CREATE POLICY owner_workflows ON workflow_operations FOR ALL TO pedicule_runtime
 USING (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id))
 WITH CHECK (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id)
  AND EXISTS (SELECT FROM provider_connections c WHERE c.id=connection_id
    AND c.workspace_id=workflow_operations.workspace_id AND c.project_id=workflow_operations.project_id));
--> statement-breakpoint
CREATE FUNCTION pedicule.workflow_scope(operation uuid)
RETURNS TABLE ("workspaceId" uuid,"projectId" uuid,"actorId" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT o.workspace_id,o.project_id,w.owner_id
 FROM public.workflow_operations o JOIN public.workspaces w ON w.id=o.workspace_id WHERE o.id=operation
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.due_workflows(operation uuid)
RETURNS TABLE (id uuid, resource uuid, generation integer, expired boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT o.id,o.connection_id,o.generation,
   o.status='running' OR o.next_at<=now()-interval '20 minutes'
 FROM public.workflow_operations o
 WHERE o.next_at<=now() AND (operation IS NULL OR o.id=operation)
 ORDER BY o.next_at,o.id LIMIT 100
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.workflow_scope(uuid), pedicule.due_workflows(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.workflow_scope(uuid), pedicule.due_workflows(uuid) TO pedicule_runtime;
