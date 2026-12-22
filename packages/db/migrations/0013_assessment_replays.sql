ALTER TABLE "analysis_versions" ADD COLUMN "denied_keys" uuid[] DEFAULT '{}' NOT NULL;
--> statement-breakpoint
UPDATE analysis_versions SET denied_keys=ARRAY[assessment_key] WHERE denial IS NOT NULL AND assessment_key IS NOT NULL;
--> statement-breakpoint
GRANT UPDATE(denied_keys) ON analysis_versions TO pedicule_runtime;
