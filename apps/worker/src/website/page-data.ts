import { createHash } from "node:crypto";
import type { CrawlPage } from "@repo/contracts";
import { clean, visible, type PageDocument } from "./document";
import { identity } from "./scope";

type Markup = PageDocument["$"];
type Fields = Record<string, unknown>;
type Resolve = (raw: string | undefined, base: URL) => string | null;

function structured($: Markup) {
  const types = new Set<string>();
  const facts = new Set<string>();
  const categories = new Set<string>(
    $('meta[name="article:section" i],meta[property="article:section" i]')
      .map((_, el) => clean($(el).attr("content"), 120))
      .get(),
  );
  let published: string | null = null;
  let modified: string | null = null;
  let brand: string | null = null;
  function type(value: unknown) {
    if (typeof value !== "string") return;
    const name = value.split("/").pop();
    if (name && /^[a-z][\w-]{0,79}$/i.test(name) && types.size < 32)
      types.add(name);
  }
  for (const el of $(
    '[itemscope][itemtype*="schema.org/"], [vocab*="schema.org"][typeof]',
  ).slice(0, 32))
    type($(el).attr("itemtype") ?? $(el).attr("typeof"));
  const entries: unknown[] = [];
  for (const el of $('script[type="application/ld+json" i]').slice(0, 20)) {
    try {
      entries.push(JSON.parse($(el).text()));
    } catch {
      continue;
    }
  }
  for (let i = 0; i < entries.length && i < 100; i++) {
    const entry = entries[i];
    if (Array.isArray(entry)) {
      entries.push(...entry.slice(0, 100));
      continue;
    }
    if (!entry || typeof entry !== "object") continue;
    const data = entry as Fields;
    for (const key of ["@graph", "mainEntity", "offers", "brand"])
      if (data[key] && typeof data[key] === "object") entries.push(data[key]);
    const labels = [data["@type"]]
      .flat()
      .filter((t): t is string => typeof t === "string");
    labels.forEach(type);
    const field = (key: string, limit: number) =>
      typeof data[key] === "string" ? clean(data[key], limit) : null;
    const label = clean(labels[0], 80);
    if (label === "Person" || label === "Review" || label === "Comment")
      continue;
    published ??= field("datePublished", 96);
    modified ??= field("dateModified", 96);
    if (label === "Brand" || label === "Organization" || label === "WebSite")
      brand ??= field("name", 160);
    for (const key of ["category", "articleSection", "applicationCategory"]) {
      const value = field(key, 120);
      if (value) categories.add(value);
    }
    for (const key of [
      "name",
      "headline",
      "description",
      "featureList",
      "price",
      "priceCurrency",
      "availability",
      "operatingSystem",
      "serviceType",
    ]) {
      if (facts.size >= 32) break;
      const value =
        typeof data[key] === "number" ? String(data[key]) : field(key, 400);
      if (value && label) facts.add(label + " " + key + ": " + value);
    }
  }
  return {
    structuredTypes: [...types],
    structuredData: [...facts],
    categories: [...categories].slice(0, 20),
    published,
    modified,
    brand,
  };
}

function purpose(
  page: URL,
  home: boolean,
  types: string[],
  og: string | null,
  $: Markup,
): CrawlPage["purpose"] {
  if (home) return "home";
  const path = page.pathname.toLowerCase();
  const has = (pattern: RegExp) => types.some((t) => pattern.test(t));
  if (/\/(?:privacy|terms|legal|cookies)(?:[./-]|$)/.test(path)) return "other";
  if (/\/(?:pricing|prices|plans)(?:[./-]|$)/.test(path)) return "pricing";
  if (
    /\/(?:docs?|documentation|help|faq|support|knowledge-base)(?:[./-]|$)/.test(
      path,
    ) ||
    has(/^(TechArticle|APIReference)$/)
  )
    return "documentation";
  if (
    og === "article" ||
    has(/Article$|^(BlogPosting|Report|LiveBlogPosting)$/) ||
    $('meta[property="article:published_time" i]').length ||
    ($("article h1").length && $("article time[datetime]").length) ||
    /\/(?:blog|news|research|articles?|guides?|posts?)\/[^/]/.test(path)
  )
    return "article";
  if (/\/features?(?:[./-]|$)/.test(path)) return "feature";
  if (/\/services?(?:[./-]|$)/.test(path) || has(/^Service$/)) return "service";
  if (
    og === "product" ||
    has(
      /^(Product|ProductGroup|SoftwareApplication|WebApplication|MobileApplication)$/,
    ) ||
    /\/(?:products?|tools?|solutions?)(?:[./-]|$)/.test(path)
  )
    return "product";
  if (has(/^FAQPage$/)) return "documentation";
  return $("h1").length ? "landing" : "other";
}

