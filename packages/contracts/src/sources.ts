import { z } from "zod/mini";
import type { Answer, Capture } from "./checks";
import { hostname } from "./sites";

const optionalText = z.nullable(z.string());
const offset = z.nullable(z.int().check(z.nonnegative()));
export const answerSource = z.object({
  originalUrl: optionalText,
  destination: optionalText,
  page: optionalText,
  host: z.string(),
  path: optionalText,
  title: optionalText,
  role: z.enum(["returned", "fetched", "linked", "cited", "domain"]),
  start: offset,
  end: offset,
  firstCitation: z.boolean(),
});
export const sourceEvidence = z.object({
  queries: z.array(z.string()),
  queryState: z.enum(["captured", "partial", "unknown", "no_search"]),
  sources: z.array(answerSource),
});
export type AnswerSource = z.infer<typeof answerSource>;
export type SourceEvidence = z.infer<typeof sourceEvidence>;

type Evidence = Pick<
  Answer,
  "text" | "searches" | "searchCalls" | "citations" | "bodyLinks"
>;

const tracking =
  /^(?:utm_(?:source|medium|campaign|term|content|id|source_platform|creative_format|marketing_tactic)|gclid|fbclid|msclkid|dclid|gbraid|wbraid|mc_cid|mc_eid)$/i;
const google = /^(?:www\.)?google\.(?:com|ca|co\.in|co\.uk|com\.au)$/;

function parseUrl(value: string) {
  if (!/^https?:\/\//i.test(value) || /[\\\s\p{Cc}]/u.test(value)) return null;
  const url = URL.parse(value);
  if (!url || url.username || url.password) return null;
  url.hostname = url.hostname.replace(/\.$/, "");
  return url;
}

function trimBodyLink(raw: string) {
  let depth = 0;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === "(") depth++;
    if (raw[i] !== ")") continue;
    if (depth === 0) return raw.slice(0, i);
    depth--;
  }
  return raw;
}

function* bodyLinkSpans(text: string) {
  for (const match of text.matchAll(/\bhttps?:\/\/[^\s<>"'\x60\]]+/gi)) {
    const url = trimBodyLink(match[0].replace(/[.,!?;:]+$/, ""));
    yield { url, start: match.index, end: match.index + url.length };
  }
}

export function bodyLinks(text: string) {
  const urls = new Set<string>();
  for (const { url } of bodyLinkSpans(text)) {
    if (parseUrl(url)) urls.add(url);
  }
  return [...urls];
}

function resolve(url: URL, depth: number): URL | null {
  if (url.hostname === "vertexaisearch.cloud.google.com") return null;
  if (!google.test(url.hostname)) return url;
  if (/^\/goto(?:\/|$)/.test(url.pathname)) return null;
  if (url.pathname !== "/url") return url;
  const targets = ["url", "q"].flatMap((key) => url.searchParams.getAll(key));
  if (depth === 0 || targets.length !== 1) return null;
  const next = parseUrl(targets[0]!);
  return next && resolve(next, depth - 1);
}

function pageKey(target: URL) {
  const url = new URL(target);
  if (!/^#!?\//.test(url.hash)) url.hash = "";
  if (url.search) {
    url.search = url.search
      .slice(1)
      .split("&")
      .filter((part) => !tracking.test(part.split("=", 1)[0]!))
      .join("&");
  }
  return url.href;
}

export function canonicalPage(value: string) {
  const url = parseUrl(value);
  const destination = url && resolve(url, 2);
  return destination && pageKey(destination);
}

function collectQueries(answer: Evidence, capture: Capture | null) {
  const queries: string[] = [];
  let missing = false;
  for (const action of answer.searches) {
    if (action.type === "open_page" || action.type === "find_in_page") continue;
    const known = action.queries?.filter((query) => query.trim()) ?? [];
    if (!known.length || known.length !== action.queries?.length)
      missing = true;
    queries.push(...known);
  }
  const searched =
    capture?.searchRan ??
    (answer.searchCalls !== null ? answer.searchCalls > 0 : null);
  let queryState: SourceEvidence["queryState"] = "unknown";
  if (queries.length)
    queryState =
      missing || capture?.queriesCaptured === false ? "partial" : "captured";
  else if (!answer.searches.length && searched === false)
    queryState = "no_search";
  return { queries, queryState };
}

export function extractSources(
  answer: Evidence,
  capture: Capture | null,
): SourceEvidence {
  const sources: AnswerSource[] = [];
  const cited = new Set<string>();
  function add(
    role: AnswerSource["role"],
    originalUrl: string,
    title: string | null,
    start: number | null,
    end: number | null,
  ) {
    const original = parseUrl(originalUrl);
    if (!original) return;
    const target = resolve(original, 2);
    const page = target && pageKey(target);
    const firstCitation = role === "cited" && page !== null && !cited.has(page);
    if (firstCitation) cited.add(page);
    sources.push({
      originalUrl,
      destination: target?.href ?? null,
      page,
      host: target?.hostname ?? original.hostname,
      path: target?.pathname ?? null,
      title,
      role,
      start,
      end,
      firstCitation,
    });
  }
  for (const { type, urls } of answer.searches) {
    const fetched = type === "open_page" || type === "find_in_page";
    for (const url of urls)
      add(fetched ? "fetched" : "returned", url, null, null, null);
  }
  for (const { url, title, start, end } of answer.citations) {
    const placed = start >= 0 && end > start && end <= answer.text.length;
    add(
      "cited",
      url,
      title || null,
      placed ? start : null,
      placed ? end : null,
    );
  }
  const links = new Set(answer.bodyLinks.map(trimBodyLink));
  const unplaced = new Set(links);
  for (const { url, start, end } of bodyLinkSpans(answer.text)) {
    if (!links.has(url)) continue;
    unplaced.delete(url);
    add("linked", url, null, start, end);
  }
  for (const link of unplaced) add("linked", link, null, null, null);
  for (const domain of new Set(capture?.domains.map((d) => d.toLowerCase()))) {
    if (!hostname.safeParse(domain).success) continue;
    sources.push({
      originalUrl: null,
      destination: null,
      page: null,
      host: domain,
      path: null,
      title: null,
      role: "domain",
      start: null,
      end: null,
      firstCitation: false,
    });
  }
  return { ...collectQueries(answer, capture), sources };
}
