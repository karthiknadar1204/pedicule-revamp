CREATE TABLE "site_inventories" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"url" text NOT NULL,
	"exclusions" jsonb NOT NULL,
	"status" text DEFAULT 'idle' NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"next_at" timestamp with time zone DEFAULT now(),
	"attempts" integer DEFAULT 0 NOT NULL,
	"delivery" uuid,
	"checkpoint" integer DEFAULT 0 NOT NULL,
	"reading" jsonb,
	"error" text,
	"notes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"skipped" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"snapshot" jsonb,
	"screenshot" text,
	"profile" jsonb,
	"profile_locked" boolean DEFAULT false NOT NULL,
	"profile_status" text DEFAULT 'idle' NOT NULL,
	"profile_error" text,
	"profile_job" jsonb,
	"profile_attempts" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "site_inventories_workspace_id_project_id_pk" PRIMARY KEY("workspace_id","project_id"),
	CONSTRAINT "inventory_state" CHECK (status in ('idle','queued','running','completed','failed','cancelled') and attempts>=0 and checkpoint>=0 and profile_attempts>=0
 and profile_status in ('idle','queued','running','failed','completed','unavailable','uncertain')
 and (not profile_locked or profile is not null)
 and (status <> 'completed' or snapshot is not null)
 and (profile_status <> 'uncertain' or profile_job is not null))
);
--> statement-breakpoint
ALTER TABLE "site_inventories" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "site_inventories" ADD CONSTRAINT "site_inventories_workspace_id_project_id_site_profiles_workspace_id_project_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."site_profiles"("workspace_id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "site_inventory_due" ON "site_inventories" USING btree ("next_at");
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON site_inventories TO pedicule_runtime;
CREATE POLICY inventory_read ON site_inventories FOR SELECT TO pedicule_runtime
 USING (pedicule.in_project(workspace_id,project_id) AND EXISTS
  (SELECT FROM site_profiles s WHERE s.workspace_id=site_inventories.workspace_id
   AND s.project_id=site_inventories.project_id AND pedicule.host_verified(s.workspace_id,s.project_id,s.hostname)));
CREATE POLICY inventory_write ON site_inventories FOR ALL TO pedicule_runtime
 USING (pedicule.in_project(workspace_id,project_id) AND pedicule.manages_site(workspace_id,project_id)
  AND EXISTS (SELECT FROM site_profiles s WHERE s.workspace_id=site_inventories.workspace_id
    AND s.project_id=site_inventories.project_id AND pedicule.host_verified(s.workspace_id,s.project_id,s.hostname)));
--> statement-breakpoint
CREATE FUNCTION pedicule.inventory_targets(w uuid,p uuid)
RETURNS TABLE ("workspaceId" uuid, "projectId" uuid, "ownerId" text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT s.workspace_id,s.project_id,a.owner_id
 FROM public.site_profiles s JOIN public.workspaces a ON a.id=s.workspace_id
 LEFT JOIN public.site_inventories i ON i.workspace_id=s.workspace_id AND i.project_id=s.project_id
 WHERE ((w IS NULL AND p IS NULL AND (i.id IS NULL OR i.next_at<=now() OR s.url<>i.url OR s.exclusions<>i.exclusions))
      OR (s.workspace_id=w AND s.project_id=p))
   AND pedicule.current_proof(s.workspace_id,s.project_id,s.hostname)
 ORDER BY i.next_at ASC NULLS FIRST,s.workspace_id,s.project_id LIMIT 100
$$;
REVOKE ALL ON FUNCTION pedicule.inventory_targets(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pedicule.inventory_targets(uuid,uuid) TO pedicule_runtime;
