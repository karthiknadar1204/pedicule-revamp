CREATE TABLE "assessment_approvals" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"actor_name" text NOT NULL,
	"funding" text NOT NULL,
	"mode" text NOT NULL,
	"quantity" integer NOT NULL,
	"unit_micros" integer NOT NULL,
	"signature" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"stopped_at" timestamp with time zone,
	CONSTRAINT "assessment_approvals_workspace_id_project_id_id_pk" PRIMARY KEY("workspace_id","project_id","id"),
	CONSTRAINT "assessment_approval_limits" CHECK (mode in ('saved','future') and quantity between 1 and 1000 and unit_micros>0 and funding in ('trial','customer','managed'))
);
--> statement-breakpoint
ALTER TABLE "assessment_approvals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "assessment_jobs" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"approval_id" uuid NOT NULL,
	"answer_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"error" text
);
--> statement-breakpoint
ALTER TABLE "assessment_jobs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "assessment_approvals" ADD CONSTRAINT "assessment_scope" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_jobs" ADD CONSTRAINT "assessment_approval" FOREIGN KEY ("workspace_id","project_id","approval_id") REFERENCES "public"."assessment_approvals"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_jobs" ADD CONSTRAINT "assessment_revision" FOREIGN KEY ("workspace_id","project_id","answer_id","revision") REFERENCES "public"."analysis_versions"("workspace_id","project_id","answer_id","revision") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "active_assessment_approval" ON "assessment_approvals" USING btree ("workspace_id","project_id","funding") WHERE mode='future' AND stopped_at IS NULL;--> statement-breakpoint
CREATE INDEX "assessment_dispatch" ON "assessment_jobs" USING btree ("created_at") WHERE finished_at is null;--> statement-breakpoint
CREATE INDEX "assessment_history" ON "assessment_jobs" USING btree ("workspace_id","project_id","approval_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pending_assessment" ON "assessment_jobs" USING btree ("answer_id") WHERE finished_at is null;
--> statement-breakpoint
CREATE POLICY assessment_owner ON assessment_approvals TO pedicule_runtime
 USING (pedicule.in_project(workspace_id,project_id) AND pedicule.owns(workspace_id))
 WITH CHECK (pedicule.in_project(workspace_id,project_id) AND pedicule.owns(workspace_id) AND actor_id=pedicule.actor());
--> statement-breakpoint
CREATE POLICY assessment_job_owner ON assessment_jobs TO pedicule_runtime
 USING (pedicule.in_project(workspace_id,project_id) AND pedicule.owns(workspace_id));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE(stopped_at) ON assessment_approvals TO pedicule_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE(finished_at,error) ON assessment_jobs TO pedicule_runtime;
--> statement-breakpoint
CREATE FUNCTION pedicule.schedule_assessment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE approval public.assessment_approvals;
BEGIN
 SELECT g.* INTO approval FROM public.assessment_approvals g
 JOIN public.answers a ON a.id=NEW.answer_id
 JOIN public.checks c ON c.id=a.check_id AND c.workspace_id=g.workspace_id AND c.project_id=g.project_id
 JOIN public.workspaces w ON w.id=g.workspace_id AND w.owner_id=g.actor_id
 WHERE g.workspace_id=NEW.workspace_id AND g.project_id=NEW.project_id AND g.mode='future'
   AND g.stopped_at IS NULL AND c.created_at>=g.created_at AND c.input->>'funding'=g.funding
   AND (g.funding<>'customer' OR c.input#>>'{route,supplier}'='openai')
   AND c.input->>'purpose'='measurement'
 FOR UPDATE OF g;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF (SELECT count(*) FROM public.assessment_jobs j WHERE j.workspace_id=approval.workspace_id
   AND j.project_id=approval.project_id AND j.approval_id=approval.id) < approval.quantity THEN
   INSERT INTO public.assessment_jobs(workspace_id,project_id,approval_id,answer_id,revision)
   VALUES(NEW.workspace_id,NEW.project_id,approval.id,NEW.answer_id,NEW.revision) ON CONFLICT DO NOTHING;
 END IF;
 RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER auto_assessment AFTER INSERT ON entity_mentions FOR EACH ROW
 WHEN (NEW.revision=1 AND NEW.data->>'review' IS NULL AND NEW.data->>'kind'<>'domain')
 EXECUTE FUNCTION pedicule.schedule_assessment();
--> statement-breakpoint
CREATE FUNCTION pedicule.due_assessments() RETURNS TABLE(
  "workspaceId" uuid, "projectId" uuid, "actorId" text, "id" uuid
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT j.workspace_id,j.project_id,g.actor_id,j.id
 FROM public.assessment_jobs j JOIN public.assessment_approvals g
 ON (g.workspace_id,g.project_id,g.id)=(j.workspace_id,j.project_id,j.approval_id)
 JOIN public.workspaces w ON w.id=j.workspace_id AND w.owner_id=g.actor_id
 JOIN public.analysis_versions v ON v.answer_id=j.answer_id AND v.revision=j.revision
 WHERE pedicule.actor() IS NULL AND g.stopped_at IS NULL AND j.finished_at IS NULL AND v.status<>'queued'
 ORDER BY j.created_at,j.id LIMIT 16
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.stop_assessments() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 UPDATE public.assessment_approvals SET stopped_at=clock_timestamp() WHERE workspace_id=NEW.id AND stopped_at IS NULL;
 UPDATE public.assessment_jobs SET finished_at=clock_timestamp(),error='OWNER_CHANGED' WHERE workspace_id=NEW.id AND finished_at IS NULL;
 RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER stop_assessments_on_transfer AFTER UPDATE OF owner_id ON workspaces FOR EACH ROW
 WHEN (OLD.owner_id IS DISTINCT FROM NEW.owner_id) EXECUTE FUNCTION pedicule.stop_assessments();
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.schedule_assessment(),pedicule.due_assessments(),pedicule.stop_assessments() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.due_assessments() TO pedicule_runtime;
