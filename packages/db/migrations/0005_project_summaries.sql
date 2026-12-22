CREATE TABLE "outbox" (
	"task_id" uuid PRIMARY KEY NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"failures" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_until" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"last_error" text
);
--> statement-breakpoint
ALTER TABLE "outbox" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "task_attempts" (
	"task_id" uuid NOT NULL,
	"claim_version" integer NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"error" text,
	CONSTRAINT "task_attempts_task_id_claim_version_pk" PRIMARY KEY("task_id","claim_version")
);
--> statement-breakpoint
ALTER TABLE "task_attempts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"requester_id" text NOT NULL,
	"request_key" uuid NOT NULL,
	"period" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"lease_until" timestamp with time zone,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error" text,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "task_request" UNIQUE("requester_id","request_key"),
	CONSTRAINT "summary_period" CHECK ("tasks"."period" in ('all','30d')),
	CONSTRAINT "task_state" CHECK ("tasks"."status" in ('queued','running','completed','cancelled','review')
    and ("tasks"."status" = 'running') = ("tasks"."lease_until" is not null)
    and ("tasks"."status" = 'completed') = ("tasks"."result" is not null)
    and ("tasks"."status" in ('completed','cancelled','review')) = ("tasks"."finished_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "tasks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "outbox" ADD CONSTRAINT "outbox_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_attempts" ADD CONSTRAINT "task_attempts_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_requester_id_user_id_fk" FOREIGN KEY ("requester_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "outbox_due_idx" ON "outbox" USING btree ("next_attempt_at");--> statement-breakpoint
CREATE INDEX "task_project_idx" ON "tasks" USING btree ("workspace_id","project_id","requester_id","created_at");--> statement-breakpoint
CREATE INDEX "task_expiry_idx" ON "tasks" USING btree ("lease_until") WHERE "tasks"."status" = 'running';
--> statement-breakpoint
GRANT SELECT, INSERT (workspace_id,project_id,requester_id,request_key,period) ON tasks TO pedicule_runtime;
--> statement-breakpoint
CREATE POLICY own_tasks ON tasks TO pedicule_runtime USING (
  requester_id = pedicule.actor() AND pedicule.assigned(workspace_id,project_id)
);
--> statement-breakpoint
CREATE FUNCTION pedicule.enqueue_summary() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO public.outbox (task_id) VALUES (NEW.id);
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER enqueue_summary AFTER INSERT ON tasks
  FOR EACH ROW EXECUTE FUNCTION pedicule.enqueue_summary();
--> statement-breakpoint
CREATE FUNCTION pedicule.summary_allowed(t public.tasks) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM public.workspaces w
    JOIN public."user" u ON u.id = t.requester_id AND u.email_verified
    WHERE w.id = t.workspace_id AND (w.owner_id = u.id OR EXISTS (
      SELECT FROM public.project_access a WHERE a.workspace_id = w.id
        AND a.project_id = t.project_id AND a.user_id = u.id
    ))
  )
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.task_scope(target uuid) RETURNS TABLE (workspace_id uuid, project_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT workspace_id, project_id FROM public.tasks t
  WHERE t.id = target AND t.requester_id = pedicule.actor()
    AND pedicule.summary_allowed(t)
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.end_attempt(t public.tasks, outcome text, reason text, summary jsonb)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ended timestamptz := clock_timestamp();
  retry_at timestamptz := ended + make_interval(secs => power(2, t.attempts));
BEGIN
  IF outcome = 'queued' AND t.attempts >= 3 THEN outcome := 'review'; END IF;
  UPDATE public.tasks SET status = outcome, result = summary, last_error = reason,
    lease_until = NULL, finished_at = CASE WHEN outcome <> 'queued' THEN ended END,
    next_attempt_at = retry_at
  WHERE id = t.id;
  UPDATE public.task_attempts SET finished_at = ended, error = reason
  WHERE task_id = t.id AND claim_version = t.attempts AND finished_at IS NULL;
  IF outcome = 'queued' THEN
    UPDATE public.outbox SET next_attempt_at = retry_at, sent_at = NULL, lease_until = NULL
      WHERE task_id = t.id;
  ELSE
    DELETE FROM public.outbox WHERE task_id = t.id;
  END IF;
END
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.cancel_task(target uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE t public.tasks%ROWTYPE;
BEGIN
  SELECT * INTO t FROM public.tasks
    WHERE id = target AND requester_id = pedicule.actor()
      AND pedicule.in_project(workspace_id,project_id) AND status IN ('queued','running')
    FOR UPDATE;
  IF FOUND AND pedicule.summary_allowed(t) THEN
    PERFORM pedicule.end_attempt(t, 'cancelled', 'cancelled', NULL);
  END IF;
END
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.lease_deliveries() RETURNS TABLE(task_id uuid, version integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE t public.tasks%ROWTYPE;
BEGIN
  FOR t IN SELECT * FROM public.tasks WHERE status = 'running' AND lease_until <= now()
    ORDER BY lease_until LIMIT 16 FOR UPDATE SKIP LOCKED
  LOOP
    PERFORM pedicule.end_attempt(t, 'queued', 'lease_expired', NULL);
  END LOOP;
  RETURN QUERY
    WITH due AS (
      SELECT o.task_id FROM public.outbox o JOIN public.tasks j ON j.id = o.task_id
      WHERE o.next_attempt_at <= now() AND (o.lease_until IS NULL OR o.lease_until <= now())
        AND j.status = 'queued' AND j.next_attempt_at <= now()
      ORDER BY o.next_attempt_at LIMIT 16 FOR UPDATE OF o SKIP LOCKED
    )
    UPDATE public.outbox o SET lease_until = now() + interval '15 seconds', version = o.version + 1
      FROM due WHERE o.task_id = due.task_id RETURNING o.task_id, o.version;
END
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.track_delivery(target uuid, delivery integer, sent boolean) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  UPDATE public.outbox SET
    lease_until = NULL,
    next_attempt_at = now() + CASE WHEN sent THEN interval '30 seconds'
      ELSE make_interval(secs => power(2, least(failures, 6))) END,
    failures = CASE WHEN sent THEN 0 ELSE failures + 1 END,
    sent_at = CASE WHEN sent THEN now() END,
    last_error = CASE WHEN NOT sent THEN 'delivery_failed' END
  WHERE task_id = target AND version = delivery AND lease_until > clock_timestamp()
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.claim_task(target uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE t public.tasks%ROWTYPE;
BEGIN
  SELECT * INTO t FROM public.tasks
    WHERE id = target AND status = 'queued' AND next_attempt_at <= now() FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF NOT pedicule.summary_allowed(t) THEN
    PERFORM pedicule.end_attempt(t, 'cancelled', 'access_revoked', NULL);
    RETURN NULL;
  END IF;
  UPDATE public.tasks SET status = 'running', attempts = attempts + 1,
    lease_until = clock_timestamp() + interval '30 seconds'
    WHERE id = target RETURNING * INTO t;
  INSERT INTO public.task_attempts (task_id, claim_version) VALUES (target, t.attempts);
  RETURN t.attempts;
END
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.finish_summary(target uuid, claim integer, failed boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  t public.tasks%ROWTYPE;
  summary jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(workspace_id::text,0))
    FROM public.tasks WHERE id = target;
  SELECT * INTO t FROM public.tasks
    WHERE id = target AND status = 'running' AND attempts = claim
    FOR UPDATE;
  IF NOT FOUND OR t.lease_until <= clock_timestamp() THEN RETURN false; END IF;
  IF NOT pedicule.summary_allowed(t) THEN
    PERFORM pedicule.end_attempt(t, 'cancelled', 'access_revoked', NULL);
    RETURN false;
  END IF;
  IF failed THEN
    PERFORM pedicule.end_attempt(t, 'queued', 'summary_failed', NULL);
    RETURN false;
  END IF;
  SELECT jsonb_build_object(
    'events', count(*),
    'renames', count(*) FILTER (WHERE action = 'project.renamed'),
    'scheduleChanges', count(*) FILTER (WHERE action IN ('schedule.enabled','schedule.disabled'))
  ) INTO summary FROM public.audit_events
    WHERE workspace_id = t.workspace_id AND project_id = t.project_id
      AND created_at <= t.created_at
      AND (t.period = 'all' OR created_at >= t.created_at - interval '30 days');
  IF t.lease_until <= clock_timestamp() THEN RETURN false; END IF;
  PERFORM pedicule.end_attempt(t, 'completed', NULL, summary);
  RETURN true;
END
$$;
--> statement-breakpoint
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA pedicule FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.task_scope(uuid), pedicule.cancel_task(uuid) TO pedicule_runtime;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.lease_deliveries(), pedicule.track_delivery(uuid,integer,boolean),
  pedicule.claim_task(uuid), pedicule.finish_summary(uuid,integer,boolean) TO pedicule_worker;
