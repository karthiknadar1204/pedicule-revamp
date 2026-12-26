import { posix } from "node:path";
import { createHash } from "node:crypto";
import { load } from "cheerio/slim";
import type { CrawlPage, SiteDigest } from "@repo/contracts";
import type { CrawlBatch } from "./crawl";
import { buildDigest } from "./digest";
import { clean } from "./document";
import { extractPage } from "./page-data";
import { siteScope } from "./scope";
import { websiteUrl } from "./network";

export type RepositorySource = {
  files: { path: string; size: number }[];
  read(path: string): Promise<string | null>;
};
type Plan = { path: string; slug: string; exact: boolean };
const maxBytes = 400_000;
const markdown = /\.(mdx?|markdown|svx)$/i;
const staticPage = /\.html?$/i;
const ignored =
  /(^|\/)(?:\.[^/]*|node_modules|vendor|bower_components|__tests__|tests?|fixtures|coverage|e2e|cypress|playwright|examples?|storybook-static|_(?!posts\/)[^/]+)\//i;
const notPage =
  /(^|\/)(?:(?:404|500|not-?found|google[0-9a-f]+|yandex_[0-9a-f]+|BingSiteAuth)\.html?|(?:readme|license|licence|contributing|security|changelog|code_of_conduct|agents|claude)\.mdx?)$/i;

function order(a: string, b: string) {
  return a.split("/").length - b.split("/").length || a.localeCompare(b);
}

