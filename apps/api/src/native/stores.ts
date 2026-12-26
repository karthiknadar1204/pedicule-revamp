import { parse, parseExpression } from "@babel/parser";
import type { Expression } from "@babel/types";
import type { ArticleStore } from "@repo/contracts";
import { posix } from "node:path";
import type { Project } from "./project";
import { editorial, publicPath, type Pattern } from "./routes";

type Row = Record<string, unknown>;
type Source = {
  path: string;
  collection: string[];
  entries: Row[];
  fileSlugs?: string[];
  format: ArticleStore["format"];
};
const name = /^[\p{L}_][\p{L}\p{N}_-]{0,63}$/u;
const row = (value: unknown): value is Row =>
  !!value && typeof value === "object" && !Array.isArray(value);

export function literal(node: Expression, depth: number): unknown {
  if (depth > 12) return undefined;
  switch (node.type) {
    case "TSAsExpression":
    case "TSSatisfiesExpression":
    case "TSTypeAssertion":
      return literal(node.expression, depth + 1);
    case "NullLiteral":
      return null;
    case "StringLiteral":
    case "BooleanLiteral":
    case "NumericLiteral":
      return node.value;
    case "TemplateLiteral":
      return node.expressions.length ? undefined : node.quasis[0]?.value.cooked;
    case "ArrayExpression": {
      const items = [];
      for (const child of node.elements) {
        if (!child || child.type === "SpreadElement") return undefined;
        const value = literal(child, depth + 1);
        if (value === undefined) return undefined;
        items.push(value);
      }
      return items;
    }
    case "ObjectExpression": {
      const record: Row = Object.create(null);
      for (const prop of node.properties) {
        if (prop.type !== "ObjectProperty" || prop.computed || prop.shorthand)
          return undefined;
        const key =
          prop.key.type === "Identifier"
            ? prop.key.name
            : prop.key.type === "StringLiteral"
              ? prop.key.value
              : null;
        if (!key || !name.test(key) || key in record) return undefined;
        const value = literal(prop.value as Expression, depth + 1);
        if (value === undefined) return undefined;
        record[key] = value;
      }
      return record;
    }
  }
}

export function unwrap(node: Expression): Expression {
  if (
    node.type === "TSAsExpression" ||
    node.type === "TSSatisfiesExpression" ||
    node.type === "TSTypeAssertion"
  )
    return unwrap(node.expression);
  return node;
}
export function roots(path: string, text: string) {
  const roots = new Map<string, Expression>();
  if (path.endsWith(".json")) {
    JSON.parse(text);
    roots.set("", parseExpression(text));
  } else {
    const program = parse(text, {
      sourceType: "unambiguous",
      plugins: /x$/.test(path) ? ["typescript", "jsx"] : ["typescript"],
    }).program;
    for (const statement of program.body) {
      if (statement.type === "ExportDefaultDeclaration") {
        const expr = statement.declaration;
        if (
          expr.type === "ObjectExpression" ||
          expr.type === "ArrayExpression" ||
          expr.type === "TSAsExpression" ||
          expr.type === "TSSatisfiesExpression"
        )
          roots.set("default", unwrap(expr));
      }
      const decl =
        statement.type === "ExportNamedDeclaration"
          ? statement.declaration
          : statement;
      if (decl?.type === "VariableDeclaration")
        for (const d of decl.declarations) {
          if (d.id.type === "Identifier" && d.init && name.test(d.id.name))
            roots.set(d.id.name, unwrap(d.init));
        }
    }
  }
  return roots;
}

function sources(
  path: string,
  text: string,
  byFile: Map<string, Map<string, Row>>,
  slugs: Set<string>,
) {
  const sources: Source[] = [];
  const json = path.endsWith(".json");
  function scan(value: unknown, collection: string[]) {
    if (collection.length > 8) return;
    if (Array.isArray(value)) {
      if (value.length && value.every(row))
        sources.push({
          path,
          entries: value,
          collection,
          format: json ? "json" : "code",
        });
    } else if (row(value)) {
      for (const [field, item] of Object.entries(value))
        if (name.test(field)) scan(item, [...collection, field]);
    }
  }
  if (json) {
    const value: unknown = JSON.parse(text);
    const stem = posix.basename(path, ".json");
    if (slugs.has(stem) && row(value)) {
      const key = posix.join(posix.dirname(path), "{slug}.json");
      if (!byFile.has(key)) byFile.set(key, new Map());
      byFile.get(key)!.set(stem, value);
    }
    scan(value, []);
  } else {
    for (const [key, node] of roots(path, text)) scan(literal(node, 0), [key]);
  }
  return sources;
}

