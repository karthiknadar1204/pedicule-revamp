ALTER TABLE "page_builds" ADD COLUMN "progress" text;--> statement-breakpoint
ALTER TABLE "page_builds" ADD COLUMN "progress_version" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
GRANT UPDATE(progress,progress_version) ON page_builds TO pedicule_runtime;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.invalidate_page_build() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  UPDATE public.page_builds j
    SET status='failed', attempts=0, lease=NULL, progress=NULL, progress_version=progress_version+1, artifact=NULL, desktop=NULL, mobile=NULL,
      report=(j.report-ARRAY['stage','design','files','summary','path','checks'])||'{"error":"STALE_DRAFT"}'::jsonb
    FROM public.article_revisions d
    WHERE d.brief_id=NEW.brief_id AND d.revision<=NEW.revision AND d.id=j.revision_id AND j.status<>'opened';
  RETURN NULL;
END $$;
