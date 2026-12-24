import { createHash } from "node:crypto";
import { load } from "cheerio/slim";
import {
  insideWebsite,
  normalizeWebsite,
  sourceDomain,
  type CrawlPage,
  type CrawlState,
} from "@repo/contracts";
import {
  pageRequest,
  redirect,
  redirectCodes,
  visible,
  type PageDocument,
} from "./document";
import { agent, SiteError, websiteUrl, type Network } from "./network";
import { understand } from "./understand";

const defaults = {
  maxPages: 150,
  maxDepth: 4,
  concurrency: 4,
  timeoutMs: 8000,
  maxLinks: 200,
};
const maxMaps = 16;
const asset =
  /\.(pdf|jpe?g|png|avif|gif|webp|svg|ico|bmp|zip|rar|7z|gz|tar|mp[34]|mov|avi|webm|wav|ogg|css|m?js|json|xml|txt|csv|docx?|xlsx?|pptx?|woff2?|ttf|otf|eot)$/i;
const privatePath =
  /\/(api|admin|wp-admin|wp-login\.php|wp-json|_next|auth|log-?out|sign-?out|checkout|cart|feed)(\/|$)/i;

type Policy = NonNullable<Parameters<typeof pageRequest>[1]>;
type Kind = Parameters<Policy["prepare"]>[1];
type Checkpoint = (state: CrawlState) => Promise<void>;

function pathKey(url: URL) {
  if (/%(?:2f|25|5c|3f|23|00)/i.test(url.pathname))
    throw new SiteError("blocked", "invalid_url");
  return decodeURIComponent(url.pathname)
    .normalize("NFC")
    .toLowerCase()
    .replace(/\/{2,}/g, "/")
    .replace(/\/$/, "");
}

export function publicPath(url: URL, kind: Kind) {
  const path = pathKey(url);
  if (privatePath.test(path)) throw new SiteError("blocked", "excluded");
  if (kind === "page" && asset.test(path))
    throw new SiteError("blocked", "unsupported_type");
  return path;
}

export function excludedPaths(seed: URL, exclusions: string[]) {
  return exclusions.flatMap((entry) => {
    const url = URL.parse(entry.replace(/\*$/, ""), seed.origin);
    if (!url || sourceDomain(url.hostname) !== sourceDomain(seed.hostname))
      return [];
    return [pathKey(url)];
  });
}

function sitePolicy(state: CrawlState, timeoutMs: number) {
  const seed = websiteUrl(state.url);
  const excluded = excludedPaths(seed, state.exclusions);
  let origin = seed.origin;
  let initial = true;
  const policies: Policy["policies"] = new Map();
  function prepare(input: URL, kind: Kind) {
    const url = normalizeWebsite(input.href);
    if (!url) throw new SiteError("blocked", "invalid_url");
    const alias =
      initial &&
      url.protocol === "https:" &&
      (url.hostname === seed.hostname ||
        url.hostname === "www." + seed.hostname);
    if (url.origin !== origin && !alias)
      throw new SiteError("blocked", "external_redirect");
    const path = publicPath(url, kind);
    if (kind !== "robots" && !insideWebsite(seed.href, url.href))
      throw new SiteError("blocked", "excluded");
    if (excluded.some((p) => path === p || path.startsWith(p + "/")))
      throw new SiteError("blocked", "excluded");
    if (kind === "sitemap" && !policies.get(origin)?.isAllowed(url.href, agent))
      throw new SiteError("blocked", "robots_denied");
    return url;
  }
  function lock(url: string) {
    origin = prepare(websiteUrl(url), "page").origin;
    initial = false;
  }
  function resolve(raw: string | undefined, base: URL, kind: Kind) {
    if (!raw?.trim()) return null;
    try {
      const url = prepare(websiteUrl(raw, base), kind);
      return policies.get(origin)?.isAllowed(url.href, agent) ? url.href : null;
    } catch {
      return null;
    }
  }
  return { prepare, lock, policies, timeoutMs, resolve };
}

type Scope = ReturnType<typeof sitePolicy>;

