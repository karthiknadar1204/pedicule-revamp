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

export type Writer = ReturnType<typeof writingRunner>;

export async function processWriting(runner: Writer, id: string) {
  const job = await runner.claim(id);
  if (!job) return;
  const { task, method, batchId, key, primary, fallback } = job;
  let result: ProviderResult | null;
  if (batchId) {
    result = await pollArticle(key, batchId, id, primary);
    if (!result) return "pending";
  } else {
    if (!task) throw new Error("Missing authorized writing plan");
    let prepared;
    try {
      prepared = prepareArticle(task, id, primary.model);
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
    let response: ProviderResult | string;
    try {
      response =
        method === "batch"
          ? await batchArticle(key, prepared)
          : await generateArticle(key, prepared, primary, fallback, () =>
              fallback
                ? runner.fallbackKey(id, fallback)
                : Promise.resolve(null),
            );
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
    if (typeof response === "string") {
      if (await runner.register(id, response)) return "pending";
      return;
    }
    result = response;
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
