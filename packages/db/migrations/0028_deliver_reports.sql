CREATE TABLE "slack_installations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"team_id" text NOT NULL,
	"team_name" text NOT NULL,
	"sealed" text NOT NULL,
	CONSTRAINT "slack_project" UNIQUE("workspace_id","project_id")
);
--> statement-breakpoint
ALTER TABLE "slack_installations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "alert_events" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"detail" text NOT NULL,
	"drop" real,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "alert_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "deliveries" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"key" text NOT NULL,
	"channel" text NOT NULL,
	"subject" text NOT NULL,
	"report_id" uuid,
	"body" text NOT NULL,
	"alert_ids" uuid[] NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"reason" text,
	"external_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"due_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "delivery_once" UNIQUE("workspace_id","project_id","user_id","channel","key"),
	CONSTRAINT "delivery_external" UNIQUE("channel","external_id"),
	CONSTRAINT "delivery_status" CHECK ("deliveries"."status" in ('pending','sending','sent','delivered','failed','uncertain','bounced','suppressed'))
);
--> statement-breakpoint
ALTER TABLE "deliveries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "report_editions" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"stamp" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "edition_revision" UNIQUE("workspace_id","project_id","group_id","revision")
);
--> statement-breakpoint
ALTER TABLE "report_editions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "report_queue" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"due_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_queue_workspace_id_project_id_pk" PRIMARY KEY("workspace_id","project_id")
);
--> statement-breakpoint
ALTER TABLE "report_queue" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid,
	"user_id" text NOT NULL,
	"settings" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscription_preference" UNIQUE("workspace_id","user_id","project_id")
);
--> statement-breakpoint
ALTER TABLE "subscriptions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "slack_installations" ADD CONSTRAINT "slack_installations_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_events" ADD CONSTRAINT "alert_events_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_editions" ADD CONSTRAINT "report_editions_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_queue" ADD CONSTRAINT "report_queue_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "alert_active" ON "alert_events" USING btree ("workspace_id","project_id","key") WHERE resolved_at is null;--> statement-breakpoint
CREATE INDEX "alert_history" ON "alert_events" USING btree ("workspace_id","project_id","created_at");--> statement-breakpoint
CREATE INDEX "delivery_pending" ON "deliveries" USING btree ("due_at") WHERE status in ('pending','sending');--> statement-breakpoint
CREATE INDEX "edition_history" ON "report_editions" USING btree ("workspace_id","project_id","created_at");--> statement-breakpoint
CREATE INDEX "report_queue_due" ON "report_queue" USING btree ("due_at");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_subscription" ON "subscriptions" USING btree ("workspace_id","user_id") WHERE project_id is null;
--> statement-breakpoint
CREATE POLICY slack_status ON slack_installations FOR SELECT TO pedicule_runtime
  USING (pedicule.assigned(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY slack_manage ON slack_installations TO pedicule_runtime
  USING (pedicule.assigned(workspace_id,project_id) AND pedicule.role_for(workspace_id) IN ('owner','admin'));
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON slack_installations TO pedicule_runtime;
--> statement-breakpoint
CREATE POLICY own_subscription ON subscriptions TO pedicule_runtime
  USING (user_id=pedicule.actor() AND pedicule.in_workspace(workspace_id)
    AND pedicule.role_for(workspace_id) IS NOT NULL AND (project_id IS NULL OR pedicule.assigned(workspace_id,project_id)));
--> statement-breakpoint
CREATE POLICY subscribed_recipients ON subscriptions FOR SELECT TO pedicule_runtime
  USING (pedicule.owns(workspace_id) AND (project_id IS NULL OR pedicule.in_project(workspace_id,project_id)));
--> statement-breakpoint
CREATE POLICY report_access ON report_editions FOR SELECT TO pedicule_runtime
  USING (pedicule.assigned(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY report_create ON report_editions FOR INSERT TO pedicule_runtime
  WITH CHECK (pedicule.assigned(workspace_id,project_id) AND pedicule.role_for(workspace_id) IN ('owner','admin','editor'));
--> statement-breakpoint
CREATE POLICY alert_access ON alert_events FOR SELECT TO pedicule_runtime
  USING (pedicule.assigned(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY alert_manage ON alert_events TO pedicule_runtime
  USING (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY queue_manage ON report_queue TO pedicule_runtime
  USING (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY own_delivery ON deliveries TO pedicule_runtime
  USING (user_id=pedicule.actor() AND pedicule.assigned(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY dispatch ON deliveries TO pedicule_runtime
  USING (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id));
--> statement-breakpoint
GRANT SELECT,INSERT,DELETE ON subscriptions,report_queue TO pedicule_runtime;
--> statement-breakpoint
GRANT UPDATE(due_at) ON report_queue TO pedicule_runtime;
--> statement-breakpoint
GRANT SELECT,INSERT ON report_editions,alert_events,deliveries TO pedicule_runtime;
--> statement-breakpoint
GRANT UPDATE(resolved_at,detail,title,"drop") ON alert_events TO pedicule_runtime;
--> statement-breakpoint
GRANT UPDATE(status,reason,due_at,sent_at,external_id) ON deliveries TO pedicule_runtime;

CREATE FUNCTION pedicule.schedule_report() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  INSERT INTO public.report_queue(workspace_id,project_id)
    SELECT NEW.workspace_id,p.id FROM public.projects p WHERE p.workspace_id=NEW.workspace_id
      AND (NEW.project_id IS NULL OR p.id=NEW.project_id)
    ON CONFLICT (workspace_id,project_id) DO UPDATE SET due_at=least(report_queue.due_at,now());
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER queue_check_report AFTER INSERT OR UPDATE OF outcome,status,capture ON checks
 FOR EACH ROW WHEN (NEW.input->>'purpose'='measurement') EXECUTE FUNCTION pedicule.schedule_report();
--> statement-breakpoint
CREATE TRIGGER queue_analysis_report AFTER INSERT OR UPDATE OF status ON analysis_versions
 FOR EACH ROW EXECUTE FUNCTION pedicule.schedule_report();
--> statement-breakpoint
CREATE TRIGGER queue_subscription AFTER INSERT ON subscriptions
 FOR EACH ROW EXECUTE FUNCTION pedicule.schedule_report();
--> statement-breakpoint
INSERT INTO report_queue(workspace_id,project_id)
 SELECT DISTINCT workspace_id,project_id FROM checks WHERE input->>'purpose'='measurement';
--> statement-breakpoint
CREATE FUNCTION pedicule.notification_work()
 RETURNS TABLE("workspaceId" uuid,"projectId" uuid,"actorId" text,"deliveryId" uuid)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT q.workspace_id,q.project_id,w.owner_id,q.id FROM (
  (SELECT workspace_id,project_id,null::uuid AS id FROM public.report_queue WHERE due_at<=now() ORDER BY due_at LIMIT 8)
  UNION ALL
  (SELECT workspace_id,project_id,id FROM public.deliveries WHERE status IN ('pending','sending') AND due_at<=now() ORDER BY due_at LIMIT 16)
 ) q JOIN public.workspaces w ON w.id=q.workspace_id
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.mail_receipt(message text,delivery uuid,result text) RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 UPDATE public.deliveries SET status=result,external_id=message,sent_at=coalesce(sent_at,now()),
    reason=CASE WHEN result='bounced' THEN 'Email bounced or was marked as spam' WHEN result='failed' THEN 'Email delivery failed' END
 WHERE channel='email' AND (external_id=message OR (external_id IS NULL AND id=delivery AND status IN ('sending','uncertain')))
   AND (status IN ('sending','uncertain','sent') OR (status='delivered' AND result='bounced'))
   AND result IN ('delivered','failed','bounced','sent')
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.schedule_report(),pedicule.notification_work(),pedicule.mail_receipt(text,uuid,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.notification_work(),pedicule.mail_receipt(text,uuid,text) TO pedicule_runtime;