export function extractPage(
  document: Pick<PageDocument, "$" | "page" | "headers">,
  resolve: Resolve,
  home: boolean,
  exact: boolean,
): CrawlPage {
  const { $, page, headers } = document;
  const meta = (key: string, max: number) =>
    clean(
      $(`meta[name="${key}" i],meta[property="${key}" i]`)
        .first()
        .attr("content"),
      max,
    );
  const data = structured($);
  const title = clean($("title").first().text(), 300);
  const language = clean(
    $("html").attr("lang") || headers.get("content-language")?.split(",")[0],
    50,
  );
  const base =
    URL.parse($("base[href]").first().attr("href") ?? "", page) ?? page;
  const canonical = resolve(
    $('link[rel~="canonical" i][href]').first().attr("href"),
    base,
  );
  visible($);
  $("br").replaceWith(" ");
  $("h1,h2,h3")
    .find(".block,div,[style*='display:block'],[style*='display: block']")
    .prepend(" ");
  $(
    "textarea,dialog:not([open]),[inert],[data-private],[data-sensitive],[contenteditable],.hidden,.sr-only,.testimonial,.review,.comment,[aria-hidden=true i]",
  ).remove();
  const links = new Set<string>();
  const navigation: CrawlPage["navigation"] = [];
  const robots = [
    headers.get("x-robots-tag"),
    ...$('meta[name="robots" i],meta[name="pediculebot" i]')
      .map((_, el) => $(el).attr("content"))
      .get(),
  ].join(",");
  if (!/\b(?:nofollow|none)\b/i.test(robots)) {
    for (const el of $("a[href]:not([rel~=nofollow i])").slice(0, 2000)) {
      const link = $(el);
      const url = resolve(link.attr("href"), base);
      if (!url || links.has(url)) continue;
      links.add(url);
      if (link.closest("nav,[role=navigation],header,footer").length) {
        const text = clean(link.text() || link.attr("aria-label"), 180);
        if (text) navigation.push({ url, text });
      }
      if (links.size >= 200) break;
    }
  }
  $("nav,[role=navigation],footer,[role=contentinfo]").remove();
  const h1 = clean($("h1").first().text(), 300);
  const headings: string[] = [];
  const headingLevels: (2 | 3)[] = [];
  for (const el of $("h2,h3").slice(0, 100)) {
    const text = clean($(el).text(), 300);
    if (!text) continue;
    headings.push(text);
    headingLevels.push(el.name === "h2" ? 2 : 3);
  }
  const kind = purpose(
    page,
    home,
    data.structuredTypes,
    meta("og:type", 80),
    $,
  );
  const published =
    meta("article:published_time", 96) ??
    data.published ??
    clean($("time[datetime]").first().attr("datetime"), 96);
  const modified = meta("article:modified_time", 96) ?? data.modified;
  const brand =
    meta("og:site_name", 160) ?? meta("application-name", 160) ?? data.brand;
  const description = meta("description", 1000) ?? meta("og:description", 1000);
  $("head,title,meta,link").remove();
  const segments: string[] = [];
  const nodes = $.root().contents().toArray().reverse();
  while (nodes.length) {
    const node = nodes.pop()!;
    if (node.type === "text") segments.push(node.data);
    if ("children" in node)
      for (let i = node.children.length - 1; i >= 0; i--)
        nodes.push(node.children[i]!);
  }
  const full = clean(segments.join(" "), Number.MAX_SAFE_INTEGER) ?? "";
  const wordCount =
    [title, full].filter(Boolean).join(" ").match(/\S+/g)?.length ?? 0;
  const fields = {
    ...data,
    url: identity(page).href,
    exact,
    title,
    h1,
    headings,
    headingLevels,
    description,
    language,
    canonical,
    brand,
    published,
    modified,
    purpose: kind,
    navigation,
    links: [...links],
    wordCount,
  };
  const fingerprint = createHash("sha256")
    .update(JSON.stringify(fields))
    .update(full)
    .digest("hex");
  return { ...fields, text: clean(full, 20000) ?? "", fingerprint };
}
