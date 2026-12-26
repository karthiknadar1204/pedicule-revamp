import {
  matchesRoute,
  monitoringEndpoint,
  monitoringId,
  monitoringUsage,
  nonblank,
  object,
  reconcileWorkflow,
  utilityTarget,
  verificationBody,
  type PriceVersion,
  type Supplier,
  type Usage,
} from "@repo/contracts";
import { modelAccess, validVerification } from "./verify-provider";

export type ProviderCall = {
  operationId: string;
  key: string;
  supplier: Supplier;
  model: string;
  price: PriceVersion;
  proof: string;
};

export type ProviderOutcome =
  | { status: "accepted"; responseId: string; usage: Usage; valid: boolean }
  | { status: "pending"; responseId: string }
  | { status: "rejected" | "retry" | "uncertain" };

export type WorkflowProvider = {
  probe: (call: ProviderCall) => Promise<"ready" | "retry" | "rejected">;
  submit: (call: ProviderCall) => Promise<ProviderOutcome>;
  recover: (call: ProviderCall, responseId: string) => Promise<ProviderOutcome>;
};

const uncertain = { status: "uncertain" } as const;
const rejected = { status: "rejected" } as const;

function supported({ supplier, model, key }: ProviderCall) {
  return (
    nonblank(key) &&
    utilityTarget({ supplier, model, search: false, channel: "api" })
  );
}

export function verificationPayload({
  supplier,
  model,
  operationId,
  proof,
}: ProviderCall) {
  const body = verificationBody(supplier, model, false);
  if (!body || !nonblank(operationId) || !nonblank(proof)) return null;
  if (supplier !== "openai") return body;
  return {
    ...body,
    background: true,
    store: true,
    service_tier: "default",
    metadata: { operationId, proof },
  };
}

export function workflowReceipt(
  call: ProviderCall,
  expectedId: string | null,
  status: number,
  data: unknown,
): ProviderOutcome {
  if (!object(data)) return uncertain;
  if (status < 200 || status >= 300) {
    if (
      expectedId !== null ||
      data.id ||
      data.responseId ||
      data.response_id ||
      data.usage ||
      data.usageMetadata ||
      !object(data.error)
    )
      return uncertain;
    if (status === 429) {
      const { code, type, status: reason } = data.error;
      if (code === "insufficient_quota" || code === "credit_balance_exhausted")
        return rejected;
      const limited =
        code === "rate_limit_exceeded" ||
        code === "slow_down" ||
        type === "rate_limit_error" ||
        reason === "RESOURCE_EXHAUSTED";
      return limited ? { status: "retry" } : uncertain;
    }
    return [400, 401, 402, 403, 404, 413, 422].includes(status)
      ? rejected
      : uncertain;
  }

  const { supplier, model, operationId, proof } = call;
  const route = { supplier, model, search: false };
  const responseId = monitoringId(route, data);
  const actual = supplier === "google" ? data.modelVersion : data.model;
  if (
    !nonblank(responseId) ||
    !/^[!-~]{1,256}$/.test(responseId) ||
    responseId.includes(call.key) ||
    (expectedId !== null && responseId !== expectedId) ||
    !nonblank(actual) ||
    !matchesRoute(route, actual)
  )
    return uncertain;
  if (supplier === "openai") {
    if (
      !object(data.metadata) ||
      data.metadata.operationId !== operationId ||
      data.metadata.proof !== proof
    )
      return uncertain;
    if (data.status === "queued" || data.status === "in_progress")
      return { status: "pending", responseId };
  }

  try {
    const usage = monitoringUsage(route, call.price, data);
    if (!usage) return uncertain;
    return {
      status: "accepted",
      responseId,
      usage,
      valid: validVerification(route, data, usage),
    };
  } catch {
    return uncertain;
  }
}

type Accepted = Extract<ProviderOutcome, { status: "accepted" }>;

export async function requestWorkflow<T>(
  call: ProviderCall,
  expectedId: string | null,
  payload: object | null,
  timeout: number,
  accepted: (receipt: Accepted, data: unknown) => T,
): Promise<Exclude<ProviderOutcome, Accepted> | T> {
  const recover = expectedId !== null;
  const invalid = recover ? uncertain : rejected;
  if (!supported(call) || !nonblank(call.operationId) || !nonblank(call.proof))
    return invalid;
  if (
    recover &&
    (call.supplier !== "openai" ||
      !reconcileWorkflow.safeParse({ responseId: expectedId }).success)
  )
    return uncertain;
  const endpoint = monitoringEndpoint(call.supplier, call.model, call.key);
  if (!endpoint || (!recover && !payload)) return invalid;
  const { headers, url } = endpoint;
  if (!recover) {
    headers["Content-Type"] = "application/json";
    if (call.supplier === "openai")
      headers["X-Client-Request-Id"] = call.operationId;
  }
  try {
    const response = await fetch(recover ? url + "/" + expectedId : url, {
      method: recover ? "GET" : "POST",
      headers,
      body: recover ? undefined : JSON.stringify(payload),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(timeout),
    });
    const data: unknown = await response.json();
    const result = workflowReceipt(call, expectedId, response.status, data);
    if (result.status === "accepted") return accepted(result, data);
    if (
      result.status === "retry" &&
      response.headers.get("x-should-retry") === "false"
    )
      return rejected;
    return result;
  } catch {
    return uncertain;
  }
}

function request(call: ProviderCall, expectedId: string | null) {
  return requestWorkflow(
    call,
    expectedId,
    verificationPayload(call),
    20_000,
    (receipt) => receipt,
  );
}

export const workflowProvider: WorkflowProvider = {
  async probe(call) {
    if (!supported(call)) return "rejected";
    try {
      return await modelAccess(call.supplier, call.key, call.model);
    } catch {
      return "retry";
    }
  },
  submit: (call) => request(call, null),
  recover: (call, responseId) => request(call, responseId),
};
