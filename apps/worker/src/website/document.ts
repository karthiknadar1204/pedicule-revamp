import type { PageAudit } from "@repo/contracts";
import { load } from "cheerio/slim";
import robotsParser from "robots-parser";
import {
  agent,
  publicClient,
  SiteError,
  websiteUrl,
  type Client,
  type Network,
} from "./network";

export const redirectCodes = [301, 302, 303, 307, 308];
export type Rules = ReturnType<typeof robotsParser>;

export function redirect(from: URL, headers: Headers, hop: number) {
  const next = headers.get("location");
  if (!next || hop >= 5) throw new SiteError("blocked", "redirect_limit");
  const url = websiteUrl(next, from);
  if (from.protocol === "https:" && url.protocol === "http:")
    throw new SiteError("blocked", "invalid_url");
  return url;
}

export async function rulesFor(get: Client, page: URL): Promise<Rules> {
  const initial = new URL("/robots.txt", page);
  let url = initial;
  for (let hop = 0; ; hop++) {
    const { status, headers, body } = await get(url, "robots");
    if (redirectCodes.includes(status)) {
      url = redirect(url, headers, hop);
      continue;
    }
    if (![200, 404, 410].includes(status))
      throw new SiteError("blocked", "robots_denied");
    return robotsParser(initial.href, body);
  }
}

export function candidate(value: string | undefined, base: URL) {
  if (!value) return null;
  try {
    const url = websiteUrl(value, base);
    return url.origin === base.origin ? url.href : null;
  } catch {
    return null;
  }
}

export function clean(value: string | undefined, limit: number) {
  return (
    value
      ?.replaceAll("\u0000", "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, limit)
      .replace(/[\uD800-\uDFFF]/gu, "")
      .trimEnd() || null
  );
}

export function pageRequest(
  network: Network,
  crawl?: {
    timeoutMs: number;
    sampleBytes?: number;
    policies: Map<string, Rules>;
    prepare: (url: URL, resource: "robots" | "page" | "sitemap") => URL;
  },
) {
  const trace: Pick<PageAudit, "finalUrl" | "httpStatus" | "redirects"> & {
    allowed: boolean | null;
  } = { finalUrl: null, httpStatus: null, redirects: [], allowed: null };
  const signal = AbortSignal.timeout(crawl?.timeoutMs ?? 12_000);
  const client = publicClient(network, signal, crawl?.sampleBytes);
  const get: Client = (url, resource) => {
    if (crawl && (resource === "robots" || resource === "sitemap"))
      return client(crawl.prepare(url, resource), resource);
    return client(url, resource);
  };
  async function visit(originalUrl: string): Promise<PageDocument> {
    const policies = crawl?.policies ?? new Map<string, Rules>();
    let page = websiteUrl(originalUrl);
    for (let hop = 0; ; hop++) {
      if (crawl) {
        const slash = page.pathname.endsWith("/");
        page = crawl.prepare(page, "page");
        if (slash && !page.pathname.endsWith("/")) page.pathname += "/";
      }
      trace.finalUrl = page.href;
      trace.httpStatus = null;
      trace.allowed = null;
      const previous = policies.get(page.origin);
      const rules = previous ?? (await rulesFor(get, page));
      policies.set(page.origin, rules);
      trace.allowed = rules.isAllowed(page.href, agent) ?? false;
      if (!trace.allowed) throw new SiteError("blocked", "robots_denied");
      if ((crawl ? rules : previous)?.getCrawlDelay(agent))
        throw new SiteError("blocked", "crawl_delay");
      const { status, headers, body, partial } = await get(page, "page").catch(
        (error) => {
          if (
            error instanceof SiteError &&
            ["too_large", "unsupported_type"].includes(error.message)
          )
            trace.httpStatus = 200;
          throw error;
        },
      );
      trace.httpStatus = status;
      if (redirectCodes.includes(status)) {
        const next = redirect(page, headers, hop);
        trace.redirects.push({
          from: page.href,
          to: next.href,
          status,
          observedAt: new Date().toISOString(),
        });
        page = next;
        continue;
      }
      if ([401, 403, 429].includes(status))
        throw new SiteError("blocked", "access_denied");
      if (status !== 200) throw new SiteError("unreadable", `http_${status}`);

      const $ = load(body);
      const robots = [
        headers.get("x-robots-tag"),
        ...$('meta[name="robots" i],meta[name="pediculebot" i]')
          .map((_i, el) => $(el).attr("content"))
          .get(),
      ].join(",");
      if (
        /\b(?:noarchive|nosnippet|noindex|none)\b|\bmax-snippet:\s*0\b/i.test(
          robots,
        )
      )
        throw new SiteError("blocked", "robots_denied");

      return { $, page, rules, headers, body, partial };
    }
  }
  function failure(error: unknown) {
    const status =
      error instanceof SiteError ? error.status : ("unreadable" as const);
    const reason = signal.aborted
      ? "timeout"
      : error instanceof SiteError
        ? error.message
        : "network_error";
    return { status, reason };
  }
  return { visit, trace, get, failure };
}

export function visible($: ReturnType<typeof load>) {
  $("[style]").each((_, element) => {
    const style = $(element).attr("style") ?? "";
    if (
      /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(style)
    )
      $(element).remove();
  });
  $(
    "script,style,noscript,template,form,iframe,svg,[hidden],[aria-hidden=true],[data-nosnippet]",
  ).remove();
}

export type PageDocument = {
  $: ReturnType<typeof load>;
  page: URL;
  rules: Rules;
  body: string;
  partial: boolean;
  headers: Headers;
};

export async function inventory(get: Client, page: URL, rules: Rules) {
  const unavailable = { urls: [] as string[], complete: false, source: null };
  const declarations = rules.getSitemaps();
  const href = candidate(declarations[0] ?? "/sitemap.xml", page);
  if (!href || !rules.isAllowed(href, agent) || rules.getCrawlDelay(agent))
    return unavailable;
  try {
    const { status, body } = await get(new URL(href), "sitemap");
    if (
      status !== 200 ||
      /<!DOCTYPE|<!ENTITY/i.test(body) ||
      !/<\/urlset\s*>/i.test(body)
    )
      return unavailable;
    const $ = load(body, { xml: true });
    const locations = $("urlset > url > loc");
    const urls = new Set<string>();
    let complete =
      declarations.length <= 1 &&
      locations.length > 0 &&
      locations.length <= 50 &&
      $("urlset > url").length === locations.length;
    for (const el of locations.slice(0, 100)) {
      const url = candidate($(el).text().trim(), page);
      if (!url || !rules.isAllowed(url, agent)) {
        complete = false;
        continue;
      }
      urls.add(url);
      if (urls.size === 50) break;
    }
    return { urls: [...urls], complete, source: href };
  } catch {
    return unavailable;
  }
}
