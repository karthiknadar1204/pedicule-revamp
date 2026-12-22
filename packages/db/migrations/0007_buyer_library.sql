CREATE TABLE "buyers" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "buyers_workspace_id_project_id_id_pk" PRIMARY KEY("workspace_id","project_id","id")
);
--> statement-breakpoint
ALTER TABLE "buyers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "competitors" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "competitors_workspace_id_project_id_id_pk" PRIMARY KEY("workspace_id","project_id","id")
);
--> statement-breakpoint
ALTER TABLE "competitors" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "product_aliases" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "product_aliases_workspace_id_project_id_product_id_pk" PRIMARY KEY("workspace_id","project_id","product_id")
);
--> statement-breakpoint
ALTER TABLE "product_aliases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "prompt_sets" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"actor_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"version" integer NOT NULL,
	"context" jsonb NOT NULL,
	CONSTRAINT "prompt_sets_workspace_id_project_id_id_pk" PRIMARY KEY("workspace_id","project_id","id"),
	CONSTRAINT "set_version" UNIQUE("workspace_id","project_id","version")
);
--> statement-breakpoint
ALTER TABLE "prompt_sets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "prompts" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"status" text NOT NULL,
	"fingerprint" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prompts_workspace_id_project_id_id_pk" PRIMARY KEY("workspace_id","project_id","id"),
	CONSTRAINT "unique_question" UNIQUE("workspace_id","project_id","fingerprint"),
	CONSTRAINT "prompt_status" CHECK ("prompts"."status" in ('draft','approved','paused','archived'))
);
--> statement-breakpoint
ALTER TABLE "prompts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "prompt_reviews" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"prompt_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"actor_id" text NOT NULL,
	"actor_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"status" text NOT NULL,
	"kind" text NOT NULL,
	CONSTRAINT "review_status" CHECK ("prompt_reviews"."status" in ('draft','approved','paused','archived'))
);
--> statement-breakpoint
ALTER TABLE "prompt_reviews" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "prompt_revisions" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"prompt_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"buyer_id" uuid NOT NULL,
	"topic_id" uuid NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "prompt_revisions_workspace_id_project_id_prompt_id_revision_pk" PRIMARY KEY("workspace_id","project_id","prompt_id","revision"),
	CONSTRAINT "positive_revision" CHECK ("prompt_revisions"."revision">0)
);
--> statement-breakpoint
ALTER TABLE "prompt_revisions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "saved_views" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "saved_views_workspace_id_project_id_id_pk" PRIMARY KEY("workspace_id","project_id","id")
);
--> statement-breakpoint
ALTER TABLE "saved_views" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "prompt_set_members" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"prompt_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"set_id" uuid NOT NULL,
	"kind" text NOT NULL,
	CONSTRAINT "prompt_set_members_workspace_id_project_id_set_id_prompt_id_pk" PRIMARY KEY("workspace_id","project_id","set_id","prompt_id")
);
--> statement-breakpoint
ALTER TABLE "prompt_set_members" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "topics" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "topics_workspace_id_project_id_id_pk" PRIMARY KEY("workspace_id","project_id","id")
);
--> statement-breakpoint
ALTER TABLE "topics" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "buyers" ADD CONSTRAINT "buyers_workspace_id_project_id_site_profiles_workspace_id_project_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."site_profiles"("workspace_id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competitors" ADD CONSTRAINT "competitors_workspace_id_project_id_site_profiles_workspace_id_project_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."site_profiles"("workspace_id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_aliases" ADD CONSTRAINT "product_aliases_workspace_id_project_id_product_id_products_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","product_id") REFERENCES "public"."products"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_sets" ADD CONSTRAINT "prompt_sets_workspace_id_project_id_site_profiles_workspace_id_project_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."site_profiles"("workspace_id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompts" ADD CONSTRAINT "prompt_product" FOREIGN KEY ("workspace_id","project_id","product_id") REFERENCES "public"."products"("workspace_id","project_id","id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
ALTER TABLE "prompts" ADD CONSTRAINT "prompts_workspace_id_project_id_site_profiles_workspace_id_project_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."site_profiles"("workspace_id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_reviews" ADD CONSTRAINT "prompt_reviews_workspace_id_project_id_prompt_id_revision_prompt_revisions_workspace_id_project_id_prompt_id_revision_fk" FOREIGN KEY ("workspace_id","project_id","prompt_id","revision") REFERENCES "public"."prompt_revisions"("workspace_id","project_id","prompt_id","revision") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_revisions" ADD CONSTRAINT "prompt_revisions_workspace_id_project_id_prompt_id_prompts_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","prompt_id") REFERENCES "public"."prompts"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_revisions" ADD CONSTRAINT "revision_buyer" FOREIGN KEY ("workspace_id","project_id","buyer_id") REFERENCES "public"."buyers"("workspace_id","project_id","id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
ALTER TABLE "prompt_revisions" ADD CONSTRAINT "revision_topic" FOREIGN KEY ("workspace_id","project_id","topic_id") REFERENCES "public"."topics"("workspace_id","project_id","id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
ALTER TABLE "saved_views" ADD CONSTRAINT "saved_views_workspace_id_project_id_site_profiles_workspace_id_project_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."site_profiles"("workspace_id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_set_members" ADD CONSTRAINT "prompt_set_members_workspace_id_project_id_set_id_prompt_sets_workspace_id_project_id_id_fk" FOREIGN KEY ("workspace_id","project_id","set_id") REFERENCES "public"."prompt_sets"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_set_members" ADD CONSTRAINT "prompt_set_members_workspace_id_project_id_prompt_id_revision_prompt_revisions_workspace_id_project_id_prompt_id_revision_fk" FOREIGN KEY ("workspace_id","project_id","prompt_id","revision") REFERENCES "public"."prompt_revisions"("workspace_id","project_id","prompt_id","revision") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topics" ADD CONSTRAINT "topics_workspace_id_project_id_site_profiles_workspace_id_project_id_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."site_profiles"("workspace_id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "buyers_name" ON "buyers" USING btree ("workspace_id","project_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "competitors_name" ON "competitors" USING btree ("workspace_id","project_id",lower("name"));--> statement-breakpoint
CREATE INDEX "prompt_history" ON "prompt_reviews" USING btree ("workspace_id","project_id","prompt_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "saved_views_name" ON "saved_views" USING btree ("workspace_id","project_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "topics_name" ON "topics" USING btree ("workspace_id","project_id",lower("name"));
--> statement-breakpoint
DO $$
DECLARE
  relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'product_aliases','buyers','topics','competitors','saved_views',
    'prompts','prompt_revisions','prompt_reviews','prompt_sets','prompt_set_members'
  ] LOOP
    EXECUTE format('CREATE POLICY read_library ON %I FOR SELECT TO pedicule_runtime
      USING (pedicule.assigned(workspace_id,project_id))', relation);
    EXECUTE format('CREATE POLICY manage_library ON %I TO pedicule_runtime
      USING (pedicule.assigned(workspace_id,project_id)
        AND pedicule.role_for(workspace_id) IN (''owner'',''admin'',''editor''))', relation);
  END LOOP;
END $$;
--> statement-breakpoint
GRANT SELECT,INSERT ON prompt_revisions,prompt_reviews,prompt_sets,prompt_set_members TO pedicule_runtime;
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE ON product_aliases,buyers,topics,competitors,prompts TO pedicule_runtime;
--> statement-breakpoint
GRANT SELECT,INSERT,DELETE ON saved_views TO pedicule_runtime;
