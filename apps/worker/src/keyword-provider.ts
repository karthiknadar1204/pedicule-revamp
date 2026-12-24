import type {
  KeywordMetric,
  KeywordOperation,
  KeywordResponse,
  OrganicResult,
  RankDepth,
} from "@repo/contracts";
import {
  count,
  nonblank,
  object,
  records,
  safeUrl,
  type ObjectFields,
} from "./answer-evidence";
import { directTimeoutMs } from "./timeouts";

type Research = {
  operation: KeywordOperation;
  keywords: string[];
  domain: string;
  locationCode: number;
  language: string;
  depth: RankDepth;
};
type Plan = {
  operation: KeywordOperation;
  path: string;
  tasks: (ObjectFields & { tag: string })[];
  id?: string;
  postedMicros?: number;
};

const taskId = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const organic = "serp/google/organic";
const labs = "dataforseo_labs/google";

export function keywordPlan({
  operation,
  keywords,
  locationCode,
  language,
  depth,
  domain,
}: Research): Plan {
  const batch = (path: string, rows: ObjectFields[]) => ({
    operation,
    path,
    tasks: rows.map((row) => ({ ...row, tag: crypto.randomUUID() })),
  });
  if (operation === "domain") {
    if (!nonblank(domain) || !/^[a-z0-9.-]+$/i.test(domain))
      throw new Error("Invalid backlink target");
    return batch("backlinks/summary/live", [
      {
        target: domain,
        internal_list_limit: 10,
        include_subdomains: true,
        backlinks_status_type: "live",
      },
    ]);
  }
  const maxKeywords =
    operation === "difficulty"
      ? 200
      : operation === "overview"
        ? 30
        : operation === "rank"
          ? 6
          : 1;
  if (
    !count(locationCode) ||
    !locationCode ||
    !keywords.length ||
    keywords.length > maxKeywords ||
    keywords.some(
      (word) =>
        !nonblank(word) ||
        word.length > 80 ||
        word.trim().split(/\s+/u).length > 10,
    )
  )
    throw new Error("Invalid research parameters");
  const market = { language_code: language, location_code: locationCode };
  if (operation === "rank" || operation === "snapshot") {
    if (keywords.some((word) => /[:%]/u.test(word.normalize("NFKC"))))
      throw new Error("Invalid ranking keywords");
    if (operation === "snapshot") {
      if (depth !== 10) throw new Error("Invalid first-page depth");
      return batch(organic + "/live/advanced", [
        {
          ...market,
          keyword: keywords[0]!.replaceAll("+", "%2B"),
          depth,
          load_async_ai_overview: true,
        },
      ]);
    }
    return batch(
      organic + "/task_post",
      keywords.map((keyword) => ({
        ...market,
        keyword: keyword.replaceAll("+", "%2B"),
        device: "desktop",
        depth,
        max_crawl_pages: depth / 10,
        priority: 1,
        resolve_poisoned_results: depth !== 10,
      })),
    );
  }
  if (operation === "difficulty")
    return batch(labs + "/bulk_keyword_difficulty/live", [
      { ...market, keywords },
    ]);
  if (operation === "overview")
    return batch(labs + "/keyword_overview/live", [{ ...market, keywords }]);
  const related = operation === "related";
  const prefix = related ? "keyword_data." : "";
  const volume = prefix + "keyword_info.search_volume";
  return batch(
    labs + (related ? "/related_keywords/live" : "/keyword_suggestions/live"),
    [
      {
        ...market,
        keyword: keywords[0],
        ...(operation === "suggestions"
          ? { limit: 100 }
          : {
              include_seed_keyword: false,
              ...(related ? { limit: 10, depth: 1 } : { limit: 20 }),
            }),
        filters: [
          [volume, ">", 0],
          "and",
          [prefix + "keyword_properties.is_another_language", "=", false],
        ],
        order_by: [volume + ",desc"],
      },
    ],
  );
}

export function rankPlan(id: string, postedMicros: number): Plan {
  if (!taskId.test(id)) throw new Error("Invalid ranking task");
  return {
    operation: "rank",
    path: organic + "/task_get/advanced/" + id,
    id,
    postedMicros,
    tasks: [],
  };
}