function filesToRoutes(files: string[], router: boolean) {
  const groups = new Map<string, Plan[]>();
  for (const path of files) {
    const parts = path.match(
      /^(.*?)(app\/routes|(?:src\/)?app|src\/routes|(?:src\/)?pages)\/(.+)\.(tsx?|jsx?|svelte|vue|astro|mdx?|svx)$/,
    );
    if (!parts) continue;
    const [, app, dir, stem, ext] = parts as [
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    let slug: string;
    if (dir === "app/routes") {
      slug = stem
        .replace(/\/route$/, "")
        .replace(/(^|\.)_index$/, "")
        .replace(/_?\./g, "/");
    } else if (dir.endsWith("pages")) {
      if (
        /[jt]sx?$/.test(ext) &&
        (router || /^[A-Z]/.test(posix.basename(stem)))
      )
        continue;
      if (
        /(?:^|\/)(?:404|500|not-?found|api)(?:\/|$)|\.(?:test|spec|stories)$/i.test(
          stem,
        )
      )
        continue;
      slug = stem.replace(/(^|\/)index$/, "");
    } else {
      const file = dir === "src/routes" ? "+page" : "page";
      if (posix.basename(stem) !== file) continue;
      slug = stem.slice(0, -file.length);
    }
    const segments = slug.split("/").filter((s) => s && !/^\([^/]+\)$/.test(s));
    if (segments.some((s) => /^[_@]|[[\]$:()*]|^api$/i.test(s))) continue;
    const group = groups.get(app) ?? [];
    group.push({ path, slug: segments.join("/"), exact: true });
    groups.set(app, group);
  }
  return [...groups.values()].sort((a, b) => b.length - a.length)[0] ?? [];
}

function pages(files: string[], folder: string, router: Plan[]) {
  const html = files.filter((f) => staticPage.test(f) && !notPage.test(f));
  const roots = html
    .filter((p) => /^index\.html?$/i.test(posix.basename(p)))
    .map((p) => p.slice(0, p.lastIndexOf("/") + 1));
  const base =
    [
      folder + "/",
      "",
      "docs/",
      "public/",
      "site/",
      "www/",
      "dist/",
      "build/",
      "out/",
    ].find((f) => roots.includes(f)) ??
    roots[0] ??
    "";
  const plans: Plan[] = html
    .filter((p) => p.startsWith(base))
    .map((path) => ({
      path,
      slug: path.slice(base.length).replace(/(^|\/)index\.html?$/i, ""),
      exact: true,
    }));
  plans.push(...router, ...filesToRoutes(files, router.length > 0));
  for (const path of files) {
    if (!markdown.test(path) || notPage.test(path)) continue;
    const stem = path.replace(markdown, "");
    const slug = stem.includes("/")
      ? (stem.match(/(?:^|\/)content\/(.+)$/)?.[1] ??
        stem.match(/(?:^|\/)_posts\/(?:\d{4}-\d\d-\d\d-)?(.+)$/)?.[1] ??
        stem.match(/(?:^|\/)((?:blog|posts|articles)\/.+)$/)?.[1])
      : stem;
    if (slug)
      plans.push({
        path,
        slug: slug.replace(/(^|\/)_?index$/, ""),
        exact: false,
      });
  }
  return plans;
}

async function routerPages(files: string[], read: RepositorySource["read"]) {
  const found: Plan[] = [];
  const sources = files
    .filter((p) =>
      /(^|\/)src\/(?:main|app|routes?|router)(?:\/index)?\.[jt]sx?$/i.test(p),
    )
    .slice(0, 6);
  const paths = new Set(files);
  for (const file of sources) {
    const text = await read(file);
    if (!text) continue;
    const components = new Map<string, string>();
    for (const m of text.matchAll(
      /(?:import\s+\{?\s*|\b)(\w+)\s*(?:\}?\s+from\s+|=\s*(?:React\.)?lazy\(\s*\(\)\s*=>\s*import\(\s*)["']([.@][^"']+)["']/g,
    )) {
      const name = m[1]!,
        ref = m[2]!;
      const base = ref.startsWith("@/")
        ? file.slice(0, file.lastIndexOf("src/") + 4) + ref.slice(2)
        : posix.join(posix.dirname(file), ref);
      const resolved = [
        base,
        ...["tsx", "jsx", "ts", "js"].flatMap((ext) => [
          base + "." + ext,
          base + "/index." + ext,
        ]),
      ].find((p) => paths.has(p));
      if (resolved) components.set(name, resolved);
    }
    for (const m of text.matchAll(
      /(?:\bpath\s*[:=]\s*\{?["']([^"']+)["']|\bindex\s+)[^<>]{0,220}?(?:element|Component)\s*[:=]\s*\{?\s*<?([A-Z]\w*)/g,
    )) {
      const slug = (m[1] ?? "/").replace(/^\//, "");
      const path = components.get(m[2]!);
      if (path && !/[:*$[\]]/.test(slug))
        found.push({ slug, path, exact: true });
    }
  }
  return found;
}

function prose(text: string) {
  return text
    .replace(/^\uFEFF?---\r?\n[\s\S]*?\n---(?:\r?\n|$)/, "")
    .replace(
      /```[\s\S]*?```|^\s*(?:import|export)\s.+$|<[^>]*>|!\[[^\]]*\]\([^)]+\)/gm,
      " ",
    )
    .replace(/\[([^\]]+)]\([^)]+\)/g, "$1")
    .replace(/[*_`>|]/g, "");
}

function pageMarkup(path: string, source: string) {
  if (staticPage.test(path)) return load(source);
  const $ = load("<html><head></head><body></body></html>");
  const add = (key: string, value: unknown) => {
    if (typeof value !== "string" && typeof value !== "number") return;
    if (key === "title") $("head").append($("<title>").text(String(value)));
    else
      $("head").append(
        $("<meta>").attr("name", key).attr("content", String(value)),
      );
  };
  if (markdown.test(path)) {
    const raw = source.match(/^\uFEFF?---\r?\n([\s\S]*?)\n---(?:\r?\n|$)/)?.[1];
    let fields: Record<string, unknown> = {};
    if (raw && raw.length <= 16000 && !/[&*!]/.test(raw)) {
      try {
        const value = Bun.YAML.parse(raw);
        if (value && typeof value === "object" && !Array.isArray(value))
          fields = value as Record<string, unknown>;
      } catch {
        return null;
      }
    }
    add("title", fields.title);
    add("description", fields.description ?? fields.excerpt);
    add("article:published_time", fields.date ?? fields.published);
    add("article:modified_time", fields.modified ?? fields.updated);
    if (typeof fields.lang === "string") $("html").attr("lang", fields.lang);
    for (const category of [fields.categories ?? fields.tags]
      .flat()
      .slice(0, 20))
      add("article:section", category);
    for (const line of prose(source).split(/\r?\n/)) {
      const h = line.match(/^(#{1,3})\s+(.+)/);
      $("body").append(
        $(h ? "<h" + h[1]!.length + ">" : "<p>").text(h?.[2] ?? line),
      );
    }
    for (const link of source.matchAll(/\]\((\/[^)\s]+)\)/g))
      $("body").append($("<a>").attr("href", link[1]!));
  } else {
    const markup = source.replace(
      /\/\*[\s\S]*?\*\/|<script\b[^>]*>[\s\S]*?<\/script>/gi,
      " ",
    );
    const meta =
      markup.match(
        /\b(?:metadata|generateMetadata|useSeoMeta|useHead|head)\b[\s\S]{0,3000}/,
      )?.[0] ?? "";
    add(
      "title",
      meta.match(/\btitle:\s*["'`]([^"'`$]+)["'`]/)?.[1] ??
        markup.match(/<title>([^<{]+)<\/title>/i)?.[1],
    );
    add(
      "description",
      meta.match(/\bdescription:\s*["'`]([^"'`$]+)["'`]/)?.[1],
    );
    for (const node of markup.matchAll(
      /<(h[123]|p|li|button|label|span|a|Link|div|strong)\b([^>]*)>([^<>{}]+)/gi,
    )) {
      const name = node[1]!.toLowerCase() === "link" ? "a" : node[1]!;
      const item = $("<" + name + ">").text(node[3]!);
      const href = node[2]?.match(/\b(?:href|to)=\{?["'](\/[^"']*)["']/)?.[1];
      if (href) item.attr("href", href);
      $("body").append(item);
    }
  }
  if (!$("title").length) add("title", $("h1").first().text());
  return $;
}

export async function repositoryCrawl(
  site: string,
  exclusions: string[],
  source: RepositorySource,
): Promise<(CrawlBatch & { digest: SiteDigest }) | null> {
  const scope = siteScope(site, exclusions, site);
  const root = scope.root;
  const folder = root.pathname.slice(1);
  const files = source.files
    .filter(
      (f) =>
        f.size >= 0 &&
        f.size <= maxBytes &&
        !ignored.test(f.path) &&
        !/(?:^\/|\\|[?#]|(?:^|\/)\.\.?(?:\/|$))/.test(f.path),
    )
    .map((f) => f.path)
    .sort(order);
  async function read(path: string) {
    const text = await source.read(path).catch(() => null);
    return text && Buffer.byteLength(text) <= maxBytes ? text : null;
  }
  function resolve(raw: string | undefined, base: URL) {
    if (!raw || raw.startsWith("#")) return null;
    try {
      return scope.prepare(websiteUrl(raw, base), "page").href;
    } catch {
      return null;
    }
  }
  const plans = pages(files, folder, await routerPages(files, read));
  const choices = new Map<string, Plan[]>();
  for (const plan of plans) {
    const url = resolve(posix.join("/", folder, plan.slug), root);
    if (!url) continue;
    if (!choices.has(url)) choices.set(url, [plan]);
    else if (url === root.href && plan.exact) choices.get(url)!.push(plan);
  }
  const targets = [...choices].slice(0, 150);
  const aliases = new Map<string, string>();
  for (const [url] of targets) {
    const short = url.replace(staticPage, "");
    if (short !== url && !choices.has(short)) aliases.set(short, url);
  }
  function link(raw: string | undefined, base: URL) {
    const href = resolve(raw, base);
    return href ? (aliases.get(href) ?? href) : null;
  }
  const result: CrawlPage[] = [];
  const skipped: CrawlBatch["skipped"] = [];
  async function parse([url, alternatives]: [string, Plan[]]) {
    const page = new URL(url);
    const items: CrawlPage[] = [];
    for (const plan of alternatives) {
      const text = await read(plan.path);
      if (
        !text ||
        (!plan.exact &&
          !plan.path.includes("/") &&
          !/^\uFEFF?---\r?\n/.test(text))
      )
        continue;
      const $ = pageMarkup(plan.path, text);
      if (
        !$ ||
        $('meta[name="robots" i],meta[name="pediculebot" i]')
          .toArray()
          .some((el) =>
            /\b(noarchive|nosnippet|noindex|none)\b/i.test(
              $(el).attr("content") ?? "",
            ),
          )
      )
        continue;
      const data = extractPage(
        { $, page, headers: new Headers() },
        link,
        url === root.href,
        plan.exact,
      );
      if (data.title || data.text) items.push(data);
    }
    const [shell, route] = items;
    if (!shell || !route) return shell;
    const copy = route.text.length > shell.text.length ? route : shell;
    const combined = {
      ...copy,
      title: shell.title ?? route.title,
      description: shell.description ?? route.description,
      language: shell.language ?? route.language,
      canonical: shell.canonical ?? route.canonical,
      brand: shell.brand ?? route.brand,
      links: [...new Set([...shell.links, ...route.links])].slice(0, 200),
      fingerprint: createHash("sha256")
        .update(shell.fingerprint)
        .update(route.fingerprint)
        .digest("hex"),
    };
    return combined;
  }
  for (let i = 0; i < targets.length; i += 6) {
    const batch = await Promise.all(targets.slice(i, i + 6).map(parse));
    for (const [n, page] of batch.entries()) {
      if (page) result.push(page);
      else
        skipped.push({ url: targets[i + n]![0], reason: "unreadable_source" });
    }
  }
  if (!result.length) return null;
  const path = files.find((f) =>
    /(?:^|\/)readme(?:\.(?:mdx?|markdown|txt))?$/i.test(f),
  );
  const readme = path
    ? clean(prose((await read(path)) ?? "").replace(/^#+\s*/gm, ""), 600)
    : null;
  return {
    source: "repo",
    cursor: null,
    home: result.find((p) => p.url === root.href) ?? null,
    pages: result,
    notes: [
      "Public pages were unavailable. This inventory uses repository files. Inferred paths are excluded from link suggestions.",
    ],
    truncated: choices.size > targets.length,
    skipped,
    denied: false,
    unreachable: false,
    digest: buildDigest(result, { readme }),
  };
}
