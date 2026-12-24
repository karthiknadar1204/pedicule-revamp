import {
  defaultAutomationModel,
  modelCost,
  fallbackAllowed,
  type ModelPin,
  articleBody,
  type ArticleBody,
  type ArticleReceipt,
} from "@repo/contracts";
import { count, nonblank, object } from "./answer-evidence";
import { executeModel } from "@repo/db";
import { type prepareArticle } from "./article-request";
import { responseOutput } from "./openai-receipt";

export { prepareArticle } from "./article-request";

type Prepared = ReturnType<typeof prepareArticle>;
export type ProviderResult = {
  article: ArticleBody | null;
  receipt: ArticleReceipt | null;
  error: string | null;
};

export class ArticleRejected extends Error {}

const rejected = new Set([400, 401, 402, 403, 404, 413, 422, 429]);
const batchIdentifier = /^batch_[a-zA-Z0-9_-]{1,200}$/;
const fileIdentifier = /^file-[a-zA-Z0-9_-]{1,200}$/;
const notAccepted: ProviderResult = {
  article: null,
  receipt: null,
  error: "The provider did not accept this draft request.",
};

function parse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("Unreadable OpenAI response.");
  }
}

export function articleResult(
  data: unknown,
  method: "managed" | "batch",
  pin?: ModelPin,
): ProviderResult {
  const route = pin ?? defaultAutomationModel;
  if (
    !object(data) ||
    data.object !== "response" ||
    data.model !== route.model ||
    !nonblank(data.id) ||
    (route.supplier === "openai" &&
      !/^resp_[a-zA-Z0-9_-]{1,200}$/.test(data.id)) ||
    !object(data.usage) ||
    !object(data.usage.input_tokens_details)
  )
    throw new Error("Missing model receipt.");
  const {
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    input_tokens_details: { cached_tokens: cachedTokens },
  } = data.usage;
  if (
    !count(inputTokens) ||
    !count(cachedTokens) ||
    !count(outputTokens) ||
    cachedTokens > inputTokens ||
    data.usage.total_tokens !== inputTokens + outputTokens
  )
    throw new Error("Inconsistent model token count.");
  const costMicros = modelCost(
    route,
    {
      inputTokens,
      cachedTokens,
      outputTokens,
      searches: 0,
      billedMicros: data.usage.billed_micros,
    },
    method === "batch",
  );
  const receipt = {
    ...pin,
    model: data.model,
    responseId: data.id,
    inputTokens,
    cachedTokens,
    outputTokens,
    costMicros,
  };
  try {
    const result = responseOutput(data);
    if ("text" in result && result.text) {
      return {
        article: articleBody.parse(JSON.parse(result.text)),
        receipt,
        error: null,
      };
    }
  } catch {
    return {
      article: null,
      receipt,
      error: "The draft did not meet the required article format.",
    };
  }
  return {
    article: null,
    receipt,
    error: "The provider did not return a complete draft.",
  };
}

async function request(
  key: string,
  id: string,
  path: string,
  body: FormData | string | null,
  signal: AbortSignal,
) {
  const response = await fetch("https://api.openai.com/v1/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + key,
      "X-Client-Request-Id": id,
      ...(typeof body === "string" && { "Content-Type": "application/json" }),
    },
    body,
    signal,
    redirect: "error",
    cache: "no-store",
  });
  const raw = await response.text();
  if (raw.includes(key)) throw new Error("Invalid response from OpenAI.");
  const data = parse(raw);
  if (!object(data)) throw new Error("Missing OpenAI response.");
  if (response.ok) return data;
  if (body && rejected.has(response.status) && object(data.error) && !data.id)
    throw new ArticleRejected("OpenAI rejected the draft request.");
  throw new Error("OpenAI request could not be confirmed.");
}

