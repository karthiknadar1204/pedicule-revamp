import {
  contentBrief,
  researchPage,
  researchSheet,
  researchExpiry,
  externalEvidence,
  type KeywordResponse,
  type ContentBrief,
  type ResearchPage,
  type ResearchSheet,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import type { Database } from "./index";

export type ResearchJob = {
  brief: ContentBrief;
  context?: {
    keyword: string;
    language: string;
    rankings: KeywordResponse | null;
    cached: ResearchSheet | null;
    guides: {
      keyword: string;
      format: string | null;
      title: string;
      slug: string;
      opening: string;
      headings: string[];
    }[];
    comparisons: { title: string[]; headings: string[] }[];
  };
  previous?: ResearchSheet | null;
  lease: string;
  site: string;
  brands: string[];
  exclusions: string[];
  citations: { url: string; title: string }[];
};

export function researchRunner({ db }: Database) {
  async function due() {
    const { rows } = await db.execute<{ id: string }>(
      sql`select pedicule.due_research() as id`,
    );
    return rows.map((row) => row.id);
  }
  async function claim(id: string) {
    const { rows } = await db.execute<{ job: ResearchJob | null }>(
      sql`select pedicule.claim_research(${id}) as job`,
    );
    const job = rows[0]?.job;
    if (!job) return null;
    const result = await db.execute<{ context: ResearchJob["context"] | null }>(
      sql`select pedicule.research_context(${id},${job.lease}) as context`,
    );
    const context = result.rows[0]?.context;
    if (!context) return null;
    return {
      ...job,
      brief: contentBrief.parse(job.brief),
      previous: job.previous && researchSheet.parse(job.previous),
      context: {
        ...context,
        cached: context.cached && researchSheet.parse(context.cached),
      },
    };
  }
  async function step(
    { brief, lease }: ResearchJob,
    nextUrl: string | null,
    completed: ResearchPage | null,
  ) {
    const page = completed && researchPage.parse(completed);
    const expiry = page && researchExpiry(page).toISOString();
    const { rows } = await db.execute<{
      result: { page: ResearchPage | null } | null;
    }>(sql`
      select pedicule.research_step(${brief.id},${lease},${nextUrl},${page && JSON.stringify(page)}::jsonb,${expiry}) as result`);
    return rows[0]?.result ?? null;
  }
  async function finish(
    { brief, lease, site }: ResearchJob,
    result: ResearchSheet,
  ) {
    const sheet = researchSheet.parse(result);
    const supported = new Set(
      sheet.sources.filter((s) => !s.error).map((s) => s.url),
    );
    if (
      (!sheet.sources.length && !sheet.reasons.length) ||
      sheet.facts.some((f) => !supported.has(f.url))
    )
      return false;
    if (
      sheet.status === "ready" &&
      (sheet.reasons.length ||
        !externalEvidence(sheet, new URL(site).hostname).ready ||
        (brief.topic.action !== "create" &&
          !sheet.facts.some((f) =>
            sheet.sources.some(
              (s) => s.url === f.url && s.kind === "owned" && !s.error,
            ),
          )))
    )
      return false;
    const { rows } = await db.execute<{ ok: boolean }>(sql`
      select pedicule.finish_research(${brief.id},${lease},${JSON.stringify(sheet)}::jsonb) as ok`);
    return rows[0]?.ok === true;
  }
  return { due, claim, step, finish };
}
