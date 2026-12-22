CREATE TYPE "public"."member_role" AS ENUM('admin', 'editor', 'viewer');--> statement-breakpoint
CREATE TABLE "audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid,
	"actor_id" text,
	"actor_name" text NOT NULL,
	"action" text NOT NULL,
	"subject" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "invitation_projects" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"invitation_id" uuid NOT NULL,
	CONSTRAINT "invitation_projects_workspace_id_invitation_id_project_id_pk" PRIMARY KEY("workspace_id","invitation_id","project_id")
);
--> statement-breakpoint
ALTER TABLE "invitation_projects" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "invitations" (
	"workspace_id" uuid NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"role" "member_role" NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone DEFAULT now()+interval '7 days' NOT NULL,
	CONSTRAINT "invitations_workspace_id_id_pk" PRIMARY KEY("workspace_id","id"),
	CONSTRAINT "invitations_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "invitations_workspace_id_email_unique" UNIQUE("workspace_id","email")
);
--> statement-breakpoint
ALTER TABLE "invitations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "workspace_members" (
	"workspace_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"role" "member_role" NOT NULL,
	CONSTRAINT "workspace_members_workspace_id_user_id_pk" PRIMARY KEY("workspace_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "workspace_members" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "project_access" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	CONSTRAINT "project_access_workspace_id_user_id_project_id_pk" PRIMARY KEY("workspace_id","user_id","project_id")
);
--> statement-breakpoint
ALTER TABLE "project_access" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "projects" (
	"workspace_id" uuid NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(80) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "projects_workspace_id_id_pk" PRIMARY KEY("workspace_id","id")
);
--> statement-breakpoint
ALTER TABLE "projects" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "project_service_grants" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_service_grants_workspace_id_project_id_pk" PRIMARY KEY("workspace_id","project_id"),
	CONSTRAINT "project_service_grants_id_unique" UNIQUE("id")
);
--> statement-breakpoint
ALTER TABLE "project_service_grants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "workspaces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(80) NOT NULL,
	"owner_id" text NOT NULL,
	"personal_for" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspaces_personal_for_unique" UNIQUE("personal_for"),
	CONSTRAINT "personal_owner" CHECK ("workspaces"."personal_for" is null or "workspaces"."personal_for" = "workspaces"."owner_id")
);
--> statement-breakpoint
ALTER TABLE "workspaces" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation_projects" ADD CONSTRAINT "invitation_projects_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation_projects" ADD CONSTRAINT "invitation_projects_workspace_id_invitation_id_invitations_workspace_id_id_fk" FOREIGN KEY ("workspace_id","invitation_id") REFERENCES "public"."invitations"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_access" ADD CONSTRAINT "project_access_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_access" ADD CONSTRAINT "project_access_workspace_id_user_id_workspace_members_workspace_id_user_id_fk" FOREIGN KEY ("workspace_id","user_id") REFERENCES "public"."workspace_members"("workspace_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_service_grants" ADD CONSTRAINT "project_service_grants_workspace_id_project_id_projects_workspace_id_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_workspace_date_idx" ON "audit_events" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "workspace_members_user_idx" ON "workspace_members" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "workspaces_owner_idx" ON "workspaces" USING btree ("owner_id");
--> statement-breakpoint
CREATE SCHEMA pedicule;
--> statement-breakpoint
CREATE FUNCTION pedicule.actor() RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('pedicule.actor', true), '')
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.in_workspace(w uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT w::text = current_setting('pedicule.workspace', true)
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.in_project(w uuid, p uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT pedicule.in_workspace(w) AND current_setting('pedicule.project', true) IN ('portfolio', p::text)
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.role_for(w uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN ws.owner_id = pedicule.actor() THEN 'owner' ELSE m.role::text END
  FROM public.workspaces ws
  LEFT JOIN public.workspace_members m ON m.workspace_id = ws.id AND m.user_id = pedicule.actor()
  WHERE ws.id = w AND current_setting('pedicule.workspace', true) IN ('directory', w::text)
$$;
--> statement-breakpoint
CREATE FUNCTION pedicule.owns(w uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT pedicule.in_workspace(w) AND pedicule.role_for(w) = 'owner'
$$;
--> statement-breakpoint
CREATE POLICY workspace_directory ON workspaces FOR SELECT USING (
  current_setting('pedicule.workspace', true) IN ('directory', id::text)
  AND (owner_id = pedicule.actor() OR pedicule.role_for(id) IS NOT NULL)
);
--> statement-breakpoint
CREATE POLICY workspace_create ON workspaces FOR INSERT WITH CHECK (
  owner_id = pedicule.actor() AND current_setting('pedicule.workspace', true) = 'directory'
);
--> statement-breakpoint
CREATE POLICY workspace_transfer ON workspaces FOR UPDATE
  USING (pedicule.owns(id) AND personal_for IS NULL)
  WITH CHECK (pedicule.in_workspace(id) AND personal_for IS NULL);
--> statement-breakpoint
CREATE POLICY owner_members ON workspace_members FOR ALL USING (pedicule.owns(workspace_id));
--> statement-breakpoint
CREATE POLICY owner_access ON project_access FOR ALL
  USING (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY member_access ON project_access FOR SELECT USING (
  user_id = pedicule.actor() AND pedicule.in_project(workspace_id, project_id)
);
--> statement-breakpoint
CREATE FUNCTION pedicule.assigned(w uuid, p uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT pedicule.in_project(w, p) AND (pedicule.owns(w) OR EXISTS (
    SELECT FROM public.project_access a
    WHERE a.workspace_id = w AND a.project_id = p AND a.user_id = pedicule.actor()
  ))
$$;
--> statement-breakpoint
CREATE POLICY owner_schedule ON project_service_grants FOR ALL
  USING (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY member_schedule ON project_service_grants FOR SELECT
  USING (pedicule.assigned(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY scheduled_grant ON project_service_grants FOR SELECT USING (
  pedicule.actor() IS NULL AND pedicule.in_workspace(workspace_id)
  AND project_id::text = current_setting('pedicule.project', true)
  AND id::text = current_setting('pedicule.grant', true)
);
--> statement-breakpoint
CREATE POLICY member_projects ON projects FOR SELECT USING (pedicule.assigned(workspace_id, id));
--> statement-breakpoint
CREATE POLICY scheduled_project ON projects FOR SELECT USING (
  pedicule.actor() IS NULL AND EXISTS (
    SELECT FROM project_service_grants g
    WHERE g.workspace_id = projects.workspace_id AND g.project_id = projects.id
  )
);
--> statement-breakpoint
CREATE POLICY project_create ON projects FOR INSERT WITH CHECK (
  pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id, id)
);
--> statement-breakpoint
CREATE POLICY project_edit ON projects FOR UPDATE USING (
  pedicule.assigned(workspace_id, id)
  AND pedicule.role_for(workspace_id) IN ('owner','admin','editor')
);
--> statement-breakpoint
CREATE POLICY owner_invitations ON invitations FOR ALL USING (pedicule.owns(workspace_id));
--> statement-breakpoint
CREATE POLICY owner_invitation_projects ON invitation_projects FOR ALL
  USING (pedicule.owns(workspace_id) AND pedicule.in_project(workspace_id,project_id));
--> statement-breakpoint
CREATE POLICY owner_history ON audit_events FOR SELECT USING (
  pedicule.owns(workspace_id) AND (project_id IS NULL OR pedicule.in_project(workspace_id,project_id))
);
--> statement-breakpoint
CREATE POLICY actor_history ON audit_events FOR INSERT WITH CHECK (
  actor_id = pedicule.actor() AND pedicule.in_workspace(workspace_id)
  AND pedicule.role_for(workspace_id) IS NOT NULL
  AND (project_id IS NULL OR pedicule.assigned(workspace_id,project_id))
);
--> statement-breakpoint
CREATE FUNCTION pedicule.accept_invitation(digest text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  invite public.invitations%ROWTYPE;
  target uuid;
BEGIN
  SELECT workspace_id INTO target FROM public.invitations WHERE token_hash = digest;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(target::text,0));
  SELECT i.* INTO invite
  FROM public.invitations i
  JOIN public."user" u ON u.id = pedicule.actor() AND u.email_verified AND lower(u.email) = i.email
  WHERE i.workspace_id = target AND i.token_hash = digest AND i.expires_at > clock_timestamp()
  FOR UPDATE OF i;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO public.workspace_members (workspace_id,user_id,role)
  VALUES (target,pedicule.actor(),invite.role);
  INSERT INTO public.project_access (workspace_id,user_id,project_id)
  SELECT target,pedicule.actor(),project_id FROM public.invitation_projects
  WHERE workspace_id = target AND invitation_id = invite.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing invitation scope'; END IF;
  DELETE FROM public.invitations WHERE workspace_id = target AND id = invite.id;
  RETURN target;
END
$$;
--> statement-breakpoint
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA pedicule FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA pedicule TO pedicule_runtime;
--> statement-breakpoint
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pedicule TO pedicule_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (owner_id) ON workspaces TO pedicule_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (role), DELETE ON workspace_members TO pedicule_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON project_access, invitations, invitation_projects, project_service_grants TO pedicule_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (name) ON projects TO pedicule_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT ON audit_events TO pedicule_runtime;
