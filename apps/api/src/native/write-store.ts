import type {
  ArrayExpression,
  Expression,
  ObjectExpression,
} from "@babel/types";
import type { ArticleStore } from "@repo/contracts";
import { posix } from "node:path";
import { literal, roots, unwrap } from "./stores";
import {
  content,
  coverKey,
  eol,
  NativeWriteError,
  record,
  UnknownConvention,
  type Content,
  type Entry,
  type NativeInput,
} from "./write-content";
import { faqKey } from "./write-fields";

function locate(store: ArticleStore, text: string) {
  const fields = [...store.collection];
  const root = store.format === "json" ? "" : fields.shift();
  if (root === undefined) throw new UnknownConvention();
  let node = roots(store.path, text).get(root);
  if (!node) throw new UnknownConvention();
  for (const key of fields) {
    if (node.type !== "ObjectExpression") throw new UnknownConvention();
    const props = node.properties.filter(
      (p) =>
        p.type === "ObjectProperty" &&
        !p.computed &&
        (p.key.type === "Identifier"
          ? p.key.name
          : p.key.type === "StringLiteral"
            ? p.key.value
            : null) === key,
    );
    if (props.length !== 1 || props[0]?.type !== "ObjectProperty")
      throw new UnknownConvention();
    node = unwrap(props[0].value as Expression);
  }
  if (node.type !== "ArrayExpression") throw new UnknownConvention();
  const entries = literal(node, 0);
  if (!Array.isArray(entries) || !entries.length || !entries.every(record))
    throw new UnknownConvention();
  return { node, entries };
}
function indent(text: string, at: number) {
  return text.slice(text.lastIndexOf("\n", at) + 1, at).match(/^[ \t]*/)![0];
}
function style(path: string, text: string, at: number) {
  const nl = eol(text);
  const prefix = indent(text, at);
  const multiline = text.includes("\n");
  const unit = text.match(/\n([\t ]+)\S/)?.[1] ?? "  ";
  const single = !path.endsWith(".json") && /:\s*'/.test(text);
  const bare = !path.endsWith(".json") && /[{,]\s*[\w$]+\s*:/.test(text);
  function serialize(value: unknown) {
    const body = JSON.stringify(value, null, multiline ? unit : "").replaceAll(
      "\n",
      nl + prefix,
    );
    if (!single && !bare) return body;
    return body.replace(/"(?:[^"\\]|\\.)*"/g, (s: string, index: number) => {
      const key = s.slice(1, -1);
      if (
        bare &&
        body[index + s.length] === ":" &&
        /^[a-z_$][a-z\d_$]*$/i.test(key)
      )
        return key;
      return single
        ? "'" + key.replace(/\\"/g, '"').replaceAll("'", "\\'") + "'"
        : s;
    });
  }
  return { serialize, sep: multiline ? nl + prefix : " " };
}

function replace(
  path: string,
  text: string,
  node: ArrayExpression | ObjectExpression,
  index: number,
  edit: boolean,
  item: (serialize: (v: unknown) => string) => string,
) {
  const items =
    node.type === "ArrayExpression" ? node.elements : node.properties;
  const at = items[index],
    last = items.at(-1);
  if (!last || last.start == null || last.end == null)
    throw new UnknownConvention();
  const { serialize, sep } = style(path, text, at?.start ?? last.start);
  const value = item(serialize);
  if (at?.start != null && at.end != null)
    return (
      text.slice(0, at.start) +
      value +
      (edit ? text.slice(at.end) : "," + sep + text.slice(at.start))
    );
  if (edit) throw new UnknownConvention();
  return text.slice(0, last.end) + "," + sep + value + text.slice(last.end);
}

function entriesByFile(
  store: ArticleStore,
  files: ReadonlyMap<string, string>,
) {
  const directory = posix.dirname(store.path);
  const result = new Map<string, Entry>();
  for (const [path, text] of files) {
    if (!path.endsWith(".json") || posix.dirname(path) !== directory) continue;
    const row: unknown = JSON.parse(text);
    if (
      !record(row) ||
      !Object.hasOwn(row, store.slugKey) ||
      !Object.hasOwn(row, store.titleKey)
    )
      continue;
    const slug = row[store.slugKey];
    if (typeof slug !== "string" || store.path.replace("{slug}", slug) !== path)
      throw new UnknownConvention();
    result.set(slug, row);
  }
  return result;
}

