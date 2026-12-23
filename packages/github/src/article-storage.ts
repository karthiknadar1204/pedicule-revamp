import { parse } from "@babel/parser";
import {
  normalizeWebsite,
  safeRepositoryPath,
  type RepositoryReport,
} from "@repo/contracts";

type SitePage = {
  url: string;
  title: string | null;
  headings: string[];
  purpose?: string;
};
type Post = { slug: string; titles: string[]; pattern: string };
type Row = Map<string, string>;
type Store = NonNullable<RepositoryReport["store"]>;
type Expression = import("@babel/types").Expression;

function text(raw: string) {
  return raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function livePosts(host: string, pages: SitePage[]) {
  const domain = normalizeWebsite(host)?.hostname.replace(/^www\./, "");
  return pages.flatMap(({ url, title, headings, purpose }): Post[] => {
    const page = normalizeWebsite(url);
    if (!domain || !page || page.hostname.replace(/^www\./, "") !== domain)
      return [];
    if (
      purpose !== "article" &&
      !/\/(?:articles|blog|posts|guides)\//.test(page.pathname)
    )
      return [];
    const segment = /^(.+\/)([^/]+?)(\.html?|\/)?$/.exec(page.pathname);
    if (!segment) return [];
    const [, base, slug, suffix] = segment;
    if (!slug || !/^[\w.-]{1,200}$/.test(slug)) return [];
    const titles = [...headings.slice(0, 1), title?.split(/ [|–—] /)[0] ?? ""]
      .map(text)
      .filter(Boolean);
    return [{ slug, titles, pattern: base + "{slug}" + (suffix ?? "") }];
  });
}

export function articleFiles(paths: string[], root: string, posts: Post[]) {
  const base = root === "." ? "" : root + "/";
  if (!posts.length) return [];
  const ids = new Set(posts.map((p) => p.slug));
  return paths
    .flatMap((path) => {
      if (
        !path.startsWith(base) ||
        !safeRepositoryPath(path) ||
        !/(?:\.json|\.[cm]?[jt]sx?|\.mdx?|\.markdown|\.html)$/i.test(path) ||
        /(^|\/)(?:auth|admin|api|oauth|session|secrets?|env|database|migrations?|config|generated|lock|private)(?:\/|[-.])/i.test(
          path,
        ) ||
        /(?:package|tsconfig|lock|\.d\.ts)\b/i.test(path)
      )
        return [];
      const filename = path
        .split("/")
        .at(-1)!
        .replace(/\.[^.]+$/, "");
      const score =
        Number(ids.has(filename)) * 30 +
        Number(
          /content|articles|posts|blog|data|guides|publication|editorial|stories|news/i.test(
            path,
          ),
        ) *
          4 +
        Number(/\.json$/.test(path)) * 2;
      if (!score && !/\.[mc]?[jt]s$/i.test(path)) return [];
      return [{ path, score }];
    })
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, 48)
    .map((e) => e.path);
}

function literal(node: Expression): string | undefined {
  if (node.type === "StringLiteral") return node.value;
  if (node.type === "TemplateLiteral" && node.expressions.length === 0)
    return node.quasis[0]?.value.cooked ?? undefined;
}

function codeRows(body: string) {
  const result: Row[][] = [];
  const source = parse(body, {
    sourceType: "unambiguous",
    plugins: ["typescript", "jsx"],
  });
  function scan(node: Expression, depth: number) {
    if (depth > 6) return;
    if (
      node.type === "TSAsExpression" ||
      node.type === "TSSatisfiesExpression"
    ) {
      scan(node.expression, depth + 1);
    } else if (node.type === "ObjectExpression") {
      for (const prop of node.properties)
        if (
          prop.type === "ObjectProperty" &&
          prop.value.type === "ArrayExpression"
        )
          scan(prop.value, depth + 1);
    } else if (node.type === "ArrayExpression") {
      const entries: Row[] = [];
      for (const el of node.elements) {
        if (el?.type !== "ObjectExpression") return;
        const row: Row = new Map();
        for (const prop of el.properties) {
          if (prop.type !== "ObjectProperty" || prop.computed) return;
          const key =
            prop.key.type === "Identifier"
              ? prop.key.name
              : prop.key.type === "StringLiteral"
                ? prop.key.value
                : null;
          if (!key || row.has(key)) return;
          const value = literal(prop.value as Expression);
          if (value) row.set(key, value);
        }
        entries.push(row);
      }
      if (entries.length) result.push(entries);
    }
  }
  for (const statement of source.program.body) {
    const declaration =
      statement.type === "ExportNamedDeclaration" ||
      statement.type === "ExportDefaultDeclaration"
        ? statement.declaration
        : statement;
    if (declaration?.type === "VariableDeclaration") {
      for (const { init } of declaration.declarations) if (init) scan(init, 0);
    } else if (
      declaration?.type === "ArrayExpression" ||
      declaration?.type === "ObjectExpression"
    )
      scan(declaration, 0);
  }
  return result;
}

