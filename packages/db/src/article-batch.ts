import { createHash } from "node:crypto";
import {
  automationModel,
  modelCost,
  monitoringEndpoint,
  nonblank,
  object,
  modelTask,
  type ModelTask,
  type ModelPin,
  type ModelAttempt,
  type ModelEffort,
  type ExecutionRole,
  type CurrentUser,
} from "@repo/contracts";
import type { Database } from "./index";
import type { ProviderScope } from "./provider-targets";
import { spendingAccess } from "./provider-access";
import { executionPlan } from "./automation";
import { pinnedModelKey } from "./model-execution";
import { modelPayload, readModelAttempt, unconfirmed } from "./model-provider";
import {
  ArticleModelError,
  ArticleUncertain,
  ArticleWait,
} from "./article-runtime";

export type ArticleBatch = {
  key: string;
  fingerprint: string;
  route: ModelPin;
  effort: ModelEffort;
  id: string | null;
  startedAt: string;
  status:
    | "uploading"
    | "submitting"
    | "pending"
    | "cancelled"
    | "completed"
    | "rejected";
  inputFile?: string;
  attempts: ModelAttempt[];
};
type Save = (batch: ArticleBatch) => Promise<void>;

const filePattern = /^file[-_][A-Za-z0-9_-]{1,200}$/;
const pollInterval = 4 * 60_000;
const maxAge = 26 * 3_600_000;
const batchId = (route: ModelPin, id: unknown): id is string =>
  nonblank(id) &&
  (route.supplier === "openai"
    ? /^batch_[A-Za-z0-9_-]{1,200}$/
    : /^msgbatch_[A-Za-z0-9_-]{1,200}$/
  ).test(id);
export function batchSupported(
  route: ModelPin,
  task: ModelTask,
  role: ExecutionRole,
) {
  return (
    task.kind === "generate" &&
    role !== "judge" &&
    automationModel(route).batch &&
    (route.supplier === "anthropic" ||
      (role === "writer" && route.supplier === "openai"))
  );
}
export function batchFingerprint(task: ModelTask, role: ExecutionRole) {
  return createHash("sha256")
    .update(
      JSON.stringify([role, task], (_, value: unknown) =>
        object(value)
          ? Object.fromEntries(
              Object.keys(value)
                .sort()
                .map((k) => [k, value[k]]),
            )
          : value,
      ),
    )
    .digest("hex");
}

export function batchPayload(batch: ArticleBatch, task: ModelTask) {
  const { route, key, effort } = batch;
  const body = modelPayload(
    route,
    task,
    effort,
    batch.attempts.at(-1)?.failure === "invalid_json",
  );
  const request = { custom_id: key };
  if (route.supplier === "anthropic")
    return JSON.stringify({ requests: [{ ...request, params: body }] });
  const line =
    JSON.stringify({ ...request, method: "POST", url: "/v1/responses", body }) +
    "\n";
  const file = new FormData();
  file.set("purpose", "batch");
  file.set(
    "file",
    new Blob([line], { type: "application/jsonl" }),
    "article.jsonl",
  );
  file.set("expires_after[anchor]", "created_at");
  file.set("expires_after[seconds]", "172800");
  return file;
}

const declined = (batch: ArticleBatch): ModelAttempt => ({
  ...unconfirmed(batch.route, Date.now() - Date.parse(batch.startedAt), null),
  failure: "rejected",
});
export function batchReceipt(
  batch: ArticleBatch,
  task: ModelTask,
  raw: string,
): ModelAttempt {
  const lines = raw.split("\n").filter((s) => s.trim());
  if (lines.length !== 1)
    throw new ArticleUncertain("Expected one batch result.");
  let row: unknown;
  try {
    row = JSON.parse(lines[0]!);
  } catch {
    throw new ArticleUncertain("Invalid batch result.");
  }
  if (!object(row) || row.custom_id !== batch.key)
    throw new ArticleUncertain("Batch result does not match this task.");
  let status = 200,
    body: unknown;
  if (batch.route.supplier === "anthropic") {
    const r = row.result;
    if (!object(r)) throw new ArticleUncertain("Missing batch result.");
    if (["expired", "canceled", "errored"].includes(String(r.type)))
      return declined(batch);
    if (r.type !== "succeeded")
      throw new ArticleUncertain("Unknown batch outcome.");
    body = r.message;
  } else {
    if (
      object(row.error) &&
      row.error.code === "batch_expired" &&
      !row.response
    )
      return declined(batch);
    if (
      row.error ||
      !object(row.response) ||
      typeof row.response.status_code !== "number"
    )
      throw new ArticleUncertain("Missing Responses batch result.");
    status = row.response.status_code;
    body = row.response.body;
  }
  const result = readModelAttempt(
    batch.route,
    task,
    status,
    body,
    Date.now() - Date.parse(batch.startedAt),
  );
  if (result.failure === "uncertain")
    throw new ArticleUncertain(
      "Batch response or usage could not be verified.",
    );
  if (result.usage) {
    result.usage.costMicros = modelCost(
      batch.route,
      { ...result.usage, searches: result.usage.searchCalls },
      true,
    );
  }
  return result;
}

