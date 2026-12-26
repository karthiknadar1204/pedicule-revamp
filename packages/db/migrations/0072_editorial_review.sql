ALTER TABLE "article_runs" DROP CONSTRAINT "article_state";--> statement-breakpoint
ALTER TABLE "article_runs" ADD COLUMN "editorial" jsonb;--> statement-breakpoint
ALTER TABLE "article_runs" ADD CONSTRAINT "article_review_state" CHECK (editorial is null or (draft is not null and plan is not null and evidence is not null and (editorial->>'state') in ('checking','blocked','ready','approved','discarded') and jsonb_array_length(editorial->'revisions')>0));--> statement-breakpoint
ALTER TABLE "article_runs" ADD CONSTRAINT "article_state" CHECK (status in ('queued','running','waiting','paused','failed','uncertain','parked','completed','cancelled') and stage in ('research','plan','write','verify') and (status in ('queued','running','waiting'))=(next_at is not null) and (status<>'completed' or draft is not null));--> statement-breakpoint
GRANT UPDATE(editorial,context) ON article_runs TO pedicule_runtime;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pedicule.article_signatures(w uuid,p uuid,topic text,country text,lang text)
RETURNS TABLE (signature jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT a.signature FROM public.article_runs a
 WHERE a.workspace_id=w AND a.project_id<>p AND pedicule.in_project(w,p) AND pedicule.owns(w)
 AND a.status='completed' AND a.signature IS NOT NULL AND a.input->>'keyword'=topic
 AND (a.editorial->>'state') IS DISTINCT FROM 'discarded'
 AND a.input#>>'{market,country}'=country AND a.input#>>'{market,language}'=lang
 AND a.created_at>now()-interval '183 days'
 ORDER BY a.created_at DESC LIMIT 20
$$;
