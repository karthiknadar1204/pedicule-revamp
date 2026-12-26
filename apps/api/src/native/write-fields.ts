import { marked } from "marked";
import {
  coverKey,
  keyOf,
  record,
  UnknownConvention,
  type Content,
  type Entry,
} from "./write-content";

const published =
  /^(date|datepublished|pubdate|pubdatetime|publishdate|publishedat|published|created|createdat)$/;
const modified =
  /^(lastmod|updated|updatedat|modified|modifiedat|datemodified|lastupdated|lastmodified)$/;
const description =
  /^(summary|excerpt|description|metadescription|seodescription|abstract|dek|subtitle)$/;
const title =
  /^(title|name|headline|heading|seotitle|metatitle|articleTitle)$/i;
export const proseKey = (key: string) =>
  /^(body|content|markdown|mdx|html|articlebody|bodymarkdown|blocks|bodyhtml|contenthtml|text)$/.test(
    keyOf(key),
  );
export const faqKey = (key: string) => /^faqs?$/.test(keyOf(key));
const authorKey = /^(author|authorname|authors|byline)$/;
const constant =
  /^(type|kind|layout|language|lang|locale|category|categories|section|status|template|format|collection|theme|variant|group|style)$/;

export function dateLike(sample: unknown, instant: string) {
  if (typeof sample !== "string") throw new UnknownConvention();
  if (/^\d{4}-\d\d-\d\d$/.test(sample)) return instant.slice(0, 10);
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(sample))
    return sample.includes(".") ? instant : instant.replace(/\.\d+Z$/, "Z");
  throw new UnknownConvention();
}

export function metadata(key: string, value: unknown, story: Content): unknown {
  const k = keyOf(key);
  const { article, preview, plan, slug, image } = story;
  if (k === "slug") return slug;
  if (title.test(k)) return plan.title;
  if (description.test(k))
    return k === "excerpt" ? preview.excerpt : plan.description;
  if (coverKey(k)) {
    if (!image) return undefined;
    if (record(value)) {
      const path = Object.keys(value).find((k) => /^(src|url|path)$/.test(k));
      if (!path || Object.keys(value).some((k) => k !== path && k !== "alt"))
        throw new UnknownConvention();
      return {
        [path]: image,
        ...("alt" in value ? { alt: article.draft!.cover!.alt } : {}),
      };
    }
    return image;
  }
  if (/^(coveralt|imagealt|thumbnailalt|alttext)$/.test(k))
    return article.draft?.cover?.alt;
  if (k === "draft" || k === "isdraft") return false;
  if (k === "published" && typeof value === "boolean") return true;
  if (published.test(k))
    return article.target ? value : dateLike(value, preview.published);
  if (modified.test(k)) return dateLike(value, preview.modified);
  if (k === "keyword" || k === "primarykeyword") return article.keyword;
  if (k === "tags" || k === "keywords")
    return Array.isArray(value) ? [article.keyword] : article.keyword;
  if (k === "wordcount") return preview.words;
  if (/^(readtime|readingtime|readingminutes|minutes)$/.test(k)) {
    if (typeof value === "number") return preview.minutes;
    if (typeof value === "string" && /^\d+/.test(value))
      return value.replace(/^\d+/, String(preview.minutes));
  }
  if (/^(canonical|canonicalurl|permalink|url|path|href)$/.test(k)) {
    return typeof value === "string" && value.startsWith("/")
      ? new URL(preview.url).pathname
      : preview.url;
  }
  if (authorKey.test(k)) {
    const identity = { ...preview.author };
    if (record(value))
      return Object.fromEntries(
        Object.keys(value).map((field) => {
          if (field === "name") return [field, identity.name];
          if (field === "url" && identity.url) return [field, identity.url];
          throw new UnknownConvention();
        }),
      );
    return Array.isArray(value) ? [identity.name] : identity.name;
  }
  if (k === "authorurl") return preview.author.url;
  if (faqKey(k)) return story.faq;
  if (/^(metadata|meta|seo|opengraph)$/.test(k) && record(value))
    return fields([value], story, false);
  if (/^(jsonld|structureddata)$/.test(k))
    return typeof value === "string"
      ? JSON.stringify(preview.schema)
      : preview.schema;
}

function blocks(sample: unknown[], markdown: string) {
  if (sample.every((s) => typeof s === "string"))
    return markdown.split(/\n{2,}/);
  if (!sample.every(record)) throw new UnknownConvention();
  return marked
    .lexer(markdown)
    .filter((t) => t.type !== "space")
    .map((t) => {
      const type = t.type === "heading" ? ["heading", "h" + t.depth] : [t.type];
      const like = sample.find((x) => type.includes(String(x.type)));
      if (!like || (t.type !== "paragraph" && t.type !== "heading"))
        throw new UnknownConvention();
      return Object.fromEntries(
        Object.keys(like).map((key) => {
          if (key === "type") return [key, like.type];
          if (key === "level" && t.type === "heading") return [key, t.depth];
          if (/^(text|value|content)$/.test(key)) return [key, t.text];
          throw new UnknownConvention();
        }),
      );
    });
}

