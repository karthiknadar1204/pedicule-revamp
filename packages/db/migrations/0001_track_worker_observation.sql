ALTER TABLE "api_builds" ADD COLUMN "observed_at" timestamp with time zone;
--> statement-breakpoint
GRANT UPDATE (observed_at) ON TABLE "api_builds" TO pedicule_runtime;
