import { load } from "cheerio/slim";
import type { CrawlPage } from "@repo/contracts";
import {
  pageRequest,
  redirect,
  redirectCodes,
  type PageDocument,
} from "./document";
import { network, SiteError, type Network } from "./network";
import { extractPage } from "./page-data";
import { siteScope, type SiteScope } from "./scope";

export { guardedFetch } from "./network";
export { renderDocument } from "./scope";
export { buildDigest } from "./digest";

const sampleBytes = 400_000;
const pageLimit = 150;
const depthLimit = 4;
const concurrency = 4;
const locationLimit = Math.max(1000, 5 * pageLimit);
const childrenLimit = 50;

type MapTarget = { url: string; child: boolean };
type Target = { url: string; depth: number };
type Skip = { url: string; reason: string };
export type CrawlCursor = {
  home: CrawlPage;
  maps: MapTarget[];
  visitedMaps: string[];
  locations: string[];
  pending: Target[];
  seen: string[];
  read: string[];
  titles: string[];
  source: "sitemap" | "bfs";
  truncated: boolean;
};

export type CrawlBatch = {
  cursor: CrawlCursor | null;
  pages: CrawlPage[];
  home: CrawlPage | null;
  skipped: Skip[];
  source: "sitemap" | "bfs" | "repo";
  notes: string[];
  truncated: boolean;
  unreachable: boolean;
  denied: boolean;
};

function start(cursor: CrawlCursor | null): CrawlBatch {
  return {
    cursor,
    pages: [],
    home: null,
    skipped: [],
    source: cursor?.source ?? "sitemap",
    notes: [],
    truncated: cursor?.truncated ?? false,
    unreachable: false,
    denied: false,
  };
}

function pageData(scope: SiteScope, document: PageDocument, home: boolean) {
  if (!document.body.trim()) throw new SiteError("unreadable", "empty_page");
  if (home) scope.lock(document.page);
  return extractPage(
    document,
    (raw, base) => scope.resolve(raw, base, "page"),
    home,
    true,
  );
}

export async function websiteHome(
  site: string,
  net: Network = network,
  exclusions: string[] = [],
) {
  const scope = siteScope(site, exclusions, null);
  const request = pageRequest(net, { ...scope, sampleBytes });
  const document = await request.visit(scope.root.href.replace(/\/?$/, "/"));
  return {
    html: document.body,
    url: document.page.href,
    page: pageData(scope, document, true),
  };
}

async function readPage(
  net: Network,
  scope: SiteScope,
  url: string,
  home: boolean,
) {
  const request = pageRequest(net, { ...scope, sampleBytes });
  try {
    const document = await request.visit(url);
    const page = pageData(scope, document, home);
    return { page, rules: document.rules, partial: document.partial };
  } catch (error) {
    const { reason } = request.failure(error);
    return {
      url,
      reason:
        reason === "access_denied"
          ? "http_" + request.trace.httpStatus
          : reason,
    };
  }
}

async function begin(net: Network, scope: SiteScope): Promise<CrawlBatch> {
  const result = start(null);
  const home = await readPage(net, scope, scope.root.href, true);
  if (!home.page) {
    result.skipped.push({ url: home.url, reason: home.reason });
    result.denied = [
      "robots_denied",
      "crawl_delay",
      "private_destination",
      "private_query",
      "invalid_url",
      "excluded",
      "external_redirect",
      "redirect_limit",
    ].includes(home.reason);
    result.unreachable =
      home.reason === "network_error" ||
      home.reason === "timeout" ||
      /^http_[345]\d{2}$/.test(home.reason);
    result.notes.push(
      result.denied
        ? "The website policy or verified scope prevented a homepage read."
        : "The homepage could not be read. Check its availability and HTTP response.",
    );
    result.source = "bfs";
    return result;
  }
  const base = new URL(home.page.url);
  const declared = home.rules
    .getSitemaps()
    .flatMap((raw) => scope.resolve(raw, base, "sitemap") ?? []);
  const conventional = [
    "sitemap.xml",
    "sitemap_index.xml",
    "wp-sitemap.xml",
  ].flatMap(
    (name) =>
      scope.resolve(
        scope.root.pathname.replace(/\/$/, "") + "/" + name,
        base,
        "sitemap",
      ) ?? [],
  );
  const urls = [...new Set(declared.length ? declared : conventional)];
  result.home = home.page;
  const cursor: CrawlCursor = {
    home: home.page,
    maps: urls.slice(0, childrenLimit).map((url) => ({ url, child: false })),
    visitedMaps: [],
    locations: [],
    pending: [],
    seen: [],
    read: [],
    titles: [],
    source: "sitemap",
    truncated: home.partial || urls.length > childrenLimit,
  };
  if (!cursor.maps.length) fallback(cursor, result);
  return finishBatch(cursor, result);
}