function prose(samples: unknown[], key: string, story: Content) {
  const { markdown } = story;
  if (Array.isArray(samples[0])) return blocks(samples.flat(), markdown);
  if (!samples.every((s) => typeof s === "string"))
    throw new UnknownConvention();
  if (/html$/i.test(key) || samples.every((s) => /<(?:p|h[1-6])[\s>]/i.test(s)))
    return marked.parse(markdown, { async: false });
  return markdown;
}

export function validate(
  value: unknown,
  samples: unknown[],
  short: boolean,
): void {
  const kind = (v: unknown) =>
    Array.isArray(v) ? "array" : v === null ? "null" : typeof v;
  const peers = samples.filter((item) => kind(item) === kind(value));
  if (!peers.length || value === undefined) throw new UnknownConvention();
  if (typeof value === "string") {
    const existing = peers.map(String);
    const max = Math.max(...existing.map((s) => s.length));
    const distinct = new Set(existing);
    if (max && !value.trim()) throw new UnknownConvention();
    const pattern =
      existing.length >= 3 &&
      [/^\d{4}-\d\d-\d\d$/, /^\d{4}-\d\d-\d\dT\d\d:\d\d/, /^\d+$/].find(
        (format) => existing.every((s) => format.test(s)),
      );
    if (pattern && !pattern.test(value)) throw new UnknownConvention();
    if (
      short &&
      peers.length >= 3 &&
      max > 0 &&
      max <= 80 &&
      value.length > max
    )
      throw new UnknownConvention();
    if (
      max <= 40 &&
      !existing.some((v) => /^https?:/.test(v)) &&
      peers.length >= 6 &&
      distinct.size <= Math.min(12, peers.length / 3) &&
      !distinct.has(value) &&
      !existing.every((s) => /^\d{4}-\d\d-\d\d/.test(s))
    )
      throw new UnknownConvention();
    return;
  }
  if (
    typeof value === "number" &&
    !Number.isInteger(value) &&
    peers.length >= 3 &&
    peers.every(Number.isInteger)
  )
    throw new UnknownConvention();
  if (Array.isArray(value)) {
    const arrays = peers.filter(Array.isArray);
    const all = arrays.flat();
    if (
      arrays.length >= 3 &&
      value.length < Math.min(...arrays.map((a) => a.length))
    )
      throw new UnknownConvention();
    const expected = arrays[0]!.at(-1);
    const last = value.at(-1);
    if (
      arrays.length >= 3 &&
      record(expected) &&
      typeof expected.type === "string" &&
      arrays.every((a) => a.at(-1)?.type === expected.type) &&
      (!record(last) || last.type !== expected.type)
    )
      throw new UnknownConvention();
    for (const child of value) {
      if (all.length) validate(child, all, false);
    }
    return;
  }
  if (!record(value)) return;
  const siblings = peers
    .filter(record)
    .filter((p) => typeof value.type !== "string" || p.type === value.type);
  if (!siblings.length) throw new UnknownConvention();
  for (const field of Object.keys(siblings[0]!)) {
    if (!(field in value) && siblings.every((s) => field in s))
      throw new UnknownConvention();
  }
  for (const [field, item] of Object.entries(value)) {
    validate(
      item,
      siblings.flatMap((s) => (Object.hasOwn(s, field) ? [s[field]] : [])),
      false,
    );
  }
}

export function fields(
  entries: Entry[],
  story: Content,
  includeBody: boolean,
  keys?: { slugKey: string; titleKey: string },
): Entry {
  const { article, plan, slug } = story;
  const current = entries[0]!;
  const result: Entry = Object.create(null);
  let bodies = 0;
  for (const [key, example] of Object.entries(current)) {
    if (["__proto__", "constructor", "prototype"].includes(key))
      throw new UnknownConvention();
    if (!article.target && !entries.every((e) => Object.hasOwn(e, key)))
      continue;
    const samples = entries.map((e) => e[key]).filter((v) => v !== undefined);
    const k = keyOf(key);
    let value;
    if (keys?.slugKey === key) value = slug;
    else if (keys?.titleKey === key) value = plan.title;
    else if (includeBody && proseKey(key)) {
      value = prose(samples, key, story);
      bodies++;
    } else value = metadata(key, example, story);
    if (value === undefined) {
      if (article.target) value = example;
      else if (
        constant.test(k) &&
        samples.every((s) => JSON.stringify(s) === JSON.stringify(example))
      )
        value = example;
      else if (samples.every((s) => s === null)) value = null;
      else throw new UnknownConvention();
    }
    validate(
      value,
      samples,
      !article.target &&
        keys?.slugKey !== key &&
        !proseKey(key) &&
        !coverKey(key),
    );
    result[key] = value;
  }
  if (includeBody && bodies !== 1) throw new UnknownConvention();
  return result;
}
