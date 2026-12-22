CREATE TABLE "billable_attempts" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"hold_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"work_id" uuid NOT NULL,
	"slot" integer NOT NULL,
	"attempt" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_slot_attempt" UNIQUE("work_id","slot","attempt")
);
--> statement-breakpoint
ALTER TABLE "billable_attempts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "spend_budgets" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"funding" text NOT NULL,
	"limit_micros" bigint NOT NULL,
	"limit_units" integer NOT NULL,
	"period" text NOT NULL,
	CONSTRAINT "spend_budgets_workspace_id_project_id_period_funding_pk" PRIMARY KEY("workspace_id","project_id","period","funding"),
	CONSTRAINT "budget_bounds" CHECK (funding in ('trial','managed','customer') and limit_micros between 0 and 10000000000 and limit_units between 0 and 100000)
);
--> statement-breakpoint
ALTER TABLE "spend_budgets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "provider_connections" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text NOT NULL,
	"supplier" text NOT NULL,
	"masked" text NOT NULL,
	"version" integer NOT NULL,
	"sealed" text,
	"status" text NOT NULL,
	"verified_models" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credential_status" CHECK (status in ('unverified','verified','revoked') and (status='revoked')=(sealed is null) and version>0)
);
--> statement-breakpoint
ALTER TABLE "provider_connections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "funding_entitlements" (
	"workspace_id" uuid NOT NULL,
	"funding" text NOT NULL,
	"limit_micros" bigint NOT NULL,
	"limit_units" integer NOT NULL,
	"enabled" boolean NOT NULL,
	CONSTRAINT "funding_entitlements_workspace_id_funding_pk" PRIMARY KEY("workspace_id","funding"),
	CONSTRAINT "entitlement_bounds" CHECK (funding in ('trial','managed','customer') and limit_micros between 0 and 10000000000 and limit_units between 0 and 100000)
);
--> statement-breakpoint
ALTER TABLE "funding_entitlements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "spend_holds" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quote_id" uuid NOT NULL,
	"owner_id" text NOT NULL,
	"request_key" uuid NOT NULL,
	"fingerprint" text NOT NULL,
	"period" text NOT NULL,
	"funding" text NOT NULL,
	"status" text NOT NULL,
	"amount_micros" bigint NOT NULL,
	"units" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "spend_holds_quote_id_unique" UNIQUE("quote_id"),
	CONSTRAINT "request_scope" UNIQUE("workspace_id","project_id","request_key"),
	CONSTRAINT "hold_scope" UNIQUE("workspace_id","project_id","id"),
	CONSTRAINT "spend_hold_state" CHECK (status in ('reserved','running','released','settled') and amount_micros>=0 and units>0)
);
--> statement-breakpoint
ALTER TABLE "spend_holds" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "target_markets" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"target_id" text NOT NULL,
	"market" text NOT NULL,
	CONSTRAINT "target_markets_workspace_id_project_id_target_id_market_pk" PRIMARY KEY("workspace_id","project_id","target_id","market")
);
--> statement-breakpoint
ALTER TABLE "target_markets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "price_versions" (
	"id" text PRIMARY KEY NOT NULL,
	"target_id" text NOT NULL,
	"rates" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "price_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "provider_outbox" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"work_id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "provider_outbox" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "provider_work" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"hold_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"target_id" text NOT NULL,
	"market" text NOT NULL,
	"quantity" integer NOT NULL,
	"attempt_micros" bigint NOT NULL,
	CONSTRAINT "one_market_batch" UNIQUE("hold_id","target_id","market"),
	CONSTRAINT "work_scope" UNIQUE("workspace_id","project_id","id")
);
--> statement-breakpoint
ALTER TABLE "provider_work" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "spend_quotes" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"set_id" uuid NOT NULL,
	"creator_id" text NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "quote_scope" UNIQUE("workspace_id","project_id","id")
);
--> statement-breakpoint
ALTER TABLE "spend_quotes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "usage_events" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"hold_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"attempt_id" uuid,
	"supplier" text NOT NULL,
	"account" text NOT NULL,
	"receipt" text NOT NULL,
	"amount_micros" bigint NOT NULL,
	"units" integer NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"adjustment_for" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usage_events_attempt_id_unique" UNIQUE("attempt_id"),
	CONSTRAINT "supplier_charge" UNIQUE("supplier","account","receipt"),
	CONSTRAINT "event_amount" CHECK (currency='USD' and units in (0,1) and ((attempt_id is not null and adjustment_for is null and amount_micros >= 0) or (attempt_id is null and adjustment_for is not null and units=0)))
);
--> statement-breakpoint
ALTER TABLE "usage_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "billable_attempts" ADD CONSTRAINT "billable_attempts_workspace_id_project_id_work_id_provider_work_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","work_id") REFERENCES "public"."provider_work"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billable_attempts" ADD CONSTRAINT "billable_attempts_workspace_id_project_id_hold_id_spend_holds_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","hold_id") REFERENCES "public"."spend_holds"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spend_budgets" ADD CONSTRAINT "spend_budgets_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD CONSTRAINT "provider_connections_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "funding_entitlements" ADD CONSTRAINT "funding_entitlements_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spend_holds" ADD CONSTRAINT "spend_holds_workspace_id_project_id_quote_id_spend_quotes_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","quote_id") REFERENCES "public"."spend_quotes"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "target_markets" ADD CONSTRAINT "target_markets_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_outbox" ADD CONSTRAINT "provider_outbox_workspace_id_project_id_work_id_provider_work_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","work_id") REFERENCES "public"."provider_work"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_work" ADD CONSTRAINT "provider_work_workspace_id_project_id_hold_id_spend_holds_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","hold_id") REFERENCES "public"."spend_holds"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spend_quotes" ADD CONSTRAINT "spend_quotes_workspace_id_project_id_set_id_prompt_sets_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","set_id") REFERENCES "public"."prompt_sets"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_events" ADD CONSTRAINT "usage_events_attempt_id_billable_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."billable_attempts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_events" ADD CONSTRAINT "usage_events_workspace_id_project_id_hold_id_spend_holds_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","hold_id") REFERENCES "public"."spend_holds"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "provider_project" ON "provider_connections" USING btree ("workspace_id","project_id");--> statement-breakpoint
CREATE INDEX "period_charges" ON "spend_holds" USING btree ("workspace_id","period","funding");--> statement-breakpoint
CREATE INDEX "hold_usage" ON "usage_events" USING btree ("hold_id");
--> statement-breakpoint
INSERT INTO price_versions(id,target_id,rates) VALUES
 ('nano-2026-03-17-v1','nano','{"currency":"USD","input":200000,"output":1250000,"search":0,"observation":0,"judgment":5000,"rendering":1000}'),
 ('mini-2026-03-17-v1','mini','{"currency":"USD","input":750000,"output":4500000,"search":0,"observation":0,"judgment":5000,"rendering":1000}');