async function readMap(net: Network, scope: SiteScope, url: string) {
  const request = pageRequest(net, { ...scope, sampleBytes });
  try {
    let current = new URL(url);
    for (let hop = 0; ; hop++) {
      const { status, headers, body, partial } = await request.get(
        current,
        "sitemap",
      );
      if (redirectCodes.includes(status)) {
        current = scope.prepare(redirect(current, headers, hop), "sitemap");
        continue;
      }
      if (status !== 200) throw new SiteError("unreadable", "http_" + status);
      if (
        /<!DOCTYPE|<!ENTITY/i.test(body) ||
        (!partial && !/<\/(urlset|sitemapindex)\s*>/i.test(body))
      )
        throw new SiteError("unreadable", "invalid_sitemap");
      const end = "</loc>";
      const complete = partial
        ? body.slice(0, body.lastIndexOf(end) + end.length)
        : body;
      const $ = load(complete, { xml: true });
      const root = $.root().children();
      if (root.length !== 1 || !root.is("sitemapindex,urlset"))
        throw new SiteError("unreadable", "invalid_sitemap");
      const index = root.is("sitemapindex");
      const entries = root
        .children(index ? "sitemap" : "url")
        .children("loc")
        .map((_, el) => $(el).text().trim())
        .get();
      return { index, entries, current, partial };
    }
  } catch (error) {
    return { url, reason: request.failure(error).reason };
  }
}

async function maps(
  net: Network,
  scope: SiteScope,
  cursor: CrawlCursor,
  result: CrawlBatch,
) {
  const size = cursor.maps[0]!.child
    ? Math.min(concurrency, cursor.maps.filter((target) => target.child).length)
    : 1;
  const batch = cursor.maps.splice(0, size);
  const responses = await Promise.all(
    batch.map((target) => readMap(net, scope, target.url)),
  );
  const visited = new Set([...cursor.visitedMaps, ...batch.map((t) => t.url)]);
  const queued = new Set([...visited, ...cursor.maps.map((t) => t.url)]);
  const candidates = new Set(cursor.locations);
  for (const [i, response] of responses.entries()) {
    if (!response.entries) {
      if (response.reason !== "http_404")
        result.skipped.push({ url: response.url, reason: response.reason });
      continue;
    }
    if (response.partial) cursor.truncated = true;
    if (response.index) {
      if (batch[i]!.child || response.entries.length > childrenLimit)
        cursor.truncated = true;
      if (batch[i]!.child) continue;
      const children: MapTarget[] = [];
      for (const raw of response.entries.slice(0, childrenLimit)) {
        const url = scope.resolve(raw, response.current, "sitemap");
        if (!url || queued.has(url)) continue;
        if (queued.size >= pageLimit) {
          cursor.truncated = true;
          break;
        }
        queued.add(url);
        children.push({ url, child: true });
      }
      cursor.maps.unshift(...children);
      continue;
    }
    for (const raw of response.entries) {
      const url = scope.resolve(raw, response.current, "page");
      if (!url) continue;
      if (candidates.size >= locationLimit) {
        cursor.truncated = true;
        break;
      }
      candidates.add(url);
    }
  }
  cursor.visitedMaps = [...visited];
  cursor.locations = [...candidates];
  if (cursor.maps.length && candidates.size < locationLimit) return;
  cursor.maps = [];
  if (!candidates.size) return fallback(cursor, result);
  if (candidates.size > pageLimit) {
    cursor.truncated = true;
    result.notes.push(
      `The sitemap listed ${candidates.size} eligible pages. Only the first ${pageLimit} were selected.`,
    );
  }
  cursor.pending = cursor.locations
    .slice(0, pageLimit)
    .map((url) => ({ url, depth: 0 }));
  cursor.locations = [];
}