function normalizeTitle(text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function pageTitles(pages: Project["pages"]) {
  const titles = new Map<string, string[]>();
  for (const { url, title, h1 } of pages ?? []) {
    const route = publicPath(URL.parse(url)?.pathname ?? "");
    if (!route) continue;
    const names = [h1 ?? "", title ?? "", title?.split(/ [|–—] /)[0] ?? ""]
      .map(normalizeTitle)
      .filter(Boolean);
    if (names.length) titles.set(route, names);
  }
  return titles;
}

function verify(
  source: Source,
  pattern: Pattern,
  titles: Map<string, string[]>,
) {
  const { entries, path, collection, format } = source;
  const fields = Object.keys(entries[0]!).filter(
    (k) => name.test(k) && entries.every((item) => Object.hasOwn(item, k)),
  );
  const strings = fields.filter((k) =>
    entries.every((item) => typeof item[k] === "string" && item[k].trim()),
  );
  const slugs = strings.flatMap((key) => {
    const values = entries.map((e) => e[key] as string);
    if (new Set(values).size !== values.length) return [];
    const routes = values.flatMap((value) => pattern.records.get(value) ?? []);
    if (routes.length < Math.min(3, pattern.records.size)) return [];
    return [{ key, values, routes }];
  });
  if (slugs.length !== 1) return;
  const { key: slugKey, values, routes } = slugs[0]!;
  if (
    source.fileSlugs &&
    !values.every(
      (slug, i) => slug === source.fileSlugs![i] && pattern.records.has(slug),
    )
  )
    return;
  const evidence = values.flatMap((slug, i) => {
    const route = pattern.records.get(slug);
    const live = route && titles.get(route.replace(/\/$/, ""));
    return live ? [{ live, entry: entries[i]! }] : [];
  });
  const possible = strings.filter(
    (field) =>
      field !== slugKey &&
      evidence.every(({ live, entry }) =>
        live.includes(normalizeTitle(entry[field] as string)),
      ),
  );
  const titleKey =
    evidence.length && possible.length === 1
      ? possible[0]
      : possible.find((field) =>
          /^(?:title|headline|heading|headingText|name|postTitle|articleTitle)$/i.test(
            field,
          ),
        );
  if (!titleKey) return;
  const dateKey = strings.find((k) =>
    /^(?:date|published(?:At)?|pubDate|datePublished)$/i.test(k),
  );
  const alphabetical = values.every(
    (slug, i) => !i || values[i - 1]!.localeCompare(slug) <= 0,
  );
  const newest =
    dateKey &&
    entries.every(
      (entry, i) =>
        !i ||
        String(entries[i - 1]![dateKey]).localeCompare(
          String(entry[dateKey]),
        ) >= 0,
    );
  const store: ArticleStore = {
    format,
    path,
    collection,
    slugKey,
    titleKey,
    fields: fields.slice(0, 40),
    matched: routes.length,
    order:
      entries.length < 3
        ? "end"
        : alphabetical
          ? "sorted"
          : newest
            ? "start"
            : "end",
  };
  return { store, pattern: pattern.address, routes };
}

export function findStore(
  patterns: Pattern[],
  files: ReadonlyMap<string, string>,
  pages: Project["pages"],
) {
  const relevant = patterns.filter(
    (p) => editorial.test(p.base) || p.records.size >= 2,
  );
  if (!relevant.length) return { matches: [], mixed: false };
  const slugs = new Set(
    relevant.flatMap((pattern) => [...pattern.records.keys()]),
  );
  const byFile = new Map<string, Map<string, Row>>();
  const candidates: Source[] = [];
  const paths = [...files.keys()].filter(
    (path) =>
      /\.(?:json|[cm]?[jt]sx?)$/i.test(path) &&
      !/(?:lock|package|tsconfig|\.config)\.|\.d\.ts$/i.test(path),
  );
  const rank = (path: string) =>
    Number(slugs.has(posix.basename(path, posix.extname(path)))) * 10 +
    Number(
      /blog|post|article|content|data|seed|editorial|stories|guide/i.test(path),
    ) *
      2 +
    Number(path.endsWith(".json"));
  paths.sort((a, b) => rank(b) - rank(a) || a.localeCompare(b));
  const needles = [...slugs].slice(0, 60);
  for (const path of paths.slice(0, 60)) {
    const text = files.get(path)!;
    if (!needles.some((slug) => text.includes(slug))) continue;
    try {
      candidates.push(...sources(path, text, byFile, slugs));
    } catch {
      continue;
    }
  }
  for (const [path, rows] of byFile)
    candidates.push({
      path,
      entries: [...rows.values()],
      fileSlugs: [...rows.keys()],
      collection: [],
      format: "file",
    });
  const titles = pageTitles(pages);
  const matches = [];
  for (const candidate of candidates) {
    for (const pattern of relevant) {
      const match = verify(candidate, pattern, titles);
      if (match) matches.push(match);
      if (matches.length > 1) return { matches, mixed: true };
    }
  }
  const mix = matches.some((m) =>
    relevant.some(
      (p) =>
        p.address !== m.pattern && m.pattern.startsWith(p.base + "/{slug}"),
    ),
  );
  return { matches, mixed: mix };
}
