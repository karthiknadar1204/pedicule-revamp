import type { Citation, SearchAction } from "@repo/contracts";
import {
  count,
  nonblank,
  object,
  records,
  type ObjectFields,
} from "./answer-evidence";
import { responseOutput, searchCount } from "./openai-receipt";
import type { RequestSpec } from "./openai";

export type ModelOutput =
  | { refused: true }
  | { error: string }
  | {
      text: string;
      model: unknown;
      region?: unknown;
      observedAt?: string;
      citations?: Citation[];
      domains?: string[];
      searches?: SearchAction[];
      citationsComplete?: boolean | null;
    };

export type Usage = {
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  searchCalls: number;
  costMicros: number;
};

function tokenUsage(
  input: RequestSpec,
  inputTokens: unknown,
  cachedTokens: unknown,
  outputTokens: unknown,
  searchCalls: unknown,
): Usage | null {
  if (
    !count(inputTokens) ||
    !count(cachedTokens) ||
    cachedTokens > inputTokens ||
    !count(outputTokens) ||
    !count(searchCalls)
  )
    return null;
  const prices = input.price;
  const perMillion =
    BigInt(inputTokens - cachedTokens) * BigInt(prices.input) +
    BigInt(cachedTokens) * BigInt(prices.input / 10) +
    BigInt(outputTokens) * BigInt(prices.output);
  const costMicros =
    Number((perMillion + 999_999n) / 1_000_000n) + 10_000 * searchCalls;
  return { inputTokens, cachedTokens, outputTokens, searchCalls, costMicros };
}

export const openai = {
  usage(data: ObjectFields, input: RequestSpec) {
    const usage = data.usage;
    if (!object(usage) || !object(usage.input_tokens_details)) return null;
    return tokenUsage(
      input,
      usage.input_tokens,
      usage.input_tokens_details.cached_tokens,
      usage.output_tokens,
      searchCount(data),
    );
  },
  extract: responseOutput,
};

export const openrouter = {
  usage(data: ObjectFields): Usage | null {
    const usage = data.usage;
    if (!object(usage)) return null;
    const {
      prompt_tokens: inputTokens,
      completion_tokens: outputTokens,
      prompt_tokens_details: details,
      cost,
    } = usage;
    const cachedTokens = object(details) ? (details.cached_tokens ?? 0) : 0;
    if (
      !count(inputTokens) ||
      !count(outputTokens) ||
      !count(cachedTokens) ||
      cachedTokens > inputTokens ||
      typeof cost !== "number" ||
      !Number.isFinite(cost) ||
      cost < 0
    )
      return null;
    return {
      inputTokens,
      cachedTokens,
      outputTokens,
      searchCalls: 0,
      costMicros: Math.ceil(cost * 1_000_000),
    };
  },
  extract(data: ObjectFields): ModelOutput {
    const [choice] = records(data.choices);
    if (choice?.finish_reason === "content_filter") return { refused: true };
    if (choice?.finish_reason === "length") return { error: "OUTPUT_LIMIT" };
    if (
      choice?.finish_reason !== "stop" ||
      !object(choice.message) ||
      choice.message.role !== "assistant"
    )
      return { error: "ROUTER_INCOMPLETE" };
    if (nonblank(choice.message.refusal)) return { refused: true };
    if (!nonblank(choice.message.content))
      return { error: "ROUTER_INCOMPLETE" };
    return { text: choice.message.content, model: data.model };
  },
};

export const perplexity = {
  usage(data: ObjectFields): Usage | null {
    const usage = data.usage;
    if (!object(usage) || !object(usage.cost)) return null;
    const {
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      input_tokens_details: details,
      cost,
    } = usage;
    const cachedTokens = object(details)
      ? (details.cache_read_input_tokens ?? 0)
      : 0;
    const total = cost.total_cost;
    if (
      !count(inputTokens) ||
      !count(outputTokens) ||
      !count(cachedTokens) ||
      typeof total !== "number" ||
      total < 0 ||
      (cost.currency != null && cost.currency !== "USD")
    )
      return null;
    return {
      inputTokens,
      outputTokens,
      cachedTokens,
      searchCalls: 0,
      costMicros: Math.ceil(total * 1_000_000),
    };
  },
  extract: responseOutput,
};

export const claude = {
  usage(data: ObjectFields, input: RequestSpec) {
    const usage = data.usage;
    if (!object(usage) || !count(usage.input_tokens)) return null;
    const cached = usage.cache_read_input_tokens ?? 0;
    if (!count(cached) || (usage.cache_creation_input_tokens ?? 0) !== 0)
      return null;
    return tokenUsage(
      input,
      usage.input_tokens + cached,
      cached,
      usage.output_tokens,
      0,
    );
  },
  extract(data: ObjectFields): ModelOutput {
    if (data.stop_reason === "refusal") return { refused: true };
    if (data.stop_reason !== "end_turn" && data.stop_reason !== "stop_sequence")
      return {
        error:
          data.stop_reason === "max_tokens"
            ? "OUTPUT_LIMIT"
            : "CLAUDE_INCOMPLETE",
      };
    const text = records(data.content)
      .filter((part) => part.type === "text" && nonblank(part.text))
      .map((part) => part.text)
      .join("\n");
    return { text, model: data.model };
  },
};

const blocked = new Set([
  "SAFETY",
  "RECITATION",
  "BLOCKLIST",
  "PROHIBITED_CONTENT",
  "SPII",
]);

export const gemini = {
  usage(data: ObjectFields, input: RequestSpec) {
    const usage = data.usageMetadata;
    if (
      !object(usage) ||
      !count(usage.promptTokenCount) ||
      !count(usage.totalTokenCount) ||
      (usage.toolUsePromptTokenCount ?? 0) !== 0
    )
      return null;
    return tokenUsage(
      input,
      usage.promptTokenCount,
      usage.cachedContentTokenCount ?? 0,
      usage.totalTokenCount - usage.promptTokenCount,
      0,
    );
  },
  extract(data: ObjectFields): ModelOutput {
    if (
      object(data.promptFeedback) &&
      nonblank(data.promptFeedback.blockReason)
    )
      return { refused: true };
    const [candidate] = records(data.candidates);
    if (!candidate || !nonblank(candidate.finishReason))
      return { error: "GEMINI_INCOMPLETE" };
    if (blocked.has(candidate.finishReason)) return { refused: true };
    if (candidate.finishReason !== "STOP" || !object(candidate.content))
      return {
        error:
          candidate.finishReason === "MAX_TOKENS"
            ? "OUTPUT_LIMIT"
            : "GEMINI_INCOMPLETE",
      };
    if (candidate.groundingMetadata) return { error: "UNEXPECTED_GROUNDING" };
    const text = records(candidate.content.parts)
      .filter((part) => part.thought !== true && nonblank(part.text))
      .map((part) => part.text)
      .join("");
    return { text, model: data.modelVersion };
  },
};
