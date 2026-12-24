import type { Citation, SearchAction } from "./checks";
import type { ObservationRoute, PriceVersion } from "./providers";
import {
  count,
  nonblank,
  object,
  records,
  safeUrl,
  type ObjectFields,
} from "./receipt-values";
import { responseOutput, searchCount } from "./response-output";
import { isRouter, monitoringProtocol } from "./monitoring-endpoints";
import {
  automationModels,
  modelCost,
  routedCostMicros,
  type ModelRoute,
} from "./model-routing";

export function matchesRoute({ supplier, model }: ModelRoute, actual: string) {
  if (actual === model) return true;
  if (supplier === "google") return actual === model + "-001";
  if (supplier === "perplexity") return "perplexity/" + actual === model;
  if (!isRouter(supplier)) return false;
  const [provider, slug] = model.split("/");
  if (!provider || !slug) return false;
  const returned = actual.startsWith(provider + "/")
    ? actual.slice(provider.length + 1)
    : actual;
  const direct = slug.startsWith("claude-")
    ? slug.replace(/(\d)\.(\d)/, "$1-$2")
    : slug;
  if (returned === slug || returned === direct) return true;
  if (provider === "google") return returned === direct + "-001";
  const version = automationModels.find(
    (m) => m.supplier === provider && m.model.startsWith(direct + "-"),
  );
  return returned === version?.model;
}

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

function chat(data: ObjectFields): ModelOutput {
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
  if (!nonblank(choice.message.content)) return { error: "ROUTER_INCOMPLETE" };
  return { text: choice.message.content, model: data.model };
}

function claude(data: ObjectFields): ModelOutput {
  if (data.stop_reason === "refusal") return { refused: true };
  if (data.stop_reason !== "end_turn" && data.stop_reason !== "stop_sequence")
    return {
      error:
        data.stop_reason === "max_tokens"
          ? "OUTPUT_LIMIT"
          : "CLAUDE_INCOMPLETE",
    };
  let text = "";
  const citations: Citation[] = [];
  const queries = new Map<string, string>();
  const searches: SearchAction[] = [];
  for (const item of records(data.content)) {
    if (
      item.type === "server_tool_use" &&
      item.name === "web_search" &&
      nonblank(item.id) &&
      object(item.input) &&
      nonblank(item.input.query)
    ) {
      queries.set(item.id, item.input.query);
    }
    if (item.type === "web_search_tool_result" && Array.isArray(item.content)) {
      const query = nonblank(item.tool_use_id)
        ? queries.get(item.tool_use_id)
        : undefined;
      searches.push({
        type: "search",
        queries: query ? [query] : null,
        urls: records(item.content)
          .map((source) => source.url)
          .filter(safeUrl),
      });
    }
    if (item.type !== "text" || typeof item.text !== "string") continue;
    const start = text.length;
    text += item.text;
    for (const note of records(item.citations ?? [])) {
      if (note.type === "web_search_result_location" && safeUrl(note.url)) {
        citations.push({
          url: note.url,
          title: nonblank(note.title) ? note.title : "",
          start,
          end: text.length,
        });
      }
    }
  }
  return {
    text,
    model: data.model,
    citations,
    searches,
    citationsComplete: citations.length > 0,
  };
}

const blocked = new Set([
  "SAFETY",
  "RECITATION",
  "BLOCKLIST",
  "PROHIBITED_CONTENT",
  "SPII",
]);
function gemini(data: ObjectFields): ModelOutput {
  if (object(data.promptFeedback) && nonblank(data.promptFeedback.blockReason))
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
  const text = records(candidate.content.parts)
    .filter((part) => part.thought !== true && nonblank(part.text))
    .map((part) => part.text)
    .join("");
  const result = { text, model: data.modelVersion };
  const grounding = candidate.groundingMetadata;
  if (!object(grounding)) return result;
  const queries = Array.isArray(grounding.webSearchQueries)
    ? grounding.webSearchQueries.filter(nonblank)
    : [];
  const links = records(grounding.groundingChunks ?? []).map(({ web }) =>
    object(web) && safeUrl(web.uri)
      ? { url: web.uri, title: nonblank(web.title) ? web.title : "" }
      : null,
  );
  const citations: Citation[] = [];
  for (const support of records(grounding.groundingSupports ?? [])) {
    if (
      !Array.isArray(support.groundingChunkIndices) ||
      !object(support.segment)
    )
      continue;
    const value = support.segment.text;
    const offset = nonblank(value) ? text.indexOf(value) : -1;
    const placed =
      offset !== -1 && nonblank(value) && text.lastIndexOf(value) === offset;
    for (const i of support.groundingChunkIndices) {
      const link = count(i) ? links[i] : null;
      if (link)
        citations.push({
          ...link,
          start: placed ? offset : 0,
          end: placed ? offset + String(value).length : 0,
        });
    }
  }
  const urls = links.flatMap((link) => (link ? [link.url] : []));
  return {
    ...result,
    citations,
    searches:
      queries.length || urls.length
        ? [{ type: "search", queries: queries.length ? queries : null, urls }]
        : [],
    citationsComplete:
      citations.length > 0 && citations.every((item) => item.end > 0),
  };
}

