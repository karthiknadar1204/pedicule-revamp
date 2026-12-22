CREATE TABLE "api_builds" (
	"revision" varchar(128) PRIMARY KEY NOT NULL,
	"registered_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO pedicule_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT (revision) ON TABLE "api_builds" TO pedicule_runtime;