function followsLinks({ $, headers }: PageDocument) {
  return !/\b(?:nofollow|none)\b/i.test(
    [
      headers.get("x-robots-tag"),
      ...$('meta[name="robots" i],meta[name="pediculebot" i]')
        .map((_, el) => $(el).attr("content"))
        .get(),
    ].join(","),
  );
}

function capture(
  document: PageDocument,
  scope: Scope,
  previous: ReadonlyMap<string, CrawlPage>,
  maxLinks: number,
) {
  const { $, page, headers } = document;
  visible($);
  const base =
    URL.parse($("base[href]").first().attr("href") ?? "", page) ?? page;
  const targets = new Set<string>();
  if (followsLinks(document)) {
    for (const anchor of $("a[href]:not([rel~=nofollow i])").slice(0, 2000)) {
      const href = scope.resolve($(anchor).attr("href"), base, "page");
      if (href && href !== page.href) targets.add(href);
      if (targets.size === maxLinks) break;
    }
  }
  const links = [...targets];
  const canonical = scope.resolve(
    $('link[rel~="canonical" i]').attr("href"),
    base,
    "page",
  );
  $('link:not([rel~="canonical" i])').remove();
  $("[nonce]").removeAttr("nonce");
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify([
        canonical,
        headers.get("content-language"),
        $.html(),
        links,
      ]),
    )
    .digest("hex");
  const saved = previous.get(page.href);
  if (saved?.fingerprint === fingerprint) return saved;
  const data = understand(document);
  return { ...data, canonical, fingerprint, links };
}

function locations(body: string) {
  if (
    /<!DOCTYPE|<!ENTITY/i.test(body) ||
    !/<\/(urlset|sitemapindex)\s*>/i.test(body)
  )
    throw new SiteError("unreadable", "invalid_sitemap");
  const $ = load(body, { xml: true });
  const root = $.root().children();
  if (root.length !== 1 || !root.is("urlset,sitemapindex"))
    throw new SiteError("unreadable", "invalid_sitemap");
  const maps = root.is("sitemapindex");
  const urls = root
    .children(maps ? "sitemap" : "url")
    .children("loc")
    .map((_, el) => $(el).text().trim())
    .get();
  return { maps, urls };
}

async function discover(
  network: Network,
  state: CrawlState,
  scope: Scope,
  page: URL,
  hints: string[],
  limits: typeof defaults,
  checkpoint: Checkpoint,
) {
  const rules = scope.policies.get(page.origin);
  if (!rules || rules.getCrawlDelay(agent)) return;
  const maps = new Set<string>();
  const listed = new Set<string>();
  function addMap(value: string, base: URL) {
    const url = scope.resolve(value, base, "sitemap");
    if (!url || maps.has(url)) return;
    if (maps.size >= maxMaps) state.truncated = true;
    else maps.add(url);
  }
  const folder = new URL(state.url).pathname.replace(/\/+$/, "") + "/";
  const declared = rules
    .getSitemaps()
    .filter((raw) => scope.resolve(raw, page, "sitemap"));
  for (const hint of hints) addMap(hint, page);
  for (const entry of declared.length ? declared : [folder + "sitemap.xml"])
    addMap(entry, page);
  async function fetchMap(url: string) {
    const { get, failure } = pageRequest(network, scope);
    let current = new URL(url);
    try {
      for (let hop = 0; ; hop++) {
        const { status, headers, body } = await get(current, "sitemap");
        if (redirectCodes.includes(status)) {
          current = scope.prepare(redirect(current, headers, hop), "sitemap");
          continue;
        }
        if (status !== 200) throw new SiteError("unreadable", "http_" + status);
        return { url: current.href, ...locations(body) };
      }
    } catch (error) {
      return { url, reason: failure(error).reason };
    }
  }
  let processed = 0;
  while (processed < maps.size) {
    const batch = [...maps].slice(processed, processed + limits.concurrency);
    const results = await Promise.all(batch.map(fetchMap));
    processed += batch.length;
    for (const result of results) {
      if (result.reason !== undefined) {
        if (
          !declared.length &&
          result.url === new URL(folder + "sitemap.xml", page).href
        )
          addMap(folder + "sitemap_index.xml", page);
        if (result.reason !== "http_404" || declared.includes(result.url))
          state.skipped.push(result);
        continue;
      }
      state.sitemaps.push(result.url);
      const base = new URL(result.url);
      for (const raw of result.urls) {
        if (result.maps) {
          addMap(raw, base);
          continue;
        }
        const target = scope.resolve(raw, base, "page");
        if (!target || listed.has(target)) continue;
        if (listed.size === limits.maxPages) {
          state.truncated = true;
          break;
        }
        listed.add(target);
      }
    }
    if (processed < maps.size) await checkpoint(state);
  }
  state.sitemapUrls = [...listed];
}