type Route = Pick<ObservationRoute, "supplier" | "model" | "search">;
export function monitoringId({ supplier, model }: Route, data: ObjectFields) {
  switch (monitoringProtocol(supplier, model)) {
    case "gemini":
      return data.responseId;
    case "chat":
      return data.object === "chat.completion" ? data.id : null;
    case "messages":
      return data.type === "message" && data.role === "assistant"
        ? data.id
        : null;
    case "responses":
      if (
        supplier === "openai" &&
        (!nonblank(data.id) || !/^resp_[a-zA-Z0-9_-]{1,200}$/.test(data.id))
      )
        return null;
      return data.object === "response" ? data.id : null;
    case "agent":
      return data.object === "response" ? data.id : null;
    default:
      return null;
  }
}

export function monitoringOutput(
  route: Route,
  data: ObjectFields,
): ModelOutput {
  switch (monitoringProtocol(route.supplier, route.model)) {
    case "gemini":
      return gemini(data);
    case "chat":
      return chat(data);
    case "messages":
      return claude(data);
    case "agent":
    case "responses":
      return responseOutput(data);
    default:
      return { error: "UNSUPPORTED_PLAN" };
  }
}

function tokens(route: Route, data: ObjectFields, usage: ObjectFields) {
  switch (monitoringProtocol(route.supplier, route.model)) {
    case "responses":
    case "agent": {
      const details = usage.input_tokens_details;
      if (route.supplier === "openai" && !object(details)) return null;
      const cached = object(details)
        ? (details.cached_tokens ?? details.cache_read_input_tokens ?? 0)
        : 0;
      const calls =
        route.supplier === "perplexity"
          ? records(data.output).filter((x) => x.type === "search_results")
              .length
          : searchCount(data);
      return [usage.input_tokens, usage.output_tokens, cached, calls];
    }
    case "messages": {
      const cached = usage.cache_read_input_tokens ?? 0;
      if (
        !count(usage.input_tokens) ||
        !count(cached) ||
        (usage.cache_creation_input_tokens ?? 0) !== 0
      )
        return null;
      const reported = usage.server_tool_use;
      const calls = object(reported) ? reported.web_search_requests : undefined;
      return [
        usage.input_tokens + cached,
        usage.output_tokens,
        cached,
        calls ??
          records(data.content).filter(
            (part) =>
              part.type === "server_tool_use" && part.name === "web_search",
          ).length,
      ];
    }
    case "chat": {
      const details = usage.prompt_tokens_details;
      return [
        usage.prompt_tokens,
        usage.completion_tokens,
        object(details) ? (details.cached_tokens ?? 0) : 0,
        0,
      ];
    }
    case "gemini": {
      if (!count(usage.promptTokenCount) || !count(usage.totalTokenCount))
        return null;
      const extra = usage.toolUsePromptTokenCount ?? 0;
      if (!count(extra)) return null;
      const metadata = records(data.candidates ?? [])[0]?.groundingMetadata;
      const queries =
        object(metadata) && Array.isArray(metadata.webSearchQueries)
          ? metadata.webSearchQueries.filter(nonblank)
          : [];
      return [
        usage.promptTokenCount + extra,
        usage.totalTokenCount - usage.promptTokenCount - extra,
        usage.cachedContentTokenCount ?? 0,
        queries.length,
      ];
    }
    default:
      return null;
  }
}

export function monitoringUsage(
  route: Route,
  price: Pick<PriceVersion, "input" | "output">,
  data: ObjectFields,
): Usage | null {
  const usage = data.usage ?? data.usageMetadata;
  if (!object(usage)) return null;
  const [inputTokens, outputTokens, cachedTokens, searchCalls] =
    tokens(route, data, usage) ?? [];
  if (
    !count(inputTokens) ||
    !count(outputTokens) ||
    !count(cachedTokens) ||
    cachedTokens > inputTokens ||
    !count(searchCalls)
  )
    return null;
  const actual = { inputTokens, outputTokens, cachedTokens, searchCalls };
  if (route.supplier === "perplexity") {
    const cost = usage.cost;
    if (
      !object(cost) ||
      typeof cost.total_cost !== "number" ||
      !Number.isFinite(cost.total_cost) ||
      cost.total_cost < 0 ||
      (cost.currency != null && cost.currency !== "USD")
    )
      return null;
    return { ...actual, costMicros: Math.ceil(cost.total_cost * 1_000_000) };
  }
  const billedMicros = routedCostMicros(route.supplier, usage, data.routing);
  if (
    automationModels.some(
      (m) => m.supplier === route.supplier && m.model === route.model,
    )
  ) {
    return {
      ...actual,
      costMicros: modelCost(
        route,
        { ...actual, searches: searchCalls, billedMicros },
        false,
      ),
    };
  }
  if (!isRouter(route.supplier)) return null;
  const tokenMicros = Math.ceil(
    ((inputTokens - cachedTokens) * price.input +
      (cachedTokens * price.input) / 10 +
      outputTokens * price.output) /
      1_000_000,
  );
  const searchPrice = route.model.startsWith("google/") ? 14_000 : 10_000;
  return {
    ...actual,
    costMicros: (billedMicros ?? tokenMicros) + searchCalls * searchPrice,
  };
}