export async function generateArticle(
  key: string,
  prepared: Prepared,
  primary: ModelPin,
  fallback: ModelPin | undefined,
  fallbackKey: () => Promise<string | null>,
): Promise<ProviderResult> {
  const { id, body } = prepared;
  async function send(route: ModelPin, credential: string) {
    const response = await executeModel(
      route,
      credential,
      id,
      JSON.stringify({ ...body, model: route.model, service_tier: "default" }),
      AbortSignal.timeout(90_000),
    );
    if (response.ok)
      return articleResult(await response.json(), "managed", route);
    await response.body?.cancel();
    if (!rejected.has(response.status))
      throw new Error("Unconfirmed writing request.");
    return response.status;
  }
  let result = await send(primary, key);
  if (typeof result === "number" && fallback && fallbackAllowed(result)) {
    const backup = await fallbackKey();
    if (backup) result = await send(fallback, backup);
  }
  return typeof result === "number" ? notAccepted : result;
}

export async function batchArticle(
  key: string,
  prepared: Prepared,
): Promise<string> {
  const { id, line } = prepared;
  const signal = AbortSignal.timeout(90_000);
  const file = new FormData();
  file.set("purpose", "batch");
  file.set(
    "file",
    new Blob([line], { type: "application/jsonl" }),
    "draft.jsonl",
  );
  file.set("expires_after[anchor]", "created_at");
  file.set("expires_after[seconds]", "172800");
  const upload = await request(key, id, "files", file, signal).catch(() => {
    throw new ArticleRejected("OpenAI could not accept the batch file.");
  });
  if (!nonblank(upload.id) || !fileIdentifier.test(upload.id))
    throw new ArticleRejected("Missing batch input file.");
  const body = JSON.stringify({
    input_file_id: upload.id,
    endpoint: "/v1/responses",
    completion_window: "24h",
    output_expires_after: { anchor: "created_at", seconds: 172800 },
  });
  const batch = await request(key, id, "batches", body, signal);
  if (
    !nonblank(batch.id) ||
    !batchIdentifier.test(batch.id) ||
    batch.input_file_id !== upload.id
  )
    throw new Error("Missing OpenAI batch confirmation.");
  return batch.id;
}

export function batchResult(
  row: unknown,
  id: string,
  pin?: ModelPin,
): ProviderResult {
  if (!object(row) || row.custom_id !== id)
    throw new Error("Unexpected OpenAI batch request ID.");
  if (object(row.error) && row.error.code === "batch_expired" && !row.response)
    return {
      article: null,
      receipt: null,
      error: "The batch expired before writing started.",
    };
  const result = row.response;
  if (!object(result) || !count(result.status_code))
    throw new Error("Missing OpenAI batch receipt.");
  if (
    rejected.has(result.status_code) &&
    object(result.body) &&
    !result.body.id &&
    object(result.body.error)
  )
    return notAccepted;
  if (result.status_code !== 200 || row.error)
    throw new Error("Unconfirmed batch response.");
  return articleResult(result.body, "batch", pin);
}

export async function pollArticle(
  key: string,
  batchId: string,
  id: string,
  pin: ModelPin,
): Promise<ProviderResult | null> {
  if (!batchIdentifier.test(batchId))
    throw new Error("Invalid OpenAI batch ID.");
  const signal = AbortSignal.timeout(60_000);
  const batch = await request(key, id, "batches/" + batchId, null, signal);
  if (batch.id !== batchId || batch.endpoint !== "/v1/responses")
    throw new Error("Unexpected OpenAI batch.");
  switch (batch.status) {
    case "validating":
    case "in_progress":
    case "finalizing":
    case "cancelling":
      return null;
    case "cancelled":
    case "expired":
    case "completed":
    case "failed":
      break;
    default:
      throw new Error("Unknown OpenAI batch status.");
  }
  const file = batch.output_file_id ?? batch.error_file_id;
  if (
    !file &&
    batch.status === "failed" &&
    object(batch.request_counts) &&
    batch.request_counts.completed === 0
  )
    return notAccepted;
  if (!nonblank(file) || !fileIdentifier.test(file))
    throw new Error("Missing OpenAI batch output.");
  const row = await request(
    key,
    id,
    "files/" + file + "/content",
    null,
    signal,
  );
  return batchResult(row, id, pin);
}
