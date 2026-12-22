import type { readWorkerConfig } from "@repo/config";
import type { checkRunner } from "@repo/db";
import { analyze, retrieve, submit, usage, type RequestSpec } from "./openai";

export type CheckRunner = ReturnType<typeof checkRunner>;
export type CheckKeys = Pick<
  ReturnType<typeof readWorkerConfig>,
  "CHECK_OPENAI_KEY" | "CHECK_VAULT_KEY"
>;

function completion(raw: string, input: RequestSpec) {
  const costMicros = usage(raw, input)?.costMicros ?? null;
  const failure = { costMicros, answer: null, proposals: null };
  if (costMicros === null) return { ...failure, error: "MISSING_USAGE" };
  try {
    return { ...analyze(raw, input), costMicros, error: null };
  } catch {
    return { ...failure, error: "ANALYSIS_FAILED" };
  }
}

export async function processCheck(
  runner: CheckRunner,
  config: CheckKeys,
  checkId: string,
) {
  const job = await runner.claim(checkId);
  if (!job) return;
  const { lease, input, receiptId, raw, credential } = job;
  if (raw !== null) {
    await runner.complete(checkId, lease, completion(raw, input));
    return;
  }
  const key = await runner.key(
    credential,
    config.CHECK_OPENAI_KEY,
    config.CHECK_VAULT_KEY,
  );
  if (!key) {
    await runner.record(checkId, lease, {
      state: receiptId === null ? "rejected" : "unknown",
      error: "PROVIDER_UNAVAILABLE",
    });
    return;
  }
  const result =
    receiptId === null
      ? await submit(input, key)
      : await retrieve(receiptId, key);
  await runner.record(checkId, lease, result);
}
