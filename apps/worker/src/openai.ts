import type { Answer, PriceVersion, Proposals } from "@repo/contracts";

export { analyze, usage } from "./openai-receipt";

export type RequestSpec = {
  attemptId: string;
  purpose: "measurement" | "onboarding";
  question: string;
  instructions: string;
  model: string;
  search: boolean;
  market: string;
  inputTokens: number;
  outputTokens: number;
  entities: { name: string; aliases: string[]; exclusions: string[] }[];
  price: PriceVersion;
};

export type Submission =
  | { state: "pending" | "final"; id: string; raw: string }
  | { state: "rejected" | "unknown"; error: string };

export type Analysis = {
  answer: Omit<Answer, "id">;
  proposals: Proposals | null;
};

export type UsageReceipt = Pick<
  Answer,
  "inputTokens" | "cachedTokens" | "outputTokens" | "searchCalls"
> & { costMicros: number };

const endpoint = "https://api.openai.com/v1/responses";
const receiptId = /^resp_[a-zA-Z0-9_-]{1,200}$/;
const country = new Map([
  ["India", "IN"],
  ["Canada", "CA"],
  ["United States", "US"],
  ["United Kingdom", "GB"],
  ["Australia", "AU"],
]);

const field = (minLength: number, maxLength: number) => ({
  type: "string",
  minLength,
  maxLength,
});

function object(properties: Record<string, object>) {
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

const proposalFormat = {
  type: "json_schema",
  name: "website_suggestions",
  strict: true,
  schema: object({
    company: field(1, 160),
    description: field(1, 1000),
    items: {
      type: "array",
      minItems: 2,
      maxItems: 4,
      items: object({
        product: field(1, 120),
        buyer: field(1, 120),
        topic: field(1, 120),
        question: field(1, 1000),
        competitor: field(0, 120),
        evidence: field(1, 1000),
      }),
    },
  }),
};

const sources = "web_search_call.action.sources";
const rejected = new Set([400, 401, 403, 404, 413, 422, 429]);

async function request(
  key: string,
  call: { id: string } | { attemptId: string; body: string },
): Promise<Submission> {
  const read = "id" in call;
  const unknown = {
    state: "unknown",
    error: read ? "RETRIEVAL_UNCERTAIN" : "SUBMISSION_UNCERTAIN",
  } as const;
  if (read && !receiptId.test(call.id)) return unknown;

  try {
    const url = read
      ? endpoint + "/" + call.id + "?include[]=" + sources
      : endpoint;
    const response = await fetch(url, {
      method: read ? "GET" : "POST",
      headers: {
        Authorization: "Bearer " + key,
        ...(!read && {
          "Content-Type": "application/json",
          "X-Client-Request-Id": call.attemptId,
        }),
      },
      body: read ? undefined : call.body,
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
    const raw = await response.text();
    const data = JSON.parse(raw);
    if (!response.ok) {
      if (!read && rejected.has(response.status) && data?.error && !data.id)
        return {
          state: "rejected",
          error:
            data.error.code === "credit_balance_exhausted"
              ? "OPENAI_QUOTA_EXHAUSTED"
              : "OPENAI_" + response.status,
        };
      return unknown;
    }
    if (
      typeof data?.id !== "string" ||
      !receiptId.test(data.id) ||
      (read && data.id !== call.id)
    )
      return unknown;
    const final = ["completed", "incomplete", "failed", "cancelled"].includes(
      data.status,
    );
    return { state: final ? "final" : "pending", id: data.id, raw };
  } catch {
    return unknown;
  }
}

export function retrieve(id: string, key: string): Promise<Submission> {
  return request(key, { id });
}

export async function submit(
  input: RequestSpec,
  key: string,
): Promise<Submission> {
  const location = country.get(input.market);
  const onboarding = input.purpose === "onboarding";
  if (input.search && (!location || onboarding)) {
    return { state: "rejected", error: "UNSUPPORTED_PLAN" };
  }
  const options = input.search
    ? {
        tools: [
          {
            type: "web_search",
            search_context_size: "low",
            user_location: { type: "approximate", country: location },
          },
        ],
        max_tool_calls: 1,
        tool_choice: "required",
        include: [sources],
      }
    : onboarding
      ? { text: { format: proposalFormat } }
      : {};
  const bytes =
    Buffer.byteLength(input.instructions) +
    Buffer.byteLength(input.question) +
    Buffer.byteLength(JSON.stringify(options));
  if (bytes + 64 > input.inputTokens)
    return { state: "rejected", error: "INPUT_LIMIT" };
  const body = JSON.stringify({
    model: input.model,
    background: true,
    store: true,
    service_tier: "default",
    instructions: input.instructions,
    input: input.question,
    max_output_tokens: input.outputTokens,
    ...options,
  });
  return request(key, { attemptId: input.attemptId, body });
}
