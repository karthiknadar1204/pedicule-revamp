CREATE TABLE "agent_activity" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"grant_id" uuid NOT NULL,
	"operation" text NOT NULL,
	"status" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"grant_id" uuid NOT NULL,
	"quote_id" uuid NOT NULL,
	"input" jsonb NOT NULL,
	"decision" text,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "agent_quote" UNIQUE("grant_id","quote_id")
);
--> statement-breakpoint
CREATE TABLE "agent_clients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"redirects" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"owner_id" text NOT NULL,
	"resource" text NOT NULL,
	"scopes" text[] NOT NULL,
	"code_digest" text,
	"challenge" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"access_digest" text,
	"refresh_digest" text,
	"access_expires_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "agent_grants_code_digest_unique" UNIQUE("code_digest"),
	CONSTRAINT "agent_grants_access_digest_unique" UNIQUE("access_digest"),
	CONSTRAINT "agent_grants_refresh_digest_unique" UNIQUE("refresh_digest")
);
--> statement-breakpoint
CREATE TABLE "agent_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"resource" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"challenge" text NOT NULL,
	"state" text NOT NULL,
	"scopes" text[] NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_activity" ADD CONSTRAINT "agent_activity_grant_id_agent_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."agent_grants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_approvals" ADD CONSTRAINT "agent_approvals_grant_id_agent_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."agent_grants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_grants" ADD CONSTRAINT "agent_grants_client_id_agent_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."agent_clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_grants" ADD CONSTRAINT "agent_grants_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_grants" ADD CONSTRAINT "agent_grants_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_requests" ADD CONSTRAINT "agent_requests_client_id_agent_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."agent_clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_events" ON "agent_activity" USING btree ("grant_id","created_at");--> statement-breakpoint
CREATE INDEX "agent_project" ON "agent_grants" USING btree ("workspace_id","project_id","created_at");
--> statement-breakpoint
GRANT SELECT, INSERT ON agent_clients, agent_requests, agent_grants, agent_activity, agent_approvals TO pedicule_runtime;
GRANT DELETE ON agent_requests TO pedicule_runtime;
GRANT UPDATE (decision) ON agent_approvals TO pedicule_runtime;
GRANT UPDATE (code_digest, access_digest, refresh_digest, access_expires_at, scopes, last_used_at, revoked_at) ON agent_grants TO pedicule_runtime;
CREATE FUNCTION pedicule.revoke_transferred_agents() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,public AS $$
BEGIN
  UPDATE public.agent_grants SET revoked_at=now()
  WHERE workspace_id=NEW.id AND owner_id=OLD.owner_id AND revoked_at IS NULL;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION pedicule.revoke_transferred_agents() FROM PUBLIC;
CREATE TRIGGER retire_agent_access AFTER UPDATE OF owner_id ON workspaces
FOR EACH ROW WHEN (OLD.owner_id IS DISTINCT FROM NEW.owner_id)
EXECUTE FUNCTION pedicule.revoke_transferred_agents();
