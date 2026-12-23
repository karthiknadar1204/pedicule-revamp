CREATE TABLE "actions" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"proposal_id" uuid NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'accepted' NOT NULL,
	"accepted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"accepted_by" text NOT NULL,
	"owner_id" text NOT NULL,
	"owner_name" text NOT NULL,
	"due_date" date,
	"plan" jsonb NOT NULL,
	"inspection" jsonb,
	CONSTRAINT "action_scope" UNIQUE("workspace_id","project_id","id"),
	CONSTRAINT "action_state" CHECK ("actions"."revision">0 and "actions"."status" in ('accepted','verified','tracking','paused','closed','returned'))
);
--> statement-breakpoint
ALTER TABLE "actions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "deployments" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"action_id" uuid NOT NULL,
	"url" text NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	"verified_at" timestamp with time zone NOT NULL,
	"after_id" uuid NOT NULL,
	"proof" jsonb NOT NULL,
	"baseline" jsonb NOT NULL,
	CONSTRAINT "deployment_scope" UNIQUE("workspace_id","project_id","id"),
	CONSTRAINT "deployment_version" UNIQUE("action_id","after_id"),
	CONSTRAINT "deployment_time" UNIQUE("action_id","published_at"),
	CONSTRAINT "deployment_timing" CHECK ("deployments"."verified_at">="deployments"."published_at")
);
--> statement-breakpoint
ALTER TABLE "deployments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "experiments" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"deployment_id" uuid NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "experiments_deployment_id_unique" UNIQUE("deployment_id"),
	CONSTRAINT "experiment_scope" UNIQUE("workspace_id","project_id","id")
);
--> statement-breakpoint
ALTER TABLE "experiments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "outcome_readings" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"experiment_id" uuid NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "outcome_readings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "proposals" DROP CONSTRAINT "proposal_status";--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_workspace_id_project_id_proposal_id_proposals_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","proposal_id") REFERENCES "public"."proposals"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deployments" ADD CONSTRAINT "deployments_workspace_id_project_id_action_id_actions_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","action_id") REFERENCES "public"."actions"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experiments" ADD CONSTRAINT "experiments_workspace_id_project_id_deployment_id_deployments_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","deployment_id") REFERENCES "public"."deployments"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outcome_readings" ADD CONSTRAINT "outcome_readings_workspace_id_project_id_experiment_id_experiments_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","experiment_id") REFERENCES "public"."experiments"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "accepted_proposal" ON "actions" USING btree ("proposal_id") WHERE status<>'returned';--> statement-breakpoint
CREATE INDEX "reading_history" ON "outcome_readings" USING btree ("experiment_id","observed_at");--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposal_status" CHECK ("proposals"."revision">0 and "proposals"."status" in ('open','dismissed','duplicate','reopened','accepted') and ("proposals"."status"='duplicate')=("proposals"."duplicate_of" is not null) and "proposals"."duplicate_of"<>"proposals"."id");
--> statement-breakpoint
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['actions','deployments','experiments','outcome_readings'] LOOP
    EXECUTE format('CREATE POLICY read_actions ON public.%I FOR SELECT TO pedicule_runtime
      USING (pedicule.assigned(workspace_id,project_id))',relation);
    EXECUTE format('CREATE POLICY manage_actions ON public.%I TO pedicule_runtime
      USING (pedicule.assigned(workspace_id,project_id) AND pedicule.role_for(workspace_id) IN (''owner'',''admin'',''editor''))',relation);
    EXECUTE format('CREATE POLICY measure_actions ON public.%I FOR SELECT TO pedicule_worker
      USING (pedicule.detecting(workspace_id,project_id))',relation);
  END LOOP;
END $$;
--> statement-breakpoint
CREATE POLICY record_outcome ON outcome_readings FOR INSERT TO pedicule_worker
  WITH CHECK (pedicule.detecting(workspace_id,project_id));
--> statement-breakpoint
GRANT SELECT ON actions,deployments,experiments,outcome_readings TO pedicule_runtime,pedicule_worker;
--> statement-breakpoint
GRANT INSERT ON actions,deployments,experiments TO pedicule_runtime;
--> statement-breakpoint
GRANT INSERT ON outcome_readings TO pedicule_runtime,pedicule_worker;
--> statement-breakpoint
GRANT UPDATE(owner_id,owner_name,due_date,status,inspection,revision) ON actions TO pedicule_runtime;
--> statement-breakpoint
GRANT UPDATE(ended_at) ON experiments TO pedicule_runtime;
--> statement-breakpoint
CREATE FUNCTION pedicule.action_owners(w uuid,p uuid) RETURNS TABLE(id text,name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT u.id, u.name FROM public."user" u
  JOIN (
    SELECT owner_id AS person FROM public.workspaces WHERE id=w
    UNION ALL
    SELECT a.user_id FROM public.project_access a JOIN public.workspace_members m USING(workspace_id,user_id)
      WHERE (a.workspace_id,a.project_id)=(w,p) AND m.role IN ('admin','editor')
  ) eligible ON eligible.person=u.id
  WHERE pedicule.assigned(w,p) AND pedicule.role_for(w) IN ('owner','admin','editor')
    AND EXISTS (SELECT FROM public.projects WHERE workspace_id=w AND id=p)
  ORDER BY u.name,u.id
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.action_owners(uuid,uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.action_owners(uuid,uuid) TO pedicule_runtime;
