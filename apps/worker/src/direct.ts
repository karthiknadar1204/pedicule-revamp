import { assessmentModel, proposals, type Capture } from "@repo/contracts";
import { assessmentEvidence, parseAssessment } from "./assessment";
import {
  bodyLinks,
  matched,
  count,
  nonblank,
  object,
  type ObjectFields,
} from "./answer-evidence";
import {
  openAIOptions,
  type Completion,
  type RequestSpec,
  type Submission,
} from "./openai";
import {
  claude,
  gemini,
  perplexity,
  openai,
  type Usage,
  type ModelOutput,
} from "./direct-models";

const endpoint = "https://api.openai.com/v1/responses";
const responseId = /^resp_[a-zA-Z0-9_-]{1,200}$/;
const rejected = new Set([400, 401, 402, 403, 404, 413, 422, 429]);
const noPlan = { state: "rejected", error: "UNSUPPORTED_PLAN" } as const;

type Request = {
  url: string;
  headers: Record<string, string>;
  body: object;
};

function create(input: RequestSpec, key: string): Request | null {
  const {
    route,
    model,
    search,
    purpose,
    question,
    instructions,
    outputTokens,
  } = input;
  if (
    route.channel !== "api" ||
    route.login !== "api-key" ||
    route.model !== model ||
    route.search !== search ||
    input.language !== "en"
  )
    return null;
  if (
    purpose === "assessment" &&
    (route.supplier !== "openai" ||
      route.id !== "nano" ||
      model !== assessmentModel ||
      search ||
      input.inputTokens !== 8192 ||
      outputTokens !== 1024 ||
      !assessmentEvidence(question).length)
  )
    return null;
  if (
    purpose === "onboarding" &&
    (route.supplier !== "openai" || route.id !== "nano")
  )
    return null;
  if (search && (route.supplier !== "openai" || route.id !== "nano-search"))
    return null;
  switch (route.supplier) {
    case "openai": {
      const options = openAIOptions(input);
      if (!options) return null;
      return {
        url: endpoint,
        headers: {
          Authorization: "Bearer " + key,
          "X-Client-Request-Id": input.attemptId,
        },
        body: {
          model,
          background: true,
          store: true,
          service_tier: "default",
          instructions,
          input: question,
          max_output_tokens: outputTokens,
          ...options,
        },
      };
    }
    case "anthropic":
      return {
        url: "https://api.anthropic.com/v1/messages",
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
        body: {
          model,
          system: instructions,
          messages: [{ role: "user", content: question }],
          max_tokens: outputTokens,
        },
      };
    case "google":
      return {
        url:
          "https://generativelanguage.googleapis.com/v1beta/models/" +
          encodeURIComponent(model) +
          ":generateContent",
        headers: { "x-goog-api-key": key },
        body: {
          systemInstruction: { parts: [{ text: instructions }] },
          contents: [{ role: "user", parts: [{ text: question }] }],
          generationConfig: {
            maxOutputTokens: outputTokens,
            candidateCount: 1,
          },
        },
      };
    case "perplexity":
      return {
        url: "https://api.perplexity.ai/v1/agent",
        headers: { Authorization: "Bearer " + key },
        body: {
          model,
          instructions,
          input: question,
          max_output_tokens: outputTokens,
          max_steps: 1,
          tool_choice: "none",
          store: false,
        },
      };
    default:
      return null;
  }
}

function receipt(input: RequestSpec, data: ObjectFields) {
  switch (input.route.supplier) {
    case "google":
      return data.responseId;
    case "anthropic":
      return data.type === "message" && data.role === "assistant"
        ? data.id
        : null;
    case "openai":
      if (!nonblank(data.id) || !responseId.test(data.id)) return null;
      return data.object === "response" ? data.id : null;
    case "perplexity":
      return data.object === "response" ? data.id : null;
  }
}

function retryDelay(headers: Headers) {
  const ms = headers.get("retry-after-ms");
  if (ms !== null) return Number(ms);
  const value = headers.get("retry-after");
  if (value === null) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return seconds * 1000;
  return Date.parse(value) - Date.now();
}

function rejection(input: RequestSpec, response: Response, code: unknown) {
  const { supplier } = input.route;
  if (supplier !== "openai")
    return supplier.toUpperCase() + "_" + response.status;
  if (code === "credit_balance_exhausted" || code === "insufficient_quota")
    return "OPENAI_QUOTA_EXHAUSTED";
  if (response.status !== 429) return "OPENAI_" + response.status;
  if (typeof code === "string" && /_(spend|usage)_limit_exceeded$/.test(code))
    return "OPENAI_SPEND_LIMIT";
  const transient = code === "rate_limit_exceeded" || code === "slow_down";
  if (
    input.purpose !== "assessment" &&
    transient &&
    response.headers.get("x-should-retry") !== "false" &&
    retryDelay(response.headers) <= 30_000
  )
    return "OPENAI_429";
  return "OPENAI_RATE_LIMIT";
}