function metrics(items: ObjectFields[], plan: Plan): KeywordMetric[] {
  return items.flatMap((item) => {
    const data = object(item.keyword_data) ? item.keyword_data : item;
    const info = object(data.keyword_info) ? data.keyword_info : null;
    const properties = object(data.keyword_properties)
      ? data.keyword_properties
      : null;
    const intent = object(data.search_intent_info)
      ? data.search_intent_info.main_intent
      : null;
    const detected = properties?.detected_language;
    if (
      !nonblank(data.keyword) ||
      properties?.is_another_language === true ||
      (nonblank(detected) &&
        detected.toLowerCase().split(/[-_]/)[0] !==
          plan.tasks[0]?.language_code)
    )
      return [];
    const difficulty =
      plan.operation === "difficulty"
        ? data.keyword_difficulty
        : properties?.keyword_difficulty;
    return [
      {
        keyword: data.keyword.trim().toLowerCase(),
        volume: count(info?.search_volume) ? info.search_volume : null,
        difficulty: count(difficulty) && difficulty <= 100 ? difficulty : null,
        intent: nonblank(intent) ? intent : null,
      },
    ];
  });
}

function organicResults(items: ObjectFields[]): OrganicResult[] {
  const results: OrganicResult[] = [];
  for (const item of items) {
    if (
      item.type !== "organic" ||
      !count(item.rank_absolute) ||
      !item.rank_absolute ||
      !safeUrl(item.url)
    )
      continue;
    const url = new URL(item.url);
    let domain = url.hostname;
    if (
      /^(?:www\.)?google\.[a-z.]+$/i.test(domain) &&
      /^\/(?:goto|url)$/.test(url.pathname)
    ) {
      const match =
        nonblank(item.breadcrumb) &&
        item.breadcrumb
          .trim()
          .match(/^(?:https?:\/\/)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?=[\s›/]|$)/i);
      if (!match || !match[1]) continue;
      domain = match[1].toLowerCase();
    }
    results.push({
      position: item.rank_absolute,
      ...(nonblank(item.timestamp) &&
      Number.isFinite(Date.parse(item.timestamp))
        ? { publishedAt: item.timestamp }
        : {}),
      url: item.url,
      domain: domain.replace(/^www\./, ""),
      title: nonblank(item.title) ? item.title : domain,
    });
  }
  return results.sort((a, b) => a.position - b.position);
}

function features(items: ObjectFields[]) {
  function entries(type: string) {
    const values = items
      .flatMap((row) =>
        row.type === type && Array.isArray(row.items) ? row.items : [],
      )
      .flatMap((item: unknown) => {
        const label = object(item) ? item.title : item;
        return nonblank(label) ? [label.trim().slice(0, 300)] : [];
      });
    return [...new Set(values)].slice(0, 16);
  }
  return {
    peopleAlsoAsk: entries("people_also_ask"),
    relatedSearches: entries("related_searches"),
    aiOverview: items.some((item) => item.type === "ai_overview"),
    forumBlocks: items.filter((item) => item.type === "discussions_and_forums")
      .length,
  };
}

function micros(cost: unknown) {
  if (typeof cost === "number") {
    const value = Math.round(cost * 1_000_000);
    if (count(value) && Math.abs(cost * 1_000_000 - value) < 0.000001)
      return value;
  }
  throw new Error("Missing DataForSEO charge");
}