--> statement-breakpoint
CREATE POLICY price_catalog ON price_versions FOR SELECT TO pedicule_runtime USING (true);
--> statement-breakpoint
CREATE POLICY target_access ON target_markets FOR SELECT TO pedicule_runtime USING (pedicule.assigned(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY edit_targets ON target_markets TO pedicule_runtime USING (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY manage_connections ON provider_connections TO pedicule_runtime USING (pedicule.manages_site(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY funding_access ON funding_entitlements FOR SELECT TO pedicule_runtime USING (pedicule.owns(workspace_id));
--> statement-breakpoint
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'spend_budgets','spend_quotes','spend_holds','provider_work','provider_outbox','billable_attempts','usage_events'
  ] LOOP
    EXECUTE format('CREATE POLICY owner_funding ON %I TO pedicule_runtime
      USING (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id))',relation);
  END LOOP;
END $$;
--> statement-breakpoint
GRANT SELECT ON price_versions,funding_entitlements TO pedicule_runtime;
--> statement-breakpoint
GRANT SELECT,INSERT,DELETE ON target_markets,provider_outbox TO pedicule_runtime;
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE ON provider_connections,spend_budgets TO pedicule_runtime;
--> statement-breakpoint
GRANT SELECT,INSERT ON spend_quotes,spend_holds,provider_work,billable_attempts,usage_events TO pedicule_runtime;
--> statement-breakpoint
GRANT UPDATE(status) ON spend_holds TO pedicule_runtime;
--> statement-breakpoint
CREATE FUNCTION pedicule.initialize_funding() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  INSERT INTO public.funding_entitlements(workspace_id,funding,limit_micros,limit_units,enabled) VALUES
    (NEW.id,'trial',1000000,100,true),
    (NEW.id,'managed',0,0,false),
    (NEW.id,'customer',10000000000,100000,true);
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.initialize_funding() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER enable_funding AFTER INSERT ON workspaces FOR EACH ROW EXECUTE FUNCTION pedicule.initialize_funding();
--> statement-breakpoint
INSERT INTO funding_entitlements(workspace_id,funding,limit_micros,limit_units,enabled)
  SELECT w.id,d.* FROM workspaces w CROSS JOIN (VALUES
    ('trial',1000000,100,true),('managed',0,0,false),('customer',10000000000,100000,true)
  ) d;
--> statement-breakpoint
CREATE FUNCTION pedicule.lock_entitlement(w uuid,f text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NOT pedicule.owns(w) THEN RAISE insufficient_privilege; END IF;
  PERFORM FROM public.funding_entitlements WHERE workspace_id=w AND funding=f FOR UPDATE;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.lock_entitlement(uuid,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.lock_entitlement(uuid,text) TO pedicule_runtime;
--> statement-breakpoint
CREATE FUNCTION pedicule.connection_granted(w uuid,p uuid,holder text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  SELECT pedicule.manages_site(w,p) AND (
    EXISTS (SELECT FROM public.workspaces WHERE id=w AND owner_id=holder) OR
    EXISTS (SELECT FROM public.workspace_members m JOIN public.project_access a
      ON m.user_id=a.user_id AND m.workspace_id=a.workspace_id
      WHERE m.workspace_id=w AND m.user_id=holder AND m.role='admin' AND a.project_id=p)
  )
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.connection_granted(uuid,uuid,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pedicule.connection_granted(uuid,uuid,text) TO pedicule_runtime;
--> statement-breakpoint
CREATE FUNCTION pedicule.invalidate_connection() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  WITH released AS (
    UPDATE public.spend_holds h SET status='released'
    FROM public.spend_quotes q WHERE h.quote_id=q.id AND h.workspace_id=OLD.workspace_id
      AND h.project_id=OLD.project_id AND h.status='reserved'
      AND q.data->'plan'->>'connectionId'=OLD.id::text
    RETURNING h.id
  )
  DELETE FROM public.provider_outbox o USING public.provider_work w,released r
    WHERE w.hold_id=r.id AND o.work_id=w.id;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION pedicule.invalidate_connection() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER revoke_holds AFTER UPDATE ON provider_connections FOR EACH ROW
  WHEN (OLD.version<>NEW.version OR NEW.status<>'verified' OR OLD.verified_models<>NEW.verified_models)
  EXECUTE FUNCTION pedicule.invalidate_connection();
