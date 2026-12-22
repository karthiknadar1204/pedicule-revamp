CREATE TABLE "approved_facts" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"company" text NOT NULL,
	"product_id" uuid NOT NULL,
	"market" text NOT NULL,
	"plan" text NOT NULL,
	"attribute" text NOT NULL,
	"value" text NOT NULL,
	"actor_id" text NOT NULL,
	"actor_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"source" text NOT NULL,
	"independent" boolean NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"instead_of" uuid,
	CONSTRAINT "approved_facts_workspace_id_project_id_id_pk" PRIMARY KEY("workspace_id","project_id","id"),
	CONSTRAINT "fact_successor" UNIQUE("workspace_id","project_id","instead_of"),
	CONSTRAINT "valid_fact_period" CHECK ("approved_facts"."valid_to" is null or "approved_facts"."valid_from"<="approved_facts"."valid_to")
);
--> statement-breakpoint
ALTER TABLE "approved_facts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "claim_evidence" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"claim_id" uuid NOT NULL,
	"answer_id" uuid NOT NULL,
	"start" integer NOT NULL,
	"end" integer NOT NULL,
	"excerpt" text NOT NULL,
	"manual" boolean NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "claim_evidence_workspace_id_project_id_claim_id_answer_id_pk" PRIMARY KEY("workspace_id","project_id","claim_id","answer_id"),
	CONSTRAINT "evidence_span" CHECK ("claim_evidence"."start">=0 and "claim_evidence"."end">"claim_evidence"."start" and length("claim_evidence"."excerpt")>0)
);
--> statement-breakpoint
ALTER TABLE "claim_evidence" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "claim_reviews" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"claim_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"actor_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"action" text NOT NULL,
	"reason" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "claim_reviews" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "claims" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"company" text NOT NULL,
	"product_id" uuid NOT NULL,
	"market" text NOT NULL,
	"plan" text NOT NULL,
	"attribute" text NOT NULL,
	"value" text NOT NULL,
	CONSTRAINT "claims_workspace_id_project_id_id_pk" PRIMARY KEY("workspace_id","project_id","id"),
	CONSTRAINT "claim_key" UNIQUE("workspace_id","project_id","key")
);
--> statement-breakpoint
ALTER TABLE "claims" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "competitor_candidates" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"domain" text,
	"answer_id" uuid NOT NULL,
	"excerpt" text NOT NULL,
	CONSTRAINT "competitor_candidates_workspace_id_project_id_id_pk" PRIMARY KEY("workspace_id","project_id","id"),
	CONSTRAINT "candidate_key" UNIQUE("workspace_id","project_id","key")
);
--> statement-breakpoint
ALTER TABLE "competitor_candidates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "competitor_reviews" (
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"actor_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"action" text NOT NULL,
	"before" jsonb,
	"after" jsonb
);
--> statement-breakpoint
ALTER TABLE "competitor_reviews" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "approved_facts" ADD CONSTRAINT "fact_product" FOREIGN KEY ("workspace_id","project_id","product_id") REFERENCES "public"."products"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approved_facts" ADD CONSTRAINT "fact_predecessor" FOREIGN KEY ("workspace_id","project_id","instead_of") REFERENCES "public"."approved_facts"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_evidence" ADD CONSTRAINT "evidence_claim" FOREIGN KEY ("workspace_id","project_id","claim_id") REFERENCES "public"."claims"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_evidence" ADD CONSTRAINT "evidence_answer" FOREIGN KEY ("workspace_id","project_id","answer_id") REFERENCES "public"."answers"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_reviews" ADD CONSTRAINT "review_claim" FOREIGN KEY ("workspace_id","project_id","claim_id") REFERENCES "public"."claims"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claim_product" FOREIGN KEY ("workspace_id","project_id","product_id") REFERENCES "public"."products"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competitor_candidates" ADD CONSTRAINT "candidate_answer" FOREIGN KEY ("workspace_id","project_id","answer_id") REFERENCES "public"."answers"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competitor_reviews" ADD CONSTRAINT "review_candidate" FOREIGN KEY ("workspace_id","project_id","candidate_id") REFERENCES "public"."competitor_candidates"("workspace_id","project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "claim_answer" ON "claim_evidence" USING btree ("workspace_id","project_id","answer_id");--> statement-breakpoint
CREATE INDEX "claim_history" ON "claim_reviews" USING btree ("workspace_id","project_id","claim_id","created_at");--> statement-breakpoint
CREATE INDEX "candidate_history" ON "competitor_reviews" USING btree ("workspace_id","project_id","candidate_id","created_at");
--> statement-breakpoint
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'competitor_candidates','competitor_reviews','claims','claim_evidence','claim_reviews','approved_facts'
  ] LOOP
    EXECUTE format('CREATE POLICY evidence_read ON %I FOR SELECT TO pedicule_runtime
      USING (pedicule.assigned(workspace_id,project_id))', relation);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO pedicule_runtime', relation);
  END LOOP;
  FOREACH relation IN ARRAY ARRAY['competitor_candidates','claims'] LOOP
    EXECUTE format('CREATE POLICY derived_insert ON %I FOR INSERT TO pedicule_runtime
      WITH CHECK (pedicule.assigned(workspace_id,project_id))', relation);
  END LOOP;
  FOREACH relation IN ARRAY ARRAY['competitor_reviews','claim_reviews','approved_facts'] LOOP
    EXECUTE format('CREATE POLICY decision_insert ON %I FOR INSERT TO pedicule_runtime
      WITH CHECK (pedicule.assigned(workspace_id,project_id) AND actor_id=pedicule.actor()
        AND pedicule.role_for(workspace_id) IN (''owner'',''admin'',''editor''))', relation);
  END LOOP;
END $$;
--> statement-breakpoint
CREATE POLICY evidence_insert ON claim_evidence FOR INSERT TO pedicule_runtime
 WITH CHECK (pedicule.assigned(workspace_id,project_id) AND
   (NOT manual OR pedicule.role_for(workspace_id) IN ('owner','admin','editor')));
