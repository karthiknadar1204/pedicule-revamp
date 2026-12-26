import { posix } from "node:path";
import type { Project } from "./project";

const restricted =
  /(?:^|\/)(?:api|admin|auth|account|dashboard|graphql|internal|private|billing|oauth|callback|sign-?in|sign-?out|sign-?up|login|logout|checkout|cart|token|webhooks?|settings|wp-admin|(?:not-?found|404|500))(?:\/|$)/i;
const safePart = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}_.~-]{0,159}$/u;
export const editorial =
  /(?:^|\/)(?:blogs?|_?posts?|articles?|guides?|news|journal|insights|stories|writing|resources)(?:\/|$)/i;

export function publicPath(raw: string) {
  const path = raw.split(/[?#]/, 1)[0]!;
  if (
    !path.startsWith("/") ||
    path.length > 300 ||
    path.includes("//") ||
    restricted.test(path)
  )
    return null;
  try {
    const parts = path
      .split("/")
      .slice(1)
      .filter(Boolean)
      .map((part) => decodeURIComponent(part));
    if (!parts.every((p) => safePart.test(p))) return null;
    const clean = "/" + parts.join("/");
    return restricted.test(clean) ? null : clean;
  } catch {
    return null;
  }
}

export function fileRoute(path: string) {
  const page =
    /^(?:src\/)?(?:app\/(.*)page\.(?:[jt]sx?|mdx?)|routes\/(.*)\+page\.(?:svelte|md|svx))$/.exec(
      path,
    );
  const pages =
    /^(?:src\/)?pages\/(.+)\.(?:[jt]sx?|mdx?|astro|svelte|vue)$/.exec(path);
  const remix =
    /^app\/routes\/([\w$.()-]+?)(?:\/route)?\.(?:[jt]sx?|mdx?)$/.exec(path);
  let route: string;
  if (page) {
    route = page[1] ?? page[2]!;
    if (route && !route.endsWith("/")) return null;
  } else if (pages) {
    if (
      /(?:^|\/)[A-Z][^/]*\.[jt]sx?$|\.(?:test|spec|stories)\.[^.]+$/.test(path)
    )
      return null;
    route = pages[1]!.replace(/(^|\/)index$/i, "");
  } else if (remix) {
    route = remix[1]!
      .replace(/(^|\.)_index$/, "")
      .replace(/_([.]|$)/g, "$1")
      .replaceAll(".", "/");
  } else if (/\.html?$/i.test(path)) {
    if (
      /(?:^|\/)(?:google[0-9a-f]+|yandex_[0-9a-f]+|BingSiteAuth)\.html?$/i.test(
        path,
      )
    )
      return null;
    route = path
      .replace(/^public\//, "")
      .replace(/(^|\/)index\.html?$/i, "")
      .replace(/\.html?$/i, "");
  } else return null;
  const parts = route.split("/").filter((p) => p && !/^\(.+\)$/.test(p));
  const dynamic = /^(?:\[[\w-]+\]|\$[\w-]+)$/.test(parts.at(-1) ?? "");
  if (dynamic) parts.pop();
  const base = publicPath("/" + parts.join("/"));
  return base ? { base, dynamic } : null;
}

function forwards(path: string, text: string) {
  const rules: string[] = [];
  if (path === "vercel.json" || path === "firebase.json") {
    try {
      const config = JSON.parse(text);
      const hosting = path === "firebase.json" ? config.hosting : config;
      for (const site of [hosting].flat()) {
        for (const rule of [
          site?.rewrites,
          site?.routes,
          site?.redirects,
        ].flat()) {
          const source = rule?.source ?? rule?.src;
          if (
            typeof source === "string" &&
            (rule.destination || rule.dest || rule.function || rule.run)
          )
            rules.push(source);
        }
      }
    } catch {
      return [];
    }
  }
  if (/^next\.config\./.test(path)) {
    for (const m of text.matchAll(/\{[^{}]{1,1500}\}/g)) {
      if (!/\bdestination["']?\s*:/.test(m[0])) continue;
      const source = /\bsource["']?\s*:\s*["'](\/[^"'?#\s]{1,300})["']/.exec(
        m[0],
      );
      if (source) rules.push(source[1]!);
    }
  }
  if (path === "netlify.toml")
    for (const m of text.matchAll(
      /^\s*from\s*=\s*["'](\/[^"'\s]{1,300})["']/gm,
    ))
      rules.push(m[1]!);
  if (/^(public\/|static\/)?_redirects$/.test(path)) {
    for (const line of text.split("\n")) {
      const source = line.trim().split(/\s+/, 1)[0];
      if (source?.startsWith("/")) rules.push(source);
    }
  }
  return rules.flatMap((value) => {
    const source = publicPath(
      value.split(/\/[:*(]/, 1)[0] || (value.startsWith("/") ? "/" : ""),
    );
    return source ? [source] : [];
  });
}

function articleType(text: string) {
  if (
    /["']@type["']\s*:\s*["'](?:\w*Article|BlogPosting|HowTo)["']/i.test(text)
  )
    return "article";
  if (
    /["']@type["']\s*:\s*["'](?:Dataset|Product|FAQPage|SoftwareApplication)["']/i.test(
      text,
    )
  )
    return "specialist";
  if (/<article\b|\barticleBody\b/i.test(text)) return "article";
  return null;
}

export type Pattern = {
  address: string;
  base: string;
  records: Map<string, string>;
};

function isForwarded(path: string, forwarded: Set<string>) {
  for (let segment = path; segment !== "/"; segment = posix.dirname(segment)) {
    if (forwarded.has(segment)) return true;
  }
  return false;
}

function livePosts(paths: string[], forwarded: Set<string>) {
  const patterns = new Map<string, Pattern>();
  for (const raw of paths) {
    const path = publicPath(raw);
    if (!path || isForwarded(path, forwarded)) continue;
    const base = posix.dirname(path);
    const leaf = posix.basename(path);
    const ext = leaf.match(/\.html?$/)?.[0] ?? "";
    const slug = leaf.slice(0, leaf.length - ext.length);
    if (
      base === "/" ||
      slug.includes(".") ||
      /^(?:categor(?:y|ies)|kategorien?|tags?|topics?|authors?|autoren?|page|seite|feed|rss|archive?|archiv)$/i.test(
        slug,
      )
    )
      continue;
    const suffix = ext || (raw.endsWith("/") ? "/" : "");
    const address = base + "/{slug}" + suffix;
    if (!patterns.has(address))
      patterns.set(address, { base, address, records: new Map() });
    patterns.get(address)!.records.set(slug, path + (!ext ? suffix : ""));
  }
  return Array.from(patterns.values());
}

export function pageMap(
  project: Project,
  prefix: string,
  paths: string[],
  files: ReadonlyMap<string, string>,
) {
  const forwarded = new Set<string>();
  const occupied = new Set<string>();
  const internalLinks = new Set<string>();
  const concrete = new Map<string, string>();
  const dynamic = new Map<string, string>();
  const links = new Map<string, Set<string>>();
  let wildcard = false;
  for (const path of paths) {
    const relative = path.slice(prefix.length);
    const page = fileRoute(relative);
    if (page) {
      (page.dynamic ? dynamic : concrete).set(page.base, path);
      if (page.base !== "/") occupied.add("/" + page.base.split("/")[1]);
    }
    const section =
      /^(?:src\/)?(?:(?:app\/)?routes|app|pages|public|static)\/(?:(?:\([^/]+\)|_\w+)\/)*([^/]+)(\/|$)/.exec(
        relative,
      );
    if (!section) continue;
    if (/^[[$*]/.test(section[1]!)) wildcard = true;
    const key = section[1]!.split(".", 1)[0]!.replace(/_$/, "");
    const url = publicPath("/" + key);
    if (url && (section[2] || /^(?:src\/)?(?:app\/)?routes\//.test(relative)))
      occupied.add(url);
  }
  for (const [path, text] of files) {
    for (const root of forwards(path.slice(prefix.length), text))
      forwarded.add(root);
    if (!/\.(?:[jt]sx?|astro|vue|svelte|mdx?|html?)$/i.test(path)) continue;
    const destinations = new Set<string>();
    for (const m of text.matchAll(
      /\b(?:href|to)\s*(?:=|:)\s*\{?\s*["'\x60](\/[^"'\x60\s$?#]{1,300})(?=["'\x60?#])/gi,
    )) {
      const url = publicPath(m[1]!);
      if (!url) continue;
      destinations.add(url);
      internalLinks.add(url);
    }
    if (destinations.size) links.set(path, destinations);
  }
  if (prefix)
    for (const file of ["vercel.json", "netlify.toml", "_redirects"]) {
      const body = project.files.get(file);
      if (body) for (const root of forwards(file, body)) forwarded.add(root);
    }
  for (const root of [...forwarded, ...project.routes, ...internalLinks]) {
    const path = publicPath(root);
    if (path && path !== "/") occupied.add("/" + path.split("/")[1]);
  }
  const sections = new Map<
    string,
    { index: string; template: string; examples: string[] }
  >();
  const examples: string[] = [];
  const specialist = new Set<string>();
  const publicRoutes = new Set(project.routes.map(publicPath));
  for (const [url, path] of concrete) {
    const base = posix.dirname(url);
    const index = concrete.get(base);
    if (!index || base === "/" || isForwarded(base, forwarded)) continue;
    if (!links.get(index)?.has(url) && !publicRoutes.has(url)) continue;
    const type = articleType(files.get(path) ?? "");
    if (type === "specialist") {
      specialist.add(base);
      examples.push(url);
    } else if (type === "article" || editorial.test(base)) {
      if (!sections.has(base))
        sections.set(base, { index, template: path, examples: [] });
      sections.get(base)!.examples.push(url);
    }
  }
  const used = new Set([...occupied].map((path) => path.toLowerCase()));
  const suggestedRoute =
    wildcard || forwarded.has("/") || !concrete.size
      ? null
      : (["/blog", "/articles", "/guides"].find((path) => !used.has(path)) ??
        null);
  const templates = ["/", ...examples, ...sections.keys()].flatMap(
    (url) => concrete.get(url) ?? [],
  );
  return {
    templates,
    suggestedRoute,
    sections,
    occupied,
    internalLinks,
    forwarded,
    dynamic,
    specialist,
    examples,
    patterns: livePosts(project.routes, forwarded),
  };
}
