import type { keywordRunner } from "@repo/db";
import { collectRank, submitKeywords } from "./keyword-provider";

export type KeywordRunner = ReturnType<typeof keywordRunner>;
const locations = { US: 2840, GB: 2826, IN: 2356, CA: 2124, AU: 2036 };

export async function processKeywords(runner: KeywordRunner, id: string) {
  const job = await runner.claim(id);
  if (!job) return;
  const { steps, credential, country, domain } = job;
  const next = steps.find((step) => !step.receipts.length);
  if (next) {
    try {
      next.receipts = await submitKeywords(credential, {
        operation: next.operation,
        keywords: next.keywords,
        domain,
        locationCode: locations[country],
      });
    } catch {
      await runner.save(job, "uncertain");
      return;
    }
    const spent = next.receipts.reduce((total, r) => total + r.costMicros, 0);
    if (
      spent > next.estimate ||
      next.receipts.some((r) => r.code >= 40100 && r.code < 40300)
    ) {
      await runner.save(job, "partial");
      return;
    }
  } else {
    const expired = Date.now() - Date.parse(job.createdAt) > 24 * 3600_000;
    const ranks = steps.find((s) => s.operation === "rank");
    await Promise.all(
      (ranks?.receipts ?? []).map(async (receipt) => {
        if (!receipt.id || receipt.status !== "pending") return;
        try {
          const result = await collectRank(
            credential,
            receipt.id,
            receipt.costMicros,
          );
          Object.assign(receipt, result, { costMicros: receipt.costMicros });
        } catch {
          console.warn(JSON.stringify({ event: "keyword_collection_delayed" }));
        }
        if (expired && receipt.status === "pending") receipt.status = "failed";
      }),
    );
  }
  await runner.save(job);
}
