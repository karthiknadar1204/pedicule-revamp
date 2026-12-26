import { posix } from "node:path";
import { editorial, type Pattern } from "./routes";

const dated = /^\d{4}-\d\d-\d\d-/;
const qualifies =
  /(^|\/)(blog|blogs|_?posts?|articles?|news|guides?|journal)(\/|$)/i;
const articleExtension = /\.(mdx?|markdown)$/i;
const skipName =
  /^(?:readme|licen[cs]e|changelog|contributing|code_of_conduct|security|agents\.|claude\.|_?index\.|privacy\.|terms\.)/i;

const folderEntry = /\/(?:index|page)\.(?:mdx?|markdown)$/i;

export function articleStem(path: string) {
  return posix
    .basename(folderEntry.test(path) ? posix.dirname(path) : path)
    .replace(articleExtension, "");
}

export function details(path: string, text: string) {
  const header =
    /^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(
      text.trimStart(),
    );
  const fields: string[] = [];
  let slug = articleStem(path).replace(dated, "");
  if (header) {
    for (const pair of header[1]!.matchAll(
      /^([a-zA-Z_][\w-]{0,49})[ \t]*:[ \t]*(.*)$/gm,
    )) {
      fields.push(pair[1]!);
      if (pair[1] === "slug")
        slug = pair[2]!.trim().replace(/^["']|["']$/g, "");
    }
  }
  const body = text
    .trimStart()
    .slice(header?.[0].length ?? 0)
    .trimStart();
  return { fields, slug, heading: /^#\s+\S/.test(body) };
}

function bonus(folder: string) {
  let score = 0;
  for (const segment of folder.split("/")) {
    if (/^(?:content|_posts|collections)$/i.test(segment)) score++;
    else if (editorial.test(segment)) score += 3;
  }
  return score;
}

function rank(paths: string[], prefix: string) {
  const groups = new Map<string, { folder: string; files: string[] }>();
  for (const path of paths) {
    if (!articleExtension.test(path)) continue;
    const nested = folderEntry.test(path);
    if (!nested && skipName.test(posix.basename(path))) continue;
    const file = path.slice(prefix.length);
    const folder = posix.dirname(nested ? posix.dirname(file) : file);
    if (nested && !qualifies.test(folder)) continue;
    if (
      folder === "." ||
      /(^|\/)(?:docs|legal|policies|licenses)(\/|$)/i.test(folder)
    )
      continue;
    const key = nested ? folder + "/" + posix.basename(path) : folder;
    if (!groups.has(key)) groups.set(key, { folder, files: [] });
    groups.get(key)!.files.push(path);
  }
  const candidates = Array.from(groups.values(), ({ folder, files }) => ({
    folder,
    files,
    points: bonus(folder),
    named: qualifies.test(folder),
  }))
    .sort(
      (a, b) =>
        b.files.length + b.points - (a.files.length + a.points) ||
        b.files.length - a.files.length ||
        a.folder.localeCompare(b.folder),
    )
    .slice(0, 300);
  const totals = new Map(candidates.map((c) => [c.folder, c.points]));
  const parents = new Set<string>();
  for (const { folder, points } of candidates) {
    for (
      let name = posix.dirname(folder);
      name !== ".";
      name = posix.dirname(name)
    ) {
      if ((totals.get(name) ?? Infinity) < points) parents.add(name);
    }
  }
  return candidates
    .sort(
      (a, b) => Number(parents.has(a.folder)) - Number(parents.has(b.folder)),
    )
    .slice(0, 4);
}

export function markdown(
  paths: string[],
  files: ReadonlyMap<string, string>,
  prefix: string,
  patterns: Pattern[],
) {
  const results = [];
  for (const { folder, files: items, named } of rank(paths, prefix)) {
    const samples = items
      .slice(-3)
      .map((path) => details(path, files.get(path) ?? ""));
    if (
      !named &&
      samples.filter((sample) => sample.fields.includes("title")).length < 2
    )
      continue;
    const mdx =
      items.filter((path) => /\.mdx$/i.test(path)).length * 2 >= items.length;
    const template = [...items]
      .reverse()
      .find((path) => mdx === /\.mdx$/i.test(path))!;
    const sample = details(template, files.get(template) ?? "");
    const slugs = new Set(
      items.map((path) => details(path, files.get(path) ?? "").slug),
    );
    const evidence = patterns
      .map((pattern) => ({
        pattern,
        matches: [...pattern.records]
          .filter(([slug]) => slugs.has(slug))
          .map(([, route]) => route),
      }))
      .filter((p) => p.matches.length >= Math.min(p.pattern.records.size, 3));
    const selected = evidence.length === 1 ? evidence[0] : undefined;
    if (folderEntry.test(template) && !selected) continue;
    results.push({
      kind: mdx ? ("mdx" as const) : ("markdown" as const),
      directory: prefix + folder,
      template,
      dated:
        items.filter((path) => dated.test(articleStem(path))).length * 2 >
        items.length,
      frontmatter: [...new Set(sample.fields)].slice(0, 40),
      bodyHeading: sample.heading,
      pattern: selected?.pattern.address ?? null,
      routes: selected?.matches ?? [],
      reason: selected
        ? "Published slugs match the article files."
        : named
          ? "The folder is named for editorial content. Public routes have not been verified."
          : "Multiple files have a title in their front matter. Public routes have not been verified.",
    });
  }
  return results.find((item) => item.pattern) ?? results[0];
}
