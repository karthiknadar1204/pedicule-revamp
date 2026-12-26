CREATE TABLE "keyword_markets" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"country" text NOT NULL,
	"language" text NOT NULL,
	"tracked" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"competitors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"owner_id" text,
	"connection_id" uuid,
	"version" integer,
	"next_at" timestamp with time zone,
	CONSTRAINT "keyword_markets_workspace_id_project_id_country_language_pk" PRIMARY KEY("workspace_id","project_id","country","language"),
	CONSTRAINT "keyword_tracking" CHECK (jsonb_typeof(tracked)='array' AND jsonb_typeof(competitors)='array' AND (NOT enabled OR (owner_id IS NOT NULL AND connection_id IS NOT NULL AND version>0 AND next_at IS NOT NULL)))
);
--> statement-breakpoint
ALTER TABLE "keyword_markets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "keyword_tasks" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"requester_id" text NOT NULL,
	"connection_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"fingerprint" text NOT NULL,
	"input" jsonb NOT NULL,
	"source" text NOT NULL,
	"status" text NOT NULL,
	"reason" text,
	"response" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"posted_at" timestamp with time zone,
	"settled_at" timestamp with time zone,
	"next_at" timestamp with time zone,
	CONSTRAINT "keyword_state" CHECK (status IN ('queued','running','pending','complete','failed','uncertain','expired','closed') AND version>0 AND (status IN ('queued','running','pending'))=(next_at IS NOT NULL) AND (status <> 'pending' OR (posted_at IS NOT NULL AND response->>'id' IS NOT NULL)) AND (status <> 'complete' OR (response IS NOT NULL AND settled_at IS NOT NULL)))
);
--> statement-breakpoint
ALTER TABLE "keyword_tasks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "keyword_markets" ADD CONSTRAINT "keyword_markets_connection_id_provider_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."provider_connections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "keyword_markets" ADD CONSTRAINT "keyword_markets_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "keyword_tasks" ADD CONSTRAINT "keyword_tasks_connection_id_provider_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."provider_connections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "keyword_tasks" ADD CONSTRAINT "keyword_tasks_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "keyword_schedule" ON "keyword_markets" USING btree ("next_at") WHERE enabled;--> statement-breakpoint
CREATE INDEX "keyword_market_history" ON "keyword_tasks" USING btree ("workspace_id","project_id","created_at");--> statement-breakpoint
CREATE INDEX "keyword_cache" ON "keyword_tasks" USING btree ("project_id","fingerprint","settled_at");--> statement-breakpoint
CREATE UNIQUE INDEX "keyword_inflight" ON "keyword_tasks" USING btree ("project_id","fingerprint") WHERE status in ('queued','running','pending','uncertain');--> statement-breakpoint
CREATE UNIQUE INDEX "keyword_receipt" ON "keyword_tasks" USING btree ("project_id",(response->>'id'));--> statement-breakpoint
CREATE INDEX "keyword_due" ON "keyword_tasks" USING btree ("next_at") WHERE next_at IS NOT NULL;
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE ON keyword_markets TO pedicule_runtime;
GRANT SELECT,INSERT,UPDATE(status,reason,response,posted_at,settled_at,next_at) ON keyword_tasks TO pedicule_runtime;
CREATE POLICY keyword_market_read ON keyword_markets FOR SELECT TO pedicule_runtime
 USING (pedicule.in_project(workspace_id,project_id) AND EXISTS (SELECT FROM projects p WHERE p.id=keyword_markets.project_id AND p.workspace_id=keyword_markets.workspace_id));
CREATE POLICY keyword_market_owner ON keyword_markets FOR ALL TO pedicule_runtime
 USING (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id))
 WITH CHECK (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id) AND
 (NOT enabled OR (owner_id=current_setting('pedicule.actor',true) AND EXISTS (SELECT FROM provider_connections c
 WHERE c.id=connection_id AND c.workspace_id=keyword_markets.workspace_id AND c.project_id=keyword_markets.project_id AND c.supplier='dataforseo'))));
CREATE POLICY keyword_task_read ON keyword_tasks FOR SELECT TO pedicule_runtime
 USING (pedicule.in_project(workspace_id,project_id) AND EXISTS (SELECT FROM projects p WHERE p.id=keyword_tasks.project_id AND p.workspace_id=keyword_tasks.workspace_id));
CREATE POLICY keyword_task_owner ON keyword_tasks FOR ALL TO pedicule_runtime
 USING (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id))
 WITH CHECK (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id)
 AND EXISTS (SELECT FROM provider_connections c WHERE c.id=connection_id
 AND c.workspace_id=keyword_tasks.workspace_id AND c.project_id=keyword_tasks.project_id AND c.supplier='dataforseo'));
--> statement-breakpoint
CREATE FUNCTION pedicule.keyword_due(target uuid)
RETURNS TABLE ("workspaceId" uuid,"projectId" uuid,"actorId" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT due.workspace_id,due.project_id,w.owner_id FROM (
    SELECT workspace_id,project_id FROM public.keyword_markets WHERE enabled AND next_at<=now()
    UNION SELECT workspace_id,project_id FROM public.keyword_tasks WHERE next_at<=now()
  ) due JOIN public.workspaces w ON w.id=due.workspace_id
  WHERE target IS NULL OR due.project_id=target
$$;
REVOKE ALL ON FUNCTION pedicule.keyword_due(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.keyword_due(uuid) TO pedicule_runtime;
