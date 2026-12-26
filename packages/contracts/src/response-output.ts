import { type Citation, type SearchAction } from "./checks";
import {
  count,
  nonblank,
  object,
  records,
  safeUrl,
  type ObjectFields,
} from "./receipt-values";
import type { ModelOutput } from "./monitoring-receipt";

export function searchCount(response: ObjectFields) {
  const tools = response.tool_usage;
  if (object(tools) && object(tools.web_search))
    return tools.web_search.num_requests;
  let calls = 0;
  for (const item of records(response.output)) {
    if (item.type !== "web_search_call") continue;
    if (!object(item.action)) return null;
    switch (item.action.type) {
      case "search":
        calls++;
        break;
      case "open_page":
      case "find_in_page":
        break;
      default:
        return null;
    }
  }
  return calls;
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

function citation(
  note: ObjectFields,
  offset: number,
  length: number,
): Citation | null {
  if (note.type !== "url_citation" || !safeUrl(note.url)) return null;
  const { start_index: start, end_index: end, title } = note;
  const placed = count(start) && count(end) && start < end && end <= length;
  return {
    url: note.url,
    title: typeof title === "string" ? title : "",
    start: placed ? offset + start : 0,
    end: placed ? offset + end : 0,
  };
}

export function responseOutput(response: ObjectFields): ModelOutput {
  if (response.status !== "completed") {
    const reason = object(response.incomplete_details)
      ? response.incomplete_details.reason
      : null;
    if (reason === "content_filter") return { refused: true };
    return {
      error:
        reason === "max_output_tokens" ? "OUTPUT_LIMIT" : "RESPONSE_INCOMPLETE",
    };
  }
  let text = "";
  const citations: Citation[] = [];
  const searches: SearchAction[] = [];
  let citationsComplete: boolean | null = true;
  const domains = new Set<string>();
  for (const item of records(response.output)) {
    if (item.type === "web_search_call" && object(item.action)) {
      searches.push(searchAction(item.action));
    }
    if (item.type === "search_results" && Array.isArray(item.results)) {
      const urls = records(item.results)
        .map((result) => result.url)
        .filter(safeUrl);
      searches.push({
        type: "search",
        queries: nonblank(item.query) ? [item.query] : null,
        urls,
      });
    }
    if (item.type !== "message" || item.role !== "assistant") continue;
    for (const part of records(item.content)) {
      if (part.type === "refusal") return { refused: true };
      if (part.type !== "output_text" || typeof part.text !== "string")
        continue;
      const offset = text.length;
      text += part.text;
      if (!Array.isArray(part.annotations) && citationsComplete)
        citationsComplete = null;
      for (const note of records(part.annotations ?? [])) {
        const link = citation(note, offset, part.text.length);
        if (link) {
          if (!link.title || !link.end) citationsComplete = false;
          citations.push(link);
          continue;
        }
        citationsComplete = false;
        if (
          note.type === "url_citation" &&
          nonblank(note.domain) &&
          /^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/i.test(note.domain)
        )
          domains.add(note.domain.toLowerCase());
      }
    }
  }
  const timestamp = response.completed_at ?? response.created_at;

  return {
    text,
    citations,
    searches,
    citationsComplete,
    domains: [...domains],
    model: response.model,
    region: response.region,
    ...(count(timestamp) && {
      observedAt: new Date(timestamp * 1000).toISOString(),
    }),
  };
}
