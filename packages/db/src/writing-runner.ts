import {
  defaultAutomationModel,
  type ModelPin,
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
  credential: EncryptedKey & { models: string[] };
  routes: ModelPin[] | null;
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
      const primary = job.routes?.[0] ?? {
        ...defaultAutomationModel,
        connectionId: job.credential.id,
        version: job.credential.version,
      };
      const key = unlock(primary, job.credential);
      return {
        primary,
        fallback: job.routes?.[1],
        task,
        method: job.method,
        batchId: job.batchId,
        key,
      };
    } catch {
      await finish(
        id,
        null,
        null,
        "Check the project model connection.",
        !!job.batchId,
      );
      return null;
    }
  }
  function unlock(route: ModelPin, credential: WritingJob["credential"]) {
    if (
      credential.supplier !== route.supplier ||
      credential.id !== route.connectionId ||
      credential.version !== route.version ||
      !credential.models.includes(route.model)
    )
      throw new Error("Unavailable project model");
    return openCredential(credential, vaultKey);
  }
  async function fallbackKey(id: string, pin: ModelPin) {
    const { rows } = await db.execute<{
      credential: WritingJob["credential"] | null;
    }>(sql`select pedicule.writing_fallback(${id}) as credential`);
    const key = rows[0]?.credential;
    return key ? unlock(pin, key) : null;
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
  return { due, claim, register, finish, fallbackKey };
}
