CREATE TABLE "content_ideas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"site" text NOT NULL,
	"run_id" uuid,
	"keyword" text NOT NULL,
	"title" text NOT NULL,
	"source" text NOT NULL,
	"status" text NOT NULL,
	"reason" text,
	"rationale" text,
	"volume" integer,
	"difficulty" double precision,
	"fit" double precision,
	"intent" text,
	"cluster" text,
	"rank" integer,
	"position" integer,
	"verification" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	CONSTRAINT "content_source" CHECK (source in ('owner','agent','search','discovery')),
	CONSTRAINT "content_status" CHECK (status in ('checking','failed','approved','pending','scheduled','parked','rejected','review','published') and (status<>'scheduled' or started_at is not null))
);
--> statement-breakpoint
ALTER TABLE "site_profiles" ADD COLUMN "content" jsonb;--> statement-breakpoint
ALTER TABLE "site_profiles" ADD COLUMN "content_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "content_ideas" ADD CONSTRAINT "content_ideas_run_id_research_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."research_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_ideas" ADD CONSTRAINT "content_ideas_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "content_inventory" ON "content_ideas" USING btree ("workspace_id","project_id","site","status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "content_topic" ON "content_ideas" USING btree ("workspace_id","project_id","site","keyword") WHERE status not in ('rejected','failed');--> statement-breakpoint
CREATE UNIQUE INDEX "content_slot" ON "content_ideas" USING btree ("workspace_id","project_id","site") WHERE status='scheduled';--> statement-breakpoint
CREATE INDEX "content_due" ON "site_profiles" USING btree ("content_at") WHERE content_at is not null;
--> statement-breakpoint
INSERT INTO content_ideas(workspace_id,project_id,site,run_id,keyword,title,source,status,rationale,volume,difficulty,fit,intent,cluster,rank,created_at,changed_at)
SELECT r.workspace_id,r.project_id,r.input#>>'{profile,url}',r.id,c->>'keyword',
  upper(left(c->>'keyword',1))||substr(c->>'keyword',2),c->>'source',c->>'status',c->>'reason',
  (c->>'volume')::integer,(c->>'difficulty')::float,(c->>'fit')::float,c->>'intent',c->>'cluster',
  (c->>'rank')::integer,r.created_at,coalesce(r.finished_at,r.created_at)
FROM research_runs r CROSS JOIN LATERAL jsonb_array_elements(r.result->'candidates') c
WHERE r.request->>'shadow'='false' AND r.status IN ('completed','failed','skipped')
AND (c->>'status' IN ('approved','pending') OR (c->>'status'='rejected' AND c->>'source'='discovery'))
ORDER BY r.created_at,r.id ON CONFLICT DO NOTHING;
--> statement-breakpoint
ALTER TABLE content_ideas ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE(status,reason,volume,difficulty,fit,intent,position,verification,changed_at,started_at) ON content_ideas TO pedicule_runtime;
CREATE POLICY content_read ON content_ideas FOR SELECT TO pedicule_runtime
 USING (pedicule.in_project(workspace_id,project_id) AND pedicule.assigned(workspace_id,project_id));
CREATE POLICY content_owner ON content_ideas TO pedicule_runtime
 USING (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id))
 WITH CHECK (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id));
--> statement-breakpoint
CREATE FUNCTION pedicule.content_due(target uuid)
RETURNS TABLE ("workspaceId" uuid,"projectId" uuid,"actorId" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT s.workspace_id,s.project_id,w.owner_id
  FROM public.site_profiles s JOIN public.workspaces w ON w.id=s.workspace_id
  WHERE s.content_at<=now() AND (target IS NULL OR s.project_id=target)
  ORDER BY s.content_at LIMIT 500
$$;
REVOKE ALL ON FUNCTION pedicule.content_due(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.content_due(uuid) TO pedicule_runtime;