export async function crawl(
  network: Network,
  state: CrawlState,
  checkpoint: Checkpoint,
  previous: ReadonlyMap<string, CrawlPage>,
  options: Partial<typeof defaults> & { sections?: string[] } = {},
): Promise<CrawlState> {
  const limits = { ...defaults, ...options };
  for (const key of Object.keys(defaults) as (keyof typeof defaults)[]) {
    if (
      !Number.isInteger(limits[key]) ||
      limits[key] < (key === "maxDepth" ? 0 : 1) ||
      limits[key] > defaults[key]
    )
      throw new RangeError("Invalid crawl limit: " + key);
  }
  const scope = sitePolicy(state, limits.timeoutMs);
  if (!state.initialized) {
    state.sitemaps = [];
    state.skipped = [];
    state.pending = [];
    state.pages = [];
  }
  const exists = new Set(state.pages.map((p) => p.url));
  const seen = new Set([
    ...exists,
    ...state.pending.map((p) => p.url),
    ...state.skipped.map((s) => s.url),
    state.url,
  ]);
  let admitted = state.initialized
    ? state.pages.length + state.pending.length + state.skipped.length
    : 1;
  function enqueue(url: string, depth: number) {
    if (seen.has(url)) return;
    if (admitted >= limits.maxPages || depth > limits.maxDepth) {
      state.truncated = true;
      return;
    }
    admitted++;
    seen.add(url);
    state.pending.push({ url, depth });
  }
  async function fetchPage(url: string) {
    const request = pageRequest(network, scope);
    try {
      return await request.visit(url);
    } catch (error) {
      return { url, reason: request.failure(error).reason };
    }
  }
  function add(result: Awaited<ReturnType<typeof fetchPage>>) {
    if ("reason" in result) {
      state.skipped.push(result);
      return [];
    }
    if (exists.has(result.page.href)) return [];
    const page = capture(result, scope, previous, limits.maxLinks);
    state.pages.push(page);
    exists.add(page.url);
    seen.add(page.url);
    return page.links;
  }
  if (!state.initialized) {
    const result = await fetchPage(state.url);
    const base = "reason" in result ? new URL(state.url) : result.page;
    const hints: string[] = [];
    const sections: string[] = [];
    if (!("reason" in result)) {
      scope.lock(base.href);
      for (const path of options.sections ?? []) {
        const url = scope.resolve(path, base, "page");
        if (!url) continue;
        enqueue(url, 1);
        sections.push(url + "/");
        hints.push(url + "/sitemap.xml");
      }
      if (followsLinks(result)) {
        const { $ } = result;
        hints.push(
          ...$('link[rel~="sitemap" i][href]:not([rel~="nofollow" i])')
            .slice(0, maxMaps)
            .map((_, el) => $(el).attr("href"))
            .get(),
        );
      }
    }
    const links = add(result);
    await discover(network, state, scope, base, hints, limits, checkpoint);
    for (const url of state.sitemapUrls)
      if (sections.some((prefix) => url.startsWith(prefix))) enqueue(url, 1);
    for (const url of links) enqueue(url, 1);
    for (const url of state.sitemapUrls) enqueue(url, 1);
    state.initialized = true;
    await checkpoint(state);
  } else scope.lock(state.pages[0]?.url ?? state.url);
  while (state.pending.length) {
    const batch = state.pending.slice(0, limits.concurrency);
    const results = await Promise.all(batch.map(({ url }) => fetchPage(url)));
    state.pending.splice(0, batch.length);
    results.forEach((result, i) => {
      for (const url of add(result)) enqueue(url, batch[i]!.depth + 1);
    });
    await checkpoint(state);
  }
  return state;
}