function readTask(task: ObjectFields, plan: Plan): KeywordResponse {
  const { id, status_code: code, path } = task;
  if (
    !nonblank(id) ||
    !taskId.test(id) ||
    (plan.id && id !== plan.id) ||
    !count(code) ||
    !Array.isArray(path) ||
    path.join("/") !== "v3/" + plan.path
  )
    throw new Error("Unexpected DataForSEO receipt");
  const receipt = { id, code, costMicros: micros(task.cost) };
  if (plan.operation === "rank" && [20100, 40601, 40602].includes(code))
    return { ...receipt, status: "pending" };
  const failed = { ...receipt, status: "failed" as const };
  if (code !== 20000 || (plan.operation === "rank" && !plan.id)) return failed;
  const result = Array.isArray(task.result) ? task.result[0] : null;
  const complete = { ...receipt, status: "complete" as const };
  if (!object(result) && task.result_count !== 0) return failed;
  if (plan.operation === "domain") {
    const rank = result?.rank;
    return {
      ...complete,
      strength: {
        rating: count(rank) && rank <= 1000 ? Math.round(rank / 10) : null,
        backlinks: count(result?.backlinks) ? result.backlinks : null,
        referringDomains: count(result?.referring_domains)
          ? result.referring_domains
          : null,
      },
    };
  }
  if (!result?.items && result?.items_count > 0) return failed;
  const items = result?.items ?? [];
  if (!Array.isArray(items) || !items.every(object)) return failed;
  return plan.operation === "rank" || plan.operation === "snapshot"
    ? { ...complete, ...features(items), results: organicResults(items) }
    : { ...complete, metrics: metrics(items, plan) };
}

export function keywordReceipts(plan: Plan, data: unknown): KeywordResponse[] {
  if (!object(data)) throw new Error("Missing DataForSEO response");
  const total = micros(data.cost);
  const code = data.status_code;
  if (
    !total &&
    data.tasks_count === 0 &&
    count(code) &&
    code >= 40000 &&
    code < 40600
  )
    return Array.from({ length: plan.tasks.length || 1 }, () => ({
      code,
      status: "failed",
      id: plan.id ?? null,
      costMicros: 0,
    }));
  const rows = records(data.tasks);
  if (
    code !== 20000 ||
    rows.length !== data.tasks_count ||
    rows.length !== (plan.tasks.length || 1)
  )
    throw new Error("Incomplete DataForSEO response");
  const ordered = plan.id
    ? rows
    : plan.tasks.map(({ tag }) => {
        const task = rows.find(
          (row) => object(row.data) && row.data.tag === tag,
        );
        if (!task) throw new Error("Missing DataForSEO task");
        return task;
      });
  const receipts = ordered.map((row) => readTask(row, plan));
  if (
    new Set(receipts.map((row) => row.id)).size !== rows.length ||
    receipts.reduce((sum, row) => sum + row.costMicros, 0) !== total ||
    (plan.id && total > (plan.postedMicros ?? 0))
  )
    throw new Error("Inconsistent DataForSEO charges");
  return plan.id ? receipts.map((r) => ({ ...r, costMicros: 0 })) : receipts;
}

async function dispatch(credential: string, plan: Plan) {
  if (!/^[^:\s]+:\S+$/.test(credential))
    throw new Error("Invalid DataForSEO connection");
  const token = Buffer.from(credential).toString("base64");
  const response = await fetch("https://api.dataforseo.com/v3/" + plan.path, {
    method: plan.id ? "GET" : "POST",
    headers: {
      Authorization: "Basic " + token,
      "Content-Type": "application/json",
    },
    body: plan.id ? undefined : JSON.stringify(plan.tasks),
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(directTimeoutMs),
  });
  const raw = await response.text();
  if (!response.ok || raw.includes(token) || raw.includes(credential))
    throw new Error("Unverified DataForSEO response");
  return JSON.parse(raw) as unknown;
}

export async function submitKeywords(
  credential: string,
  request: Research,
): Promise<KeywordResponse[]> {
  const plan = keywordPlan(request);
  return keywordReceipts(plan, await dispatch(credential, plan));
}

export async function collectRank(
  credential: string,
  taskId: string,
  postedMicros: number,
): Promise<KeywordResponse> {
  const plan = rankPlan(taskId, postedMicros);
  return rankReceipt(plan, await dispatch(credential, plan));
}

export function rankReceipt(plan: Plan, response: unknown): KeywordResponse {
  const [result] = keywordReceipts(plan, response);
  if (
    !result ||
    !plan.id ||
    plan.postedMicros === undefined ||
    !object(response)
  )
    throw new Error("Missing ranking task");
  const finalCost = micros(response.cost);
  return {
    ...result,
    costMicros:
      result.status === "complete" && finalCost > 0
        ? finalCost
        : plan.postedMicros,
  };
}