function companionValue(
  prior: Entry,
  posts: Map<string, Entry>,
  story: Content,
  store: ArticleStore,
) {
  const keys = [...posts.keys()];
  function next(values: unknown[], depth: number): unknown {
    if (depth > 6) throw new UnknownConvention();
    const first = values[0];
    if (values.every((v, i) => v === posts.get(keys[i]!)![store.titleKey]))
      return story.plan.title;
    if (typeof first === "string" && first.includes(keys[0]!)) {
      const [prefix, ...rest] = first.split(keys[0]!);
      if (
        rest.length === 1 &&
        values.every((v, i) => v === prefix! + keys[i] + rest[0])
      )
        return prefix! + story.slug + rest[0];
    }
    if (record(first) && values.every(record)) {
      if (
        values.some((v) => Object.keys(v).join() !== Object.keys(first).join())
      )
        throw new UnknownConvention();
      return Object.fromEntries(
        Object.keys(first).map((k) => [
          k,
          next(
            values.map((v) => v[k]),
            depth + 1,
          ),
        ]),
      );
    }
    if (values.every((v) => v === first) && JSON.stringify(first).length <= 80)
      return first;
    throw new UnknownConvention();
  }
  return next(
    keys.map((k) => prior[k]),
    0,
  );
}

function companions(
  input: NativeInput,
  store: ArticleStore,
  entries: Entry[],
  story: Content,
) {
  if (entries.length < 2) return;
  const posts = new Map(
    entries.map((row) => [String(row[store.slugKey]), row]),
  );
  const slugs = [...posts.keys()];
  const matches: Array<{ path: string; after: string }> = [];
  for (const [path, text] of input.files) {
    if (
      path === store.path ||
      text.length > 1_000_000 ||
      !/(?:registry|index|posts?|article|blog|guides?|nav|archive|routes?|content|catalog|data).*\.(?:json|[cm]?[jt]sx?)$/i.test(
        path,
      ) ||
      !slugs.slice(0, 3).every((s) => text.includes(s))
    )
      continue;
    let source;
    try {
      source = roots(path, text);
    } catch {
      continue;
    }
    for (const [name, node] of source) {
      if (node.type !== "ObjectExpression") continue;
      const prior = literal(node, 0);
      if (!record(prior) || !slugs.every((k) => Object.hasOwn(prior, k)))
        continue;
      const edit = !!input.article.target;
      if (!edit && Object.hasOwn(prior, story.slug))
        throw new NativeWriteError(
          "This article is already in the related registry.",
        );
      if (Object.keys(prior).length !== posts.size)
        throw new UnknownConvention();
      const value = companionValue(prior, posts, story, store);
      const position = edit
        ? node.properties.findIndex(
            (p) =>
              p.type === "ObjectProperty" &&
              (p.key.type === "StringLiteral"
                ? p.key.value
                : p.key.type === "Identifier"
                  ? p.key.name
                  : null) === story.slug,
          )
        : 0;
      if (position < 0) throw new UnknownConvention();
      const after = replace(
        path,
        text,
        node,
        position,
        edit,
        (serialize) => serialize(story.slug) + ": " + serialize(value),
      );
      const result = roots(path, after).get(name);
      const parsed = result && literal(result, 0);
      if (
        !record(parsed) ||
        Object.keys(parsed).length !== posts.size + Number(!edit) ||
        JSON.stringify(parsed[story.slug]) !== JSON.stringify(value) ||
        slugs.some(
          (k) =>
            k !== story.slug &&
            JSON.stringify(prior[k]) !== JSON.stringify(parsed[k]),
        )
      )
        throw new UnknownConvention();
      if (edit && JSON.stringify(prior[story.slug]) === JSON.stringify(value))
        continue;
      if (matches.some((m) => m.path === path) || matches.length >= 5)
        throw new UnknownConvention();
      matches.push({ path, after });
    }
  }
  for (const { path, after } of matches) story.changes.set(path, after);
}

