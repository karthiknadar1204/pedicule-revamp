import {
  articleReceipt,
  articleRevision,
  writingTask,
  type ArticleReceipt,
  type ArticleRevision,
  type WritingTask,
  type WritingRun,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import { saveReceipt } from "./checkpoint";
import { openCredential, type EncryptedKey } from "./provider-credentials";
import type { Database } from "./index";

type WritingJob = {
  credential: EncryptedKey;
  method: WritingRun["method"];
  task: WritingTask | null;
  batchId: string | null;
};

export function writingRunner({ db }: Database, vaultKey: string) {
  async function due() {
    const { rows } = await db.execute<{ id: string }>(
      sql`select pedicule.due_writing() as id`,
    );
    return rows.map((r) => r.id);
  }
  async function claim(id: string) {
    const { rows } = await db.execute<{ job: WritingJob | null }>(
      sql`select pedicule.claim_writing(${id}) job`,
    );
    const job = rows[0]?.job;
    if (!job) return null;
    const task = job.task && writingTask.parse(job.task);
    if (task && !task.language) task.language = "en";
    try {
      return {
        task,
        method: job.method,
        batchId: job.batchId,
        key: openCredential(job.credential, vaultKey),
      };
    } catch {
      await finish(
        id,
        null,
        null,
        "Check the project OpenAI connection.",
        !!job.batchId,
      );
      return null;
    }
  }
  async function register(id: string, batchId: string) {
    const { rows } = await saveReceipt(() =>
      db.execute<{ ok: boolean }>(
        sql`select pedicule.register_batch(${id},${batchId}) ok`,
      ),
    );
    return rows[0]?.ok === true;
  }
  async function finish(
    id: string,
    receipt: ArticleReceipt | null,
    revision: ArticleRevision | null,
    error: string | null,
    uncertain: boolean,
  ) {
    const usage = receipt && articleReceipt.parse(receipt);
    const draft = revision && articleRevision.parse(revision);
    const { rows } = await saveReceipt(() =>
      db.execute<{ ok: boolean }>(
        sql`select pedicule.finish_writing(${id},${usage && JSON.stringify(usage)}::jsonb,${draft && JSON.stringify(draft)}::jsonb,${error},${uncertain}) ok`,
      ),
    );
    return rows[0]?.ok === true;
  }
  return { due, claim, register, finish };
}