function enqueue(cursor: CrawlCursor, page: CrawlPage, depth: number) {
  const seen = new Set([
    ...cursor.seen,
    ...cursor.read,
    ...cursor.pending.map((t) => t.url),
  ]);
  for (const url of page.links) {
    if (seen.has(url)) continue;
    if (depth > depthLimit || seen.size >= locationLimit) {
      cursor.truncated = true;
      break;
    }
    cursor.pending.push({ url, depth });
  }
}

function accept(
  cursor: CrawlCursor,
  result: CrawlBatch,
  page: CrawlPage,
  depth: number,
) {
  if (cursor.read.includes(page.url)) return;
  result.pages.push(page);
  cursor.read.push(page.url);
  if (page.title) cursor.titles.push(page.title.trim().toLowerCase());
  if (cursor.source === "bfs") enqueue(cursor, page, depth + 1);
}

function fallback(cursor: CrawlCursor, result: CrawlBatch) {
  cursor.source = "bfs";
  result.notes.push(
    cursor.seen.length
      ? "No sitemap pages were readable. Following homepage links instead."
      : "No usable sitemap was found. Following homepage links instead.",
  );
  cursor.seen = [];
  accept(cursor, result, cursor.home, 0);
}

async function pages(
  net: Network,
  scope: SiteScope,
  cursor: CrawlCursor,
  result: CrawlBatch,
) {
  const depth = cursor.pending[0]!.depth;
  const size = Math.min(
    pageLimit - cursor.read.length,
    concurrency,
    cursor.pending.filter((t) => t.depth === depth).length,
  );
  const batch = cursor.pending.splice(0, size);
  const responses = await Promise.all(
    batch.map(({ url }) =>
      url === cursor.home.url
        ? { page: cursor.home, partial: false }
        : readPage(net, scope, url, false),
    ),
  );
  cursor.seen.push(...batch.map((t) => t.url));
  for (const response of responses) {
    if (response.partial) cursor.truncated = true;
    if (response.page) accept(cursor, result, response.page, depth);
    else result.skipped.push({ url: response.url, reason: response.reason });
  }
  if (
    !cursor.pending.length &&
    cursor.source === "sitemap" &&
    !cursor.read.length
  )
    fallback(cursor, result);
}

function finishBatch(cursor: CrawlCursor, result: CrawlBatch) {
  result.source = cursor.source;
  result.truncated = cursor.truncated;
  if (
    cursor.read.length < pageLimit &&
    (cursor.maps.length || cursor.pending.length)
  ) {
    result.cursor = cursor;
    return result;
  }
  result.cursor = null;
  if (cursor.read.length === pageLimit) result.truncated = true;
  if (result.truncated)
    result.notes.push(
      `Coverage is limited to ${pageLimit} pages, one level of child sitemaps, ${depthLimit} levels of links and ${sampleBytes} bytes per document.`,
    );
  if (
    cursor.titles.length >= 4 &&
    new Set(cursor.titles).size <= cursor.titles.length / 4
  )
    result.notes.push(
      "Many pages share a title. Content loaded by browser scripts may be missing.",
    );
  return result;
}

export async function crawlBatch(
  url: string,
  exclusions: string[],
  cursor: CrawlCursor | null,
  net: Network = network,
): Promise<CrawlBatch> {
  const scope = siteScope(url, exclusions, cursor?.home.url ?? null);
  if (!cursor) return begin(net, scope);
  const result = start(cursor);
  const home = new URL(cursor.home.url);
  try {
    await scope.refresh(net, home);
    if (!scope.resolve(home.href, home, "page"))
      throw new SiteError("blocked", "robots_denied");
  } catch (error) {
    if (!(error instanceof SiteError) || error.status !== "blocked")
      throw error;
    result.denied = true;
    result.cursor = null;
    result.skipped.push({ url: home.href, reason: error.message });
    result.notes.push("Website policy changed during the read.");
    return result;
  }
  const next = structuredClone(cursor);
  if (next.maps.length) await maps(net, scope, next, result);
  else await pages(net, scope, next, result);
  return finishBatch(next, result);
}
export { repositoryCrawl, type RepositorySource } from "./repository";
export { qualifyWebsite, websiteAge } from "./qualification";
