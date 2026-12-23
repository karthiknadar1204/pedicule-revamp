import { prepareRevision } from "@repo/contracts";
import type { writingRunner } from "@repo/db";
import {
  ArticleRejected,
  prepareArticle,
  generateArticle,
  batchArticle,
  pollArticle,
  type ProviderResult,
} from "./article-provider";

export type Writer = { runner: ReturnType<typeof writingRunner>; key: string };

export async function processWriting({ runner, key }: Writer, id: string) {
  const job = await runner.claim(id);
  if (!job) return;
  const { task, method, batchId } = job;
  let result: ProviderResult | null;
  if (batchId) {
    result = await pollArticle(key, batchId, id);
    if (!result) return;
  } else {
    if (!task) throw new Error("Missing authorized writing plan");
    let prepared;
    try {
      prepared = prepareArticle(task, id);
    } catch {
      await runner.finish(
        id,
        null,
        null,
        "The brief could not be prepared from the saved research.",
        false,
      );
      return;
    }
    try {
      if (method === "batch") {
        const batch = await batchArticle(key, prepared);
        await runner.register(id, batch);
        return;
      }
      result = await generateArticle(key, prepared);
    } catch (error) {
      const rejected = error instanceof ArticleRejected;
      await runner.finish(
        id,
        null,
        null,
        rejected ? error.message : null,
        !rejected,
      );
      return;
    }
  }
  const { article, receipt, error } = result;
  const revision =
    article && task && receipt
      ? prepareRevision(task, article, method, receipt)
      : null;
  const issue =
    error ??
    (revision
      ? null
      : "The draft could not be linked to the approved evidence.");
  await runner.finish(id, receipt, revision, issue, false);
}
