import { isDeepStrictEqual } from "node:util";
import {
  articleRevision,
  editorialReview,
  prepareRevision,
  planArticle,
  writingTask,
  type ArticleBody,
  type EditorialEvidence,
  type ArticleRevision,
  type WritingTask,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import { saveReceipt } from "./checkpoint";
import type { Database } from "./index";

type EditorialJob = {
  id: string;
  lease: string;
  task: WritingTask;
  draft: ArticleRevision;
  others: ArticleBody[];
  pages: { url: string; title: string; text: string }[];
  site: string;
  exclusions: string[];
};

export function editorialRunner({ db }: Database) {
  async function due() {
    const { rows } = await db.execute<{ id: string }>(
      sql`select pedicule.due_editorial() as id`,
    );
    return rows.map((row) => row.id);
  }
  async function claim(id: string) {
    const { rows } = await db.execute<{ job: EditorialJob | null }>(
      sql`select pedicule.claim_editorial(${id}) as job`,
    );
    const job = rows[0]?.job;
    return job
      ? {
          ...job,
          task: writingTask.parse(job.task),
          draft: articleRevision.parse(job.draft),
        }
      : null;
  }
  async function finish(
    { id, lease, task, draft }: EditorialJob,
    canonical: string,
    {
      article,
      passes,
      evidence,
    }: {
      article: ArticleBody;
      passes: string[][];
      evidence?: EditorialEvidence;
    },
  ) {
    const research = task.brief.research;
    if (!research || !passes.length || passes.length > 3) return false;
    const blocked = !!passes.at(-1)?.length;
    if (
      !blocked &&
      (!evidence?.claims.length ||
        evidence.findings.length ||
        evidence.claims.some(
          (c) =>
            c.confidence < 0.75 ||
            c.confidence > 1 ||
            !(
              c.verdict === "advice" ||
              (c.verdict === "supported" && c.sources.length > 0)
            ),
        ))
    )
      return false;
    const changed =
      !blocked &&
      (draft.researchAt !== research.createdAt ||
        !isDeepStrictEqual(draft.article, article));
    const repair = changed
      ? prepareRevision(
          { ...task, plan: planArticle(task.brief) ?? task.plan },
          article,
          "repair",
          null,
        )
      : null;
    if (changed && (!repair || passes.length < 2 || !passes[0]?.length))
      return false;
    const review = editorialReview.parse({
      status: blocked ? "blocked" : "ready",
      checkedAt: new Date().toISOString(),
      canonical,
      passes,
      evidence,
    });
    const { rows } = await saveReceipt(() =>
      db.execute<{ ok: boolean }>(
        sql`select pedicule.finish_editorial(${id},${lease},${research.createdAt},${JSON.stringify(review)}::jsonb,${repair && JSON.stringify(repair)}::jsonb) ok`,
      ),
    );
    return rows[0]?.ok === true;
  }
  return { due, claim, finish };
}
