import {
  object,
  rankDepthLadder,
  records,
  type KeywordInput,
  type KeywordRates,
  type KeywordResponse,
  type ObjectFields,
  type RankDepth,
} from "@repo/contracts";
import {
  keywordPlan,
  rankPlan,
  taskId,
  organic,
  type KeywordPlan,
} from "./keyword-plan";
import { interrupted, keywordReceipt } from "./keyword-receipt";

export { keywordPlan, rankPlan } from "./keyword-plan";
export { keywordReceipt } from "./keyword-receipt";
export { suggestKeywords } from "./keyword-suggest";

async function dispatch(
  key: string,
  path: string,
  task: ObjectFields | null,
  timeout: number,
) {
  if (!/^[^:\s]+:\S+$/.test(key)) return { status: 401, data: null };
  const encoded = Buffer.from(key).toString("base64");
  const response = await fetch("https://api.dataforseo.com/v3/" + path, {
    method: task ? "POST" : "GET",
    headers: {
      Authorization: "Basic " + encoded,
      "Content-Type": "application/json",
    },
    body: task ? JSON.stringify([task]) : undefined,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(timeout),
  });
  const raw = await response.text();
  if (!response.ok || raw.includes(encoded) || raw.includes(key))
    return { status: response.status, data: null };
  return { status: response.status, data: JSON.parse(raw) as unknown };
}

async function execute(key: string, plan: KeywordPlan) {
  try {
    const { data, status } = await dispatch(key, plan.path, plan.task, 25000);
    return data ? keywordReceipt(plan, data) : interrupted(plan, status);
  } catch {
    return interrupted(plan, 0);
  }
}

export function retryDepths(input: KeywordInput): RankDepth[] {
  if (input.operation === "rank") return [input.depth];
  if (input.operation === "live") return rankDepthLadder(input.depth);
  return [input.depth, input.depth, input.depth];
}

export function retryableRejection(result: KeywordResponse) {
  return (
    result.status === "failed" &&
    result.costMicros === 0 &&
    (result.code === 40101 || result.code >= 50000)
  );
}

export async function runKeyword(
  key: string,
  input: KeywordInput,
): Promise<KeywordResponse> {
  const steps = retryDepths(input);
  const attempts: NonNullable<KeywordResponse["attempts"]> = [];
  for (const [i, depth] of steps.entries()) {
    if (i) await Bun.sleep(input.operation === "live" || i === 1 ? 1000 : 3000);
    const result = await execute(key, keywordPlan({ ...input, depth }));
    if (i === steps.length - 1 || !retryableRejection(result)) {
      if (input.operation === "live") result.effectiveDepth = depth;
      if (attempts.length) result.attempts = attempts;
      return result;
    }
    attempts.push({ id: result.id, code: result.code, depth });
  }
  throw new Error("Missing keyword operation");
}

export function pollRank(
  key: string,
  id: string,
  postedMicros: number,
  sweep: boolean,
  tag: string,
) {
  return execute(key, rankPlan(id, postedMicros, sweep, tag));
}

async function freeLookup(key: string, path: string) {
  try {
    const { data } = await dispatch(key, path, null, 10000);
    if (!object(data) || data.status_code !== 20000 || data.tasks_error !== 0)
      return null;
    const [task] = records(data.tasks);
    if (!task || task.status_code !== 20000) return null;
    return task.result === null && task.result_count === 0
      ? []
      : records(task.result);
  } catch {
    return null;
  }
}

export function keywordRates(price: unknown): KeywordRates {
  const rates: KeywordRates = {};
  const read = (
    operation: keyof KeywordRates,
    path: string,
    perRow: boolean,
  ) => {
    const table = (path + ".priority_normal")
      .split(".")
      .reduce<unknown>(
        (node, part) => (object(node) ? node[part] : null),
        price,
      );
    if (!Array.isArray(table)) return;
    const rate = (type: string) => {
      const cost = table.find(
        (item) => object(item) && item.cost_type === type,
      )?.cost;
      if (typeof cost !== "number" || !(cost > 0)) return null;
      const micros = Math.ceil(cost * 1_000_000);
      return Number.isSafeInteger(micros * 1001) ? micros : null;
    };
    const requestMicros = rate("per_request");
    const rowMicros = perRow ? rate("per_result") : 0;
    if (requestMicros && rowMicros !== null)
      rates[operation] = { requestMicros, rowMicros };
  };
  read("domain", "backlinks.summary.live", true);
  read("overview", "dataforseo_labs.keyword_overview.live", true);
  read("suggestions", "dataforseo_labs.keyword_suggestions.live", true);
  read("related", "dataforseo_labs.related_keywords.live", true);
  read("difficulty", "dataforseo_labs.bulk_keyword_difficulty.live", true);
  read("rank", "serp.task_post", false);
  read("live", "serp.live.regular", false);
  read("snapshot", "serp.live.advanced", false);
  return rates;
}

export async function keywordPricing(key: string) {
  const row = (await freeLookup(key, "appendix/user_data"))?.[0];
  if (
    !row ||
    !object(row.money) ||
    typeof row.login !== "string" ||
    row.login.toLowerCase() !== key.split(":")[0]?.toLowerCase()
  )
    return null;
  const amount = row.money.balance;
  return typeof amount === "number" && Number.isFinite(amount)
    ? { balance: amount, rates: keywordRates(row.price) }
    : null;
}

export async function keywordBalance(key: string) {
  return (await keywordPricing(key))?.balance ?? null;
}

export async function readyRanks(key: string) {
  const rows = await freeLookup(key, organic + "/tasks_ready");
  if (!rows) return null;
  return rows.flatMap((row) =>
    typeof row.id === "string" && taskId.test(row.id) ? [row.id] : [],
  );
}
