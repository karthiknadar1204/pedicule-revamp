import { posix } from "node:path";
import { articleStem, details } from "./markdown";
import {
  content,
  coverKey,
  eol,
  keyOf,
  NativeWriteError,
  record,
  UnknownConvention,
  type Entry,
  type NativeInput,
} from "./write-content";
import { faqKey, metadata } from "./write-fields";

const header = /^---[ \t]*\n([\s\S]*?)\n(---|\.\.\.)[ \t]*(?:\n|$)/;
function parse(text: string) {
  if (text.length > 32000 || /^[ \t]*(?:<<:|[^\n]*:\s+[&*!]\w)/m.test(text))
    throw new UnknownConvention();
  let result: unknown;
  try {
    result = Bun.YAML.parse(text);
  } catch {
    throw new UnknownConvention();
  }
  if (!record(result)) throw new UnknownConvention();
  return result;
}

function scalar(value: unknown, prior: string) {
  if (typeof value !== "string") return JSON.stringify(value);
  if (prior.startsWith("'")) return "'" + value.replaceAll("'", "''") + "'";
  if (
    !prior.startsWith('"') &&
    /^[\p{L}\p{N}./][^\n\r#]*$/u.test(value) &&
    !value.includes(": ") &&
    !/^(?:yes|no|on|off|true|false|null)$/i.test(value)
  ) {
    try {
      if (Bun.YAML.parse(value) === value) return value;
    } catch {
      return JSON.stringify(value);
    }
  }
  return JSON.stringify(value);
}

export function writeMarkdown(input: NativeInput, slug: string) {
  const { native, files, article } = input;
  const { directory, template, dated } = native.articles;
  if (!template || !directory || !files.has(template))
    throw new UnknownConvention();
  const nested = posix.dirname(template) !== directory;
  const members = [...files.keys()].filter((p) =>
    nested
      ? posix.dirname(posix.dirname(p)) === directory &&
        posix.basename(p) === posix.basename(template)
      : posix.dirname(p) === directory && /\.(?:mdx?|markdown)$/i.test(p),
  );
  const found = members.filter(
    (p) => details(p, files.get(p)!).slug.toLowerCase() === slug.toLowerCase(),
  );
  const edit = !!article.target;
  if (
    edit
      ? found.length !== 1 ||
        details(found[0]!, files.get(found[0]!)!).slug !== slug
      : found.length > 0
  )
    throw new NativeWriteError(
      "The article slug is occupied or the requested update is ambiguous.",
    );
  const basis = found[0] ?? template;
  const before = files.get(basis)!;
  const date = article.preview!.published.slice(0, 10);
  const stem = dated ? date + "-" + slug : slug;
  const filename = nested
    ? posix.join(stem, posix.basename(template))
    : stem + posix.extname(template);
  const path = found[0] ?? posix.join(directory, filename);
  if (
    !edit &&
    members.some((p) => articleStem(p).toLowerCase() === stem.toLowerCase())
  )
    throw new NativeWriteError("The article filename is occupied.");
  const text = before.replaceAll("\r\n", "\n").trimStart();
  const match = header.exec(text);
  const sample = match ? parse(match[1]!) : {};
  if (!match && text.startsWith("---")) throw new UnknownConvention();
  const oldBody = text.slice(match?.[0].length ?? 0).trimStart();
  if (
    edit &&
    (/^(?:import|export)\s/m.test(oldBody) ||
      /<[A-Z][\w.]*[\s/>]/.test(oldBody))
  )
    throw new UnknownConvention();
  const cover = Object.keys(sample).find(coverKey);
  const title = Object.keys(sample).find((key) =>
    /^(title|heading|headline)$/.test(keyOf(key)),
  );
  const story = content(input, path, slug, sample, {
    titleInBody: !title || /^#\s/.test(oldBody),
    coverInBody:
      !cover ||
      (typeof sample[cover] === "string" &&
        oldBody.includes("](" + sample[cover] + ")")),
    separateFaq: Object.keys(sample).some(faqKey),
  });
  const nl = eol(before);
  let result = story.markdown;
  if (match) {
    const expected: Entry = Object.create(null);
    const fields = new Set<string>();
    const sections = match[1]!.split(/\n(?=[\w-]+[ \t]*:)/);
    const lines = sections.map((section) => {
      const pair = /^([\w-]+)[ \t]*:[ \t]*(.*)/.exec(section);
      if (!pair) throw new UnknownConvention();
      const key = pair[1]!;
      if (fields.has(key) || !Object.hasOwn(sample, key))
        throw new UnknownConvention();
      fields.add(key);
      const k = keyOf(key);
      const original = sample[key];
      const keep =
        /^(layout|lang|language|locale|category|categories|type|template|collection|theme)$/.test(
          k,
        );
      let value = metadata(key, original, story);
      if (value === undefined) {
        if (edit || keep) value = original;
        else throw new UnknownConvention();
      }
      expected[key] = value;
      if (JSON.stringify(value) === JSON.stringify(original)) return section;
      return key + ": " + scalar(value, pair[2]!.trim());
    });
    const front = lines.join("\n");
    if (JSON.stringify(parse(front)) !== JSON.stringify(expected))
      throw new UnknownConvention();
    result = "---\n" + front + "\n" + match[2] + "\n\n" + result;
  }
  const after = (result.trimEnd() + "\n").replaceAll("\n", nl);
  if (before !== after || !edit) story.changes.set(path, after);
  return story.changes;
}