function jsonRow(value: unknown): Row {
  return new Map(
    Object.entries(value && typeof value === "object" ? value : {}).filter(
      (p): p is [string, string] => typeof p[1] === "string",
    ),
  );
}

function jsonRows(value: unknown, depth: number): Row[][] {
  if (Array.isArray(value)) return [value.map(jsonRow)];
  if (depth > 5 || !value || typeof value !== "object") return [];
  return Object.values(value).flatMap((v) => jsonRows(v, depth + 1));
}

function verify(path: string, posts: Post[], items: Row[]): Store | null {
  const keys = [...(items[0]?.keys() ?? [])].filter(
    (k) =>
      k.length <= 80 &&
      safeRepositoryPath(k) &&
      items.every((r) => r.get(k)?.trim()),
  );
  const required = Math.min(3, posts.length);
  for (const slugKey of keys) {
    const lookup = new Map(items.map((r) => [r.get(slugKey), r]));
    if (lookup.size !== items.length) continue;
    const matched = posts.filter((p) => lookup.has(p.slug));
    if (matched.length < required) continue;
    const titleKey = keys.find(
      (k) =>
        k !== slugKey &&
        matched.every((p) =>
          p.titles.includes(text(lookup.get(p.slug)!.get(k)!)),
        ),
    );
    if (!titleKey) continue;
    const bodyKeys = keys.filter(
      (k) =>
        k !== slugKey &&
        k !== titleKey &&
        matched.every((p) => lookup.get(p.slug)!.get(k)!.trim().length > 60),
    );
    if (!bodyKeys.length) continue;
    const lengths = bodyKeys
      .map((key) => ({
        key,
        length: items.reduce((sum, row) => sum + row.get(key)!.length, 0),
      }))
      .sort((a, b) => b.length - a.length);
    if (lengths[1] && lengths[0]!.length < 2 * lengths[1].length) continue;
    return {
      path,
      pattern: matched[0]!.pattern,
      titleKey,
      slugKey,
      bodyKey: lengths[0]!.key,
      verifiedSlugs: matched.length,
    };
  }
  return null;
}

export function discoverStore(posts: Post[], files: Record<string, string>) {
  const patterns = [...new Set(posts.map((p) => p.pattern))];
  if (!patterns.length) return null;
  const stores: Store[] = [];
  const byFile = new Map<string, Row[]>();
  function match(path: string, rows: Row[]) {
    for (const pattern of patterns) {
      const store = verify(
        path,
        posts.filter((p) => p.pattern === pattern),
        rows,
      );
      if (store) stores.push(store);
    }
  }
  for (const [path, body] of Object.entries(files)) {
    if (
      !safeRepositoryPath(path) ||
      !posts.some((p) => path.includes(p.slug) || body.includes(p.slug))
    )
      continue;
    try {
      if (/\.json$/i.test(path)) {
        const value: unknown = JSON.parse(body);
        for (const rows of jsonRows(value, 0)) match(path, rows);
        for (const post of posts) {
          if (!path.endsWith("/" + post.slug + ".json")) continue;
          const pattern = path.slice(0, -post.slug.length - 5) + "{slug}.json";
          const rows = byFile.get(pattern) ?? [];
          rows.push(jsonRow(value));
          byFile.set(pattern, rows);
          break;
        }
      } else if (/\.(md|mdx|markdown|html)$/i.test(path)) {
        const filename = path.split("/").at(-1)!;
        const slug = filename.replace(/\.[^.]+$/, "");
        if (!posts.some((p) => p.slug === slug)) continue;
        const matter = /^---\s*\n([\s\S]*?)\n---\s*\n/.exec(body);
        const title =
          (matter &&
            /^title\s*:\s*["']?(.+?)["']?\s*$/im.exec(matter[1]!)?.[1]) ||
          /^#\s+(.+)$/m.exec(body)?.[1] ||
          /<h1\b[^>]*>([^<]+)<\/h1>/i.exec(body)?.[1];
        if (!title) continue;
        const pattern =
          path.slice(0, -filename.length) +
          "{slug}" +
          filename.slice(slug.length);
        const rows = byFile.get(pattern) ?? [];
        rows.push(
          new Map([
            ["filename", slug],
            ["title", title],
            ["body", body.slice(matter?.[0].length ?? 0)],
          ]),
        );
        byFile.set(pattern, rows);
      } else if (/\.[cm]?[jt]sx?$/i.test(path)) {
        for (const rows of codeRows(body)) match(path, rows);
      }
    } catch {
      continue;
    }
  }
  for (const [path, rows] of byFile) match(path, rows);
  return stores.length === 1 ? stores[0]! : null;
}
