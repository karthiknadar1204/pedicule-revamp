import {
  proposals,
  questionKey,
  type Citation,
  type SearchAction,
} from "@repo/contracts";
import type { Analysis, RequestSpec, UsageReceipt } from "./openai";

type ObjectFields = Record<string, unknown>;

function object(value: unknown): value is ObjectFields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function records(value: unknown): ObjectFields[] {
  if (!Array.isArray(value) || !value.every(object))
    throw new Error("Invalid response items");
  return value;
}

function receipt(raw: string): ObjectFields {
  const value: unknown = JSON.parse(raw);
  if (!object(value) || value.object !== "response")
    throw new Error("Invalid response");
  return value;
}

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function cost(response: ObjectFields, input: RequestSpec): UsageReceipt | null {
  const data = response.usage;
  if (!object(data) || !object(data.input_tokens_details)) return null;
  const inputTokens = data.input_tokens;
  const outputTokens = data.output_tokens;
  const cachedTokens = data.input_tokens_details.cached_tokens;
  if (
    !count(inputTokens) ||
    !count(outputTokens) ||
    !count(cachedTokens) ||
    cachedTokens > inputTokens
  )
    return null;
  let searchCalls = 0;
  for (const item of records(response.output)) {
    if (item.type !== "web_search_call") continue;
    if (!object(item.action)) return null;
    const type = item.action.type;
    if (type === "search") searchCalls++;
    else if (type !== "open_page" && type !== "find_in_page") return null;
  }
  const prices = input.price;
  const perMillion =
    BigInt(inputTokens - cachedTokens) * BigInt(prices.input) +
    BigInt(cachedTokens) * BigInt(prices.input / 10) +
    BigInt(outputTokens) * BigInt(prices.output);
  const costMicros =
    Number((perMillion + 999_999n) / 1_000_000n) + 10_000 * searchCalls;
  if (!count(costMicros)) return null;
  return { inputTokens, cachedTokens, outputTokens, searchCalls, costMicros };
}

export function usage(raw: string, input: RequestSpec): UsageReceipt | null {
  try {
    return cost(receipt(raw), input);
  } catch {
    return null;
  }
}

function safeUrl(text: unknown): text is string {
  if (
    typeof text !== "string" ||
    !/^https?:\/\//i.test(text) ||
    /[\\\s\p{Cc}]/u.test(text)
  )
    return false;
  const url = URL.parse(text);
  return !!url && !url.username && !url.password;
}

function bodyLinks(text: string) {
  const urls = new Set<string>();
  for (const [match] of text.matchAll(/\bhttps?:\/\/[^\s<>"'\x60\]]+/gi)) {
    let url = match.replace(/[.,!?;:]+$/, "");
    if (url.endsWith(")") && !url.includes("(")) url = url.slice(0, -1);
    if (safeUrl(url)) urls.add(url);
  }
  return [...urls];
}

function nonblank(text: unknown): text is string {
  return typeof text === "string" && !!text.trim();
}

function searchAction(action: ObjectFields): SearchAction {
  if (!nonblank(action.type)) throw new Error("Missing search action");
  const urls = new Set<string>();
  if (safeUrl(action.url)) urls.add(action.url);
  if (action.sources != null) {
    for (const source of records(action.sources)) {
      if (safeUrl(source.url)) urls.add(source.url);
    }
  }
  const queries = Array.isArray(action.queries)
    ? action.queries.filter(nonblank)
    : [];
  if (!queries.length && nonblank(action.query)) queries.push(action.query);
  return {
    type: action.type,
    queries: queries.length ? queries : null,
    urls: [...urls],
  };
}

function extract(output: unknown) {
  let text = "";
  const citations: Citation[] = [];
  const searches: SearchAction[] = [];
  for (const item of records(output)) {
    if (item.type === "web_search_call" && object(item.action)) {
      searches.push(searchAction(item.action));
    }
    if (item.type !== "message" || item.role !== "assistant") continue;
    for (const part of records(item.content)) {
      if (part.type !== "output_text" || typeof part.text !== "string")
        continue;
      const offset = text.length;
      text += part.text;
      for (const note of records(part.annotations ?? [])) {
        if (note.type !== "url_citation" || !safeUrl(note.url)) continue;
        const { start_index: start, end_index: end, title } = note;
        if (
          !count(start) ||
          !count(end) ||
          start > end ||
          end > part.text.length ||
          typeof title !== "string"
        )
          continue;
        citations.push({
          url: note.url,
          title,
          start: offset + start,
          end: offset + end,
        });
      }
    }
  }
  if (!text.trim()) throw new Error("Missing answer text");
  return { text, citations, searches };
}

function phrase(text: string) {
  const normalized = questionKey(text);
  return normalized && " " + normalized + " ";
}

function matched(text: string, entities: RequestSpec["entities"]) {
  const detected = new Set<string>();
  const normalized = phrase(text);
  for (const { name, aliases, exclusions } of entities) {
    let candidate = normalized;
    for (const phraseToSkip of exclusions.map(phrase)) {
      if (phraseToSkip) candidate = candidate.replaceAll(phraseToSkip, " ");
    }
    if (
      [name, ...aliases]
        .map(phrase)
        .some((value) => value && candidate.includes(value))
    )
      detected.add(name);
  }
  return [...detected];
}

export function analyze(raw: string, input: RequestSpec): Analysis {
  const response = receipt(raw);
  const usage = cost(response, input);
  const timestamp = response.completed_at ?? response.created_at;
  if (
    response.status !== "completed" ||
    !nonblank(response.model) ||
    !count(timestamp) ||
    !usage
  )
    throw new Error("Response incomplete");
  const { text, citations, searches } = extract(response.output);
  const onboarding = input.purpose === "onboarding";
  const suggestions = onboarding ? proposals.parse(JSON.parse(text)) : null;
  return {
    answer: {
      text,
      observedModel: response.model,
      region: nonblank(response.region) ? response.region : null,
      observedAt: new Date(timestamp * 1000).toISOString(),
      inputTokens: usage.inputTokens,
      cachedTokens: usage.cachedTokens,
      outputTokens: usage.outputTokens,
      searchCalls: usage.searchCalls,
      searches,
      citations,
      bodyLinks: bodyLinks(text),
      entities: onboarding ? [] : matched(text, input.entities),
    },
    proposals: suggestions,
  };
}
