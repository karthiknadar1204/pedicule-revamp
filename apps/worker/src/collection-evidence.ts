import type { Capture, Citation, SearchAction } from "@repo/contracts";
import {
  bodyLinks,
  matched,
  nonblank,
  records,
  safeUrl,
  type ObjectFields,
} from "./answer-evidence";
import type { Completion, RequestSpec } from "./openai";

export const markets = new Map([
  ["India", { location: 2356, country: "IN" }],
  ["Canada", { location: 2124, country: "CA" }],
  ["United States", { location: 2840, country: "US" }],
  ["United Kingdom", { location: 2826, country: "GB" }],
  ["Australia", { location: 2036, country: "AU" }],
]);

const googleSearchHost = /^(?:www\.)?google\.[a-z.]+$/i;
const vertexHost = "vertexaisearch.cloud.google.com";

function article(value: unknown): value is string {
  if (!safeUrl(value)) return false;
  const { hostname, pathname } = new URL(value);
  if (hostname.replace(/\.$/, "") === vertexHost) return false;
  return !(
    /(^|\.)google\.[a-z.]+$/i.test(hostname) &&
    /^\/(?:goto|url)(?:\/|$)/i.test(pathname)
  );
}

function references(
  answer: ObjectFields,
  items: ObjectFields[],
  field: "sources" | "references",
) {
  const citations = new Map<string, Citation>();
  const domains = new Set<string>();
  let incomplete = false;
  const components = items.flatMap((item) => records(item.components ?? []));
  for (const block of [answer, ...items, ...components]) {
    for (const { url, title, domain } of records(block[field] ?? [])) {
      if (article(url)) {
        citations.set(url, {
          url,
          title: nonblank(title) ? title : "",
          start: 0,
          end: 0,
        });
        continue;
      }
      incomplete = true;
      if (!nonblank(domain)) continue;
      const host = domain.toLowerCase().replace(/\.$/, "");
      if (googleSearchHost.test(host) || host === vertexHost) continue;
      if (/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(host)) domains.add(host);
    }
  }
  return {
    citations: [...citations.values()],
    domains: [...domains],
    complete: incomplete
      ? false
      : Array.isArray(answer[field]) ||
          (items.length > 0 &&
            items.every((item) => Array.isArray(item[field])))
        ? true
        : null,
  };
}

function googleAnswer(result: ObjectFields, input: RequestSpec) {
  const mode = input.route.id === "google-mode";
  const page = safeUrl(result.check_url) && new URL(result.check_url);
  if (
    !page ||
    page.protocol !== "https:" ||
    page.pathname !== "/search" ||
    !/^(?:www\.)?google\.(?:com|ca|co\.in|co\.uk|com\.au)$/.test(
      page.hostname,
    ) ||
    page.searchParams.get("q") !== result.keyword ||
    page.searchParams.get("hl") !== input.language ||
    page.searchParams.get("gl")?.toUpperCase() !==
      markets.get(input.market)?.country ||
    (page.searchParams.get("udm") === "50") !== mode ||
    result.type !== (mode ? "ai_mode" : "organic") ||
    result.spell != null
  )
    throw new Error("Unexpected Google search");
  const items = records(result.items);
  const types = result.item_types;
  const overviews = items.filter((item) => item.type === "ai_overview");
  if (!mode && overviews.length === 0) {
    for (const group of items) {
      if (
        group.type !== "knowledge_graph" &&
        group.type !== "results_container"
      )
        continue;
      for (const child of records(group.items ?? [])) {
        if (
          child.type === "knowledge_graph_ai_overview_item" ||
          child.type === "ai_overview"
        )
          overviews.push(child);
      }
    }
  }
  if (
    !mode &&
    overviews.length === 0 &&
    items.length === result.items_count &&
    Array.isArray(types) &&
    types.every(nonblank) &&
    !types.includes("ai_overview") &&
    items.every((item) => nonblank(item.type) && types.includes(item.type)) &&
    items.some((item) => item.type === "organic" && article(item.url))
  )
    return null;
  if (overviews.length !== 1 || !overviews[0])
    throw new Error("Missing Google answer");
  return overviews[0];
}

function searchEvidence(result: ObjectFields, google: boolean): SearchAction[] {
  if (google) return [{ type: "google_search", queries: null, urls: [] }];
  const values: unknown = result.fan_out_queries;
  const queries =
    Array.isArray(values) && values.length && values.every(nonblank)
      ? values
      : null;
  const urls = records(result.search_results ?? [])
    .map((item) => item.url)
    .filter(article);
  return queries || urls.length
    ? [{ type: "web_search_results", queries, urls }]
    : [];
}

export function observation(
  result: ObjectFields,
  input: RequestSpec,
  costMicros: number,
): Completion {
  if (
    !nonblank(result.datetime) ||
    !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} [+-]\d\d:\d\d$/.test(result.datetime)
  )
    throw new Error("Missing observation time");
  const observedAt = new Date(
    result.datetime.replace(" ", "T").replace(" ", ""),
  ).toISOString();
  const google =
    input.route.id === "google-mode" || input.route.id === "google-overview";
  const block = google ? googleAnswer(result, input) : result;
  const searches = searchEvidence(result, google);
  const capture: Capture = {
    searchRan: searches.length ? true : null,
    queriesCaptured: searches.some((s) => s.queries !== null) ? true : null,
    citationsComplete: null,
    observedMarket: google ? input.market : null,
    observedLogin: null,
    domains: [],
  };
  const base = {
    costMicros,
    answer: null,
    proposals: null,
    capture,
    error: null,
  };
  if (!block) return { ...base, outcome: "no_overview" };
  const items = records(block.items ?? []);
  if (nonblank(block.refusal) || items.some((item) => item.type === "refusal"))
    return { ...base, outcome: "refused" };
  const text = nonblank(block.markdown)
    ? block.markdown
    : items
        .map((item) => (nonblank(item.markdown) ? item.markdown : item.text))
        .filter(nonblank)
        .join("\n\n");
  if (!text.trim()) throw new Error("Missing response text");
  const { citations, domains, complete } = references(
    block,
    items,
    google ? "references" : "sources",
  );
  return {
    ...base,
    outcome: "answered",
    capture: {
      ...capture,
      domains,
      citationsComplete: complete,
    },
    answer: {
      text,
      observedAt,
      observedModel: nonblank(result.model) ? result.model : null,
      region: null,
      inputTokens: null,
      outputTokens: null,
      cachedTokens: null,
      searchCalls: google ? 1 : null,
      searches,
      citations,
      bodyLinks: bodyLinks(text).filter(article),
      entities: matched(text, input.entities),
    },
  };
}