function originalText(entry: Entry, neighbors: Entry[]) {
  function words(
    value: unknown,
    texts: Map<string, boolean>,
    heading: boolean,
    depth: number,
  ) {
    if (depth > 12) throw new UnknownConvention();
    if (typeof value === "string") {
      const text = value.trim();
      if (
        text &&
        (heading || text.length >= 20) &&
        !/^(?:https?:|\/|\d{4}-\d\d-\d\dT)/.test(text)
      )
        texts.set(text, heading || !!texts.get(text));
    } else if (Array.isArray(value)) {
      for (const item of value) words(item, texts, false, depth + 1);
    } else if (record(value)) {
      const title =
        typeof value.type === "string" &&
        /^(h[1-6]|heading)$/i.test(value.type);
      for (const [key, v] of Object.entries(value))
        if (key !== "type") words(v, texts, title, depth + 1);
    }
  }
  const proposed = new Map<string, boolean>();
  const uses = new Map<string, number>();
  words(entry, proposed, false, 0);
  for (const other of neighbors) {
    const existing = new Map<string, boolean>();
    words(other, existing, false, 0);
    for (const [text, heading] of existing) {
      if (!proposed.has(text)) continue;
      if (heading && proposed.get(text))
        throw new NativeWriteError(
          "A heading is already used by another article.",
        );
      uses.set(text, (uses.get(text) ?? 0) + 1);
    }
  }
  if ([...uses.values()].includes(1))
    throw new NativeWriteError(
      "The article repeats a passage from an existing entry.",
    );
}

function uniqueSlugs(entries: Entry[], store: ArticleStore) {
  const slugs = entries.map((row) => {
    const value = row[store.slugKey];
    if (typeof value !== "string") throw new UnknownConvention();
    return value;
  });
  if (entries.length < store.matched || new Set(slugs).size !== entries.length)
    throw new UnknownConvention();
  return slugs;
}

export function storeSlugs(
  store: ArticleStore,
  files: ReadonlyMap<string, string>,
) {
  if (store.format === "file")
    return uniqueSlugs([...entriesByFile(store, files).values()], store);
  return uniqueSlugs(locate(store, files.get(store.path) ?? "").entries, store);
}

export function prepareStore(
  input: NativeInput,
  store: ArticleStore,
  slug: string,
) {
  const { files, article } = input;
  const path = store.path.replace("{slug}", slug);
  const before = files.get(path);
  const collection =
    store.format === "file" ? null : locate(store, before ?? "");
  const entries = collection?.entries ?? [
    ...entriesByFile(store, files).values(),
  ];
  const slugs = uniqueSlugs(entries, store);
  const index = slugs.indexOf(slug);
  const edit = !!article.target;
  if (
    edit
      ? index === -1
      : slugs.some((s) => s.toLowerCase() === slug.toLowerCase())
  )
    throw new NativeWriteError(
      "The article slug is missing or already in use.",
    );
  const peers = [...entries];
  if (index >= 0) peers.unshift(...peers.splice(index, 1));
  const sample = peers[0]!;
  const keys = Object.keys(sample).filter(
    (k) => edit || peers.every((r) => Object.hasOwn(r, k)),
  );
  function render(coverInBody: boolean, separateFaq: boolean) {
    return content(input, path, slug, sample, {
      titleInBody: false,
      coverInBody,
      separateFaq,
    });
  }
  function save(story: Content, entry: Entry) {
    originalText(entry, edit ? peers.slice(1) : peers);
    if (collection && before) {
      const rank =
        store.order === "sorted"
          ? slugs.findIndex((s) => s.localeCompare(slug) > 0)
          : -1;
      const position = edit
        ? index
        : store.order === "start"
          ? 0
          : rank < 0
            ? entries.length
            : rank;
      const text = replace(path, before, collection.node, position, edit, (s) =>
        s(entry),
      );
      const next = locate(store, text).entries;
      const expected = [...entries];
      expected.splice(position, Number(edit), entry);
      if (JSON.stringify(next) !== JSON.stringify(expected))
        throw new NativeWriteError(
          "The proposed edit changes unrelated entries.",
        );
      if (text !== before) story.changes.set(path, text);
    } else {
      if (before !== undefined && !edit)
        throw new NativeWriteError(
          "The JSON article would overwrite an existing file.",
        );
      const source = files.get(
        store.path.replace("{slug}", String(sample[store.slugKey])),
      )!;
      const { serialize } = style(path, source, 0);
      const text =
        serialize(entry) + (source.endsWith("\n") ? eol(source) : "");
      if (JSON.stringify(JSON.parse(text)) !== JSON.stringify(entry))
        throw new UnknownConvention();
      if (text !== before) story.changes.set(path, text);
    }
    companions(input, store, entries, story);
    return story.changes;
  }
  return {
    peers,
    render,
    save,
    coverInBody: !keys.some(coverKey),
    separateFaq: keys.some(faqKey),
  };
}
