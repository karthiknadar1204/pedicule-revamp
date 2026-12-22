import type { readWorkerConfig } from "@repo/config";
import type { checkRunner } from "@repo/db";
import type { RouteSupplier } from "@repo/contracts";
import { completeDirect, submitDirect, retrieveDirect } from "./direct";
import { completeCollection, submitCollection } from "./collection";

export type CheckRunner = ReturnType<typeof checkRunner>;
export type CheckKeys = Pick<
  ReturnType<typeof readWorkerConfig>,
  | "CHECK_OPENAI_KEY"
  | "CHECK_VAULT_KEY"
  | "CHECK_ANTHROPIC_KEY"
  | "CHECK_GEMINI_KEY"
  | "CHECK_PERPLEXITY_KEY"
  | "CHECK_DATAFORSEO_KEY"
>;

function platformKey(config: CheckKeys, supplier: RouteSupplier) {
  const keys = {
    openai: config.CHECK_OPENAI_KEY,
    anthropic: config.CHECK_ANTHROPIC_KEY,
    google: config.CHECK_GEMINI_KEY,
    perplexity: config.CHECK_PERPLEXITY_KEY,
    dataforseo: config.CHECK_DATAFORSEO_KEY,
    openrouter: undefined,
  };
  return keys[supplier];
}

export async function processCheck(
  runner: CheckRunner,
  config: CheckKeys,
  checkId: string,
) {
  const job = await runner.claim(checkId);
  if (!job) return;
  const { lease, input, receiptId, raw, credential, receivedAt } = job;
  const app = input.route.channel === "app";
  if (raw !== null) {
    const result = app
      ? completeCollection(raw, input)
      : completeDirect(raw, input, receivedAt);
    await runner.complete(checkId, lease, result);
    return;
  }
  const { supplier } = input.route;
  const customer = input.funding === "customer";
  const authorized = customer
    ? supplier === "openai" && credential?.supplier === supplier
    : !credential;
  const key = authorized
    ? runner.key(
        credential,
        customer ? undefined : platformKey(config, supplier),
        config.CHECK_VAULT_KEY,
      )
    : null;
  if (!key) {
    await runner.record(checkId, lease, {
      state: receiptId === null ? "rejected" : "unknown",
      error: "PROVIDER_UNAVAILABLE",
    });
    return;
  }
  const submit = app ? submitCollection : submitDirect;
  const result =
    receiptId === null
      ? await submit(input, key)
      : await retrieveDirect(input, receiptId, key);
  await runner.record(checkId, lease, result);
}
