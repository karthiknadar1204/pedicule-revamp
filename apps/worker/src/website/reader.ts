import { createHash } from "node:crypto";
import type { SiteRead } from "@repo/contracts";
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

const redirectCodes = [301, 302, 303, 307, 308];
type Rules = ReturnType<typeof robotsParser>;

function redirect(from: URL, headers: Headers, hop: number) {
  const next = headers.get("location");
  if (!next || hop >= 5) throw new SiteError("blocked", "redirect_limit");
  const url = websiteUrl(next, from);
  if (from.protocol === "https:" && url.protocol === "http:")
    throw new SiteError("blocked", "invalid_url");
  return url;
}

async function rulesFor(get: Client, page: URL) {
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

function candidate(value: string | undefined, base: URL) {
  if (!value) return null;
  try {
    const url = websiteUrl(value, base);
    return url.origin === base.origin ? url.href : null;
  } catch {
    return null;
  }
}

async function inventory(get: Client, page: URL, rules: Rules) {
  const [declared] = rules.getSitemaps();
  const href = candidate(declared ?? "/sitemap.xml", page);
  if (!href || !rules.isAllowed(href, agent) || rules.getCrawlDelay(agent))
    return [];
  const { status, body } = await get(new URL(href), "sitemap");
  if (status !== 200 || /<!DOCTYPE|<!ENTITY/i.test(body)) return [];
  const $ = load(body, { xml: true });
  const urls = new Set<string>();
  $("urlset > url > loc")
    .slice(0, 100)
    .each((_, element) => {
      const link = candidate($(element).text().trim(), page);
      if (link && rules.isAllowed(link, agent)) urls.add(link);
      return urls.size < 50;
    });
  return [...urls];
}

function clean(value: string | undefined, limit: number) {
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

function extract(page: URL, body: string, headers: Headers) {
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
  $(
    "script,style,noscript,template,form,iframe,svg,[hidden],[aria-hidden=true],[data-nosnippet]",
  ).remove();
  const meta = (selector: string) => $(selector).first().attr("content");
  const name = clean(
    meta('meta[property="og:site_name" i]') ||
      meta('meta[name="application-name" i]') ||
      $("title").first().text() ||
      $("h1").first().text(),
    160,
  );
  const description = clean(
    meta('meta[name="description" i]') ||
      meta('meta[property="og:description" i]'),
    1000,
  );
  const language = clean(
    $("html").attr("lang") || headers.get("content-language")?.split(",")[0],
    35,
  );
  const headings = $("h1,h2,h3")
    .slice(0, 12)
    .map((_, element) => clean($(element).text(), 240))
    .get();
  const canonicalUrl = candidate(
    $('link[rel~="canonical" i]').attr("href"),
    page,
  );
  $("head,nav,footer").remove();
  const excerpt = clean(
    $("h1,h2,h3,p,li")
      .slice(0, 100)
      .map((_, element) => $(element).text())
      .get()
      .join(" "),
    2000,
  );
  return {
    name,
    description,
    language,
    headings,
    canonicalUrl,
    excerpt,
    fingerprint: createHash("sha256").update(body).digest("hex"),
  };
}

export async function read(
  network: Network,
  originalUrl: string,
): Promise<SiteRead> {
  const signal = AbortSignal.timeout(12_000);
  const get = publicClient(network, signal);
  const policies = new Map<string, Rules>();
  let finalUrl: string | null = null;
  try {
    let page = websiteUrl(originalUrl);
    for (let hop = 0; ; hop++) {
      finalUrl = page.href;
      const rules = policies.get(page.origin) ?? (await rulesFor(get, page));
      policies.set(page.origin, rules);
      if (!rules.isAllowed(page.href, agent))
        throw new SiteError("blocked", "robots_denied");
      const { status, headers, body } = await get(page, "page");
      if (redirectCodes.includes(status)) {
        page = redirect(page, headers, hop);
        continue;
      }
      if ([401, 403, 429].includes(status))
        throw new SiteError("blocked", "access_denied");
      if (status !== 200) throw new SiteError("unreadable", `http_${status}`);
      const data = extract(page, body, headers);
      const complete = !!(data.name && data.description);
      const candidates = await inventory(get, page, rules).catch(() => []);
      return {
        ...data,
        originalUrl,
        finalUrl,
        candidates,
        status: !complete ? "incomplete" : hop ? "redirected" : "ready",
        reason: complete ? null : "missing_metadata",
      };
    }
  } catch (error) {
    return {
      originalUrl,
      finalUrl,
      status: error instanceof SiteError ? error.status : "unreadable",
      reason: signal.aborted
        ? "timeout"
        : error instanceof SiteError
          ? error.message
          : "network_error",
      name: null,
      description: null,
      language: null,
      canonicalUrl: null,
      headings: [],
      excerpt: null,
      fingerprint: null,
      candidates: [],
    };
  }
}