async function request(
  input: RequestSpec,
  key: string,
  call: Request | { id: string },
): Promise<Submission> {
  const read = "id" in call;
  const unknown = {
    state: "unknown",
    error: read ? "RETRIEVAL_UNCERTAIN" : "SUBMISSION_UNCERTAIN",
  } as const;
  if (
    read &&
    (input.route.channel !== "api" ||
      input.route.supplier !== "openai" ||
      !responseId.test(call.id))
  )
    return unknown;
  const body = read ? undefined : JSON.stringify(call.body);
  if (body && Buffer.byteLength(body) + 64 > input.inputTokens)
    return { state: "rejected", error: "INPUT_LIMIT" };
  try {
    const response = await fetch(
      read
        ? endpoint + "/" + call.id + "?include[]=web_search_call.action.sources"
        : call.url,
      {
        method: read ? "GET" : "POST",
        headers: read
          ? { Authorization: "Bearer " + key }
          : { "Content-Type": "application/json", ...call.headers },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(40_000),
        cache: "no-store",
      },
    );
    const raw = await response.text();
    const data: unknown = JSON.parse(raw);
    if (!object(data)) return unknown;
    const id = receipt(input, data);
    if (!response.ok) {
      if (
        !read &&
        rejected.has(response.status) &&
        object(data.error) &&
        !id &&
        !data.id
      )
        return {
          state: "rejected",
          error: rejection(input, response, data.error.code),
        };
      return unknown;
    }
    if (
      !nonblank(id) ||
      !/^[!-~]{1,256}$/.test(id) ||
      (read && call.id !== id) ||
      raw.includes(key)
    )
      return unknown;
    if (
      input.route.supplier === "openai" &&
      (data.status === "queued" || data.status === "in_progress")
    )
      return { state: "pending", id, raw };
    return { state: "final", id, raw };
  } catch {
    return unknown;
  }
}

export async function submitDirect(
  input: RequestSpec,
  key: string,
): Promise<Submission> {
  const call = create(input, key);
  return call ? request(input, key, call) : noPlan;
}

export function retrieveDirect(
  input: RequestSpec,
  id: string,
  key: string,
): Promise<Submission> {
  return request(input, key, { id });
}

export function completeDirect(
  raw: string,
  input: RequestSpec,
  receivedAt: string | null,
): Completion {
  let cost: number | null = null;
  try {
    const data: unknown = JSON.parse(raw);
    if (!object(data) || !nonblank(receipt(input, data)))
      return rejectedAnswer("INVALID_RECEIPT", null);
    const adapters = { openai, anthropic: claude, google: gemini, perplexity };
    const { supplier, channel } = input.route;
    if (
      channel !== "api" ||
      supplier === "dataforseo" ||
      supplier === "openrouter"
    )
      return rejectedAnswer("UNSUPPORTED_PLAN", null);
    const adapter = adapters[supplier];
    const usage = adapter.usage(data, input);
    if (!usage || !count(usage.costMicros))
      return rejectedAnswer("MISSING_USAGE", null);
    cost = usage.costMicros;
    const output = adapter.extract(data);
    return finish(input, usage, output, receivedAt);
  } catch {
    return rejectedAnswer("ANALYSIS_FAILED", cost);
  }
}

function rejectedAnswer(error: string, costMicros: number | null): Completion {
  return {
    outcome: "failed",
    error,
    costMicros,
    answer: null,
    proposals: null,
    capture: null,
  };
}

function finish(
  input: RequestSpec,
  usage: Usage,
  output: ModelOutput,
  receivedAt: string | null,
): Completion {
  const { costMicros, ...tokens } = usage;
  if ("error" in output) return rejectedAnswer(output.error, costMicros);
  const searches = "searches" in output ? (output.searches ?? []) : [];
  const searchRan = usage.searchCalls > 0 || searches.length > 0;
  const actions = searches.filter((action) => action.type === "search");
  const returned = actions.filter((action) => action.queries !== null).length;
  const capture: Capture = {
    observedLogin: "api-key",
    observedMarket: null,
    domains: "domains" in output ? (output.domains ?? []) : [],
    searchRan,
    queriesCaptured: returned ? returned === actions.length : null,
    citationsComplete:
      searchRan && "citationsComplete" in output
        ? (output.citationsComplete ?? null)
        : null,
  };
  if ("refused" in output)
    return {
      outcome: "refused",
      error: null,
      costMicros,
      capture,
      answer: null,
      proposals: null,
    };
  const { text, model, region } = output;
  const observedAt = output.observedAt ?? receivedAt;
  if (!nonblank(text) || !nonblank(model) || !observedAt)
    return rejectedAnswer("INCOMPLETE_ANSWER", costMicros);
  const onboarding = input.purpose === "onboarding";
  const assessment = input.purpose === "assessment";
  if (assessment && (model !== assessmentModel || searchRan))
    return rejectedAnswer("UNEXPECTED_ASSESSMENT", costMicros);
  return {
    outcome: "answered",
    error: null,
    costMicros,
    capture,
    answer: {
      ...tokens,
      text,
      observedModel: model,
      region: nonblank(region) ? region : null,
      observedAt,
      searches,
      citations: output.citations ?? [],
      bodyLinks: bodyLinks(text),
      entities:
        input.purpose === "measurement" ? matched(text, input.entities) : [],
      ...(assessment && {
        judgments: parseAssessment(text, input.question, model),
      }),
    },
    proposals: onboarding ? proposals.parse(JSON.parse(text)) : null,
  };
}