function client(route: ModelPin, credential: string, key: string) {
  const endpoint = monitoringEndpoint(route.supplier, route.model, credential);
  if (
    !endpoint ||
    !(route.supplier === "openai" || route.supplier === "anthropic")
  )
    throw new ArticleModelError("Unsupported batch connection.");
  const base = endpoint.url.replace(/\/responses$/, "");
  const headers = endpoint.headers;
  if (route.supplier === "openai") headers["X-Client-Request-Id"] = key;
  return async (path: string, body: FormData | string | null) => {
    const response = await fetch(base + path, {
      headers:
        typeof body === "string"
          ? { ...headers, "Content-Type": "application/json" }
          : headers,
      body,
      method: body === null ? "GET" : "POST",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (
        body !== null &&
        [400, 401, 402, 403, 404, 413, 422, 429].includes(response.status)
      )
        throw new ArticleModelError(
          "Batch provider rejected submission (HTTP " + response.status + ").",
        );
      throw new Error("Batch service is temporarily unavailable.");
    }
    const raw = await response.text();
    if (raw.includes(credential))
      throw new ArticleUncertain("Invalid batch response.");
    return raw;
  };
}
type Client = ReturnType<typeof client>;
function objectResponse(text: string) {
  const result: unknown = JSON.parse(text);
  if (!object(result)) throw new Error("Missing batch response.");
  return result;
}

function wait(): never {
  throw new ArticleWait(
    "Waiting for batch",
    new Date(Date.now() + pollInterval),
  );
}

async function submit(
  batch: ArticleBatch,
  task: ModelTask,
  send: Client,
  save: Save,
): Promise<never> {
  const payload = batchPayload(batch, task);
  let body: string;
  if (typeof payload === "string") body = payload;
  else {
    if (!batch.inputFile) {
      await save({ ...batch, status: "uploading" });
      const upload = objectResponse(await send("/files", payload));
      if (!nonblank(upload.id) || !filePattern.test(upload.id))
        throw new ArticleModelError("Missing batch upload.");
      batch = { ...batch, status: "uploading", inputFile: upload.id };
      await save({ ...batch, status: "uploading" });
    }
    body = JSON.stringify({
      input_file_id: batch.inputFile,
      endpoint: "/v1/responses",
      completion_window: "24h",
      output_expires_after: { anchor: "created_at", seconds: 172800 },
    });
  }
  await save({ ...batch, status: "submitting" });
  try {
    const receipt = objectResponse(await send("/batches", body));
    if (
      !batchId(batch.route, receipt.id) ||
      (batch.inputFile && receipt.input_file_id !== batch.inputFile)
    )
      throw new ArticleUncertain("Batch identifier could not be verified.");
    try {
      await save({ ...batch, status: "pending", id: receipt.id });
    } catch (error) {
      await send("/batches/" + receipt.id + "/cancel", "{}").catch(() => {});
      throw error;
    }
  } catch (error) {
    if (error instanceof ArticleModelError) {
      await save({
        ...batch,
        status: "rejected",
        attempts: [...batch.attempts, declined(batch)],
      });
      throw error;
    }
    if (error instanceof ArticleWait || error instanceof ArticleUncertain)
      throw error;
    throw new ArticleUncertain(
      "No batch acknowledgement. Reconcile the existing request before retrying.",
    );
  }
  wait();
}

async function poll(batch: ArticleBatch, task: ModelTask, send: Client) {
  if (!batchId(batch.route, batch.id))
    throw new ArticleUncertain("Missing registered batch ID.");
  const path = "/batches/" + batch.id;
  const info = objectResponse(await send(path, null));
  if (info.id !== batch.id)
    throw new ArticleUncertain("Provider returned a different batch.");
  if (batch.route.supplier === "anthropic") {
    if (info.processing_status !== "ended") return null;
    return batchReceipt(batch, task, await send(path + "/results", null));
  }
  if (info.endpoint !== "/v1/responses")
    throw new ArticleUncertain("Unexpected batch endpoint.");
  if (
    !["completed", "failed", "expired", "cancelled"].includes(
      String(info.status),
    )
  )
    return null;
  const file = info.output_file_id ?? info.error_file_id;
  if (
    !file &&
    object(info.request_counts) &&
    info.request_counts.completed === 0 &&
    info.status !== "completed"
  )
    return declined(batch);
  if (!nonblank(file) || !filePattern.test(file))
    throw new ArticleUncertain("Batch ended without a usable file.");
  return batchReceipt(
    batch,
    task,
    await send("/files/" + file + "/content", null),
  );
}

export function resumeBatch(saved: ArticleBatch, key: string, digest: string) {
  if (saved.key !== key || saved.fingerprint !== digest)
    throw new ArticleUncertain("This batch belongs to a different task.");
  if (saved.status === "cancelled")
    throw new ArticleModelError("Writing batch was cancelled.");
  if (saved.status === "completed" || saved.status === "rejected") {
    const answer = saved.attempts.at(-1);
    if (!answer) throw new ArticleUncertain("Missing settled batch response.");
    return answer;
  }
  if (saved.status === "submitting")
    throw new ArticleUncertain(
      "Batch submission may already have been accepted.",
    );
  return null;
}

export async function batchModel(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  vault: string,
  task: ModelTask,
  saved: ArticleBatch | undefined,
  save: Save,
  key: string,
  role: ExecutionRole,
): Promise<ModelAttempt | null> {
  const digest = batchFingerprint(task, role);
  const existing = saved && resumeBatch(saved, key, digest);
  if (existing) return existing;
  if (task.kind !== "generate" || role === "judge") return null;
  modelTask.parse(task);
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(key))
    throw new ArticleModelError("Invalid batch request ID.");
  const access = spendingAccess(
    database,
    actor,
    scope.workspaceId,
    scope.projectId,
  );
  const config = await access("spend.write", async (tx) => {
    const plan = saved
      ? { primary: saved.route, effort: saved.effort }
      : await executionPlan(tx, scope, role);
    if (!plan || !batchSupported(plan.primary, task, role)) {
      if (saved)
        throw new ArticleUncertain(
          "This pending batch route is no longer available.",
        );
      return null;
    }
    const credential = await pinnedModelKey(tx, scope, plan.primary, vault);
    if (!credential)
      throw new ArticleModelError(
        "Batch credential is missing or has changed.",
      );
    return { credential, route: plan.primary, effort: plan.effort };
  });
  if (!config) return null;
  const { route, effort, credential } = config;
  const send = client(route, credential, key);
  const fresh = (attempts: ModelAttempt[]): ArticleBatch => ({
    key,
    route,
    effort,
    fingerprint: digest,
    id: null,
    startedAt: new Date().toISOString(),
    status: "submitting",
    attempts,
  });
  if (!saved) return submit(fresh([]), task, send, save);
  const age = Date.now() - Date.parse(saved.startedAt);
  if (!Number.isFinite(age) || age > maxAge) {
    try {
      await cancelBatch(database, actor, scope, vault, saved, save);
    } catch (error) {
      if (error instanceof ArticleWait) throw error;
    }
    throw new ArticleUncertain("No confirmed batch result after 26 hours.");
  }
  if (saved.status === "uploading") return submit(saved, task, send, save);
  let answer: ModelAttempt | null;
  try {
    answer = await poll(saved, task, send);
  } catch (error) {
    if (
      error instanceof ArticleUncertain ||
      error instanceof ArticleWait ||
      error instanceof ArticleModelError
    )
      throw error;
    wait();
  }
  if (!answer) wait();
  const attempts = [...saved.attempts, answer];
  if (
    attempts.length < 2 &&
    answer.failure &&
    ["invalid_json", "invalid_output", "truncated", "rejected"].includes(
      answer.failure,
    )
  )
    return submit(fresh(attempts), task, send, save);
  await save({
    ...saved,
    status: answer.failure ? "rejected" : "completed",
    attempts,
  });
  return answer;
}

export async function cancelBatch(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  vault: string,
  batch: ArticleBatch,
  save: Save,
): Promise<void> {
  if (batch.status !== "pending" || !batchId(batch.route, batch.id)) return;
  const access = spendingAccess(
    database,
    actor,
    scope.workspaceId,
    scope.projectId,
  );
  const credential = await access("spend.write", (tx) =>
    pinnedModelKey(tx, scope, batch.route, vault),
  );
  if (!credential)
    throw new ArticleModelError(
      "Batch credential unavailable for cancellation.",
    );
  const cancel = client(batch.route, credential, batch.key);
  const receipt = objectResponse(
    await cancel("/batches/" + batch.id + "/cancel", "{}"),
  );
  if (receipt.id !== batch.id)
    throw new ArticleUncertain("Unconfirmed batch cancellation.");
  await save({ ...batch, status: "cancelled" });
}
