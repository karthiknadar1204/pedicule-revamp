import { createHash } from "node:crypto";
import { posix } from "node:path";
import type {
  ArticleDetail,
  ArticleVisual,
  NativeImplementation,
} from "@repo/contracts";
import { marked } from "marked";

export type NativeInput = {
  article: ArticleDetail;
  native: NativeImplementation;
  files: ReadonlyMap<string, string>;
  route: string;
};

export class NativeWriteError extends Error {}
export class UnknownConvention extends Error {}
export type Entry = Record<string, unknown>;
export const keyOf = (key: string) => key.toLowerCase().replaceAll(/[_-]/g, "");
export const coverKey = (key: string) =>
  /^(cover|image|heroimage|hero|thumbnail|coverimage|ogimage|coverurl|imageurl)$/.test(
    keyOf(key),
  );
export const record = (item: unknown): item is Entry =>
  !!item && typeof item === "object" && !Array.isArray(item);
export const eol = (text: string) => (text.includes("\r\n") ? "\r\n" : "\n");

function slugPath(url: string, origin: URL) {
  const link = URL.parse(url, origin);
  if (
    !link ||
    !["https:", "http:"].includes(link.protocol) ||
    link.username ||
    link.password ||
    /[\\\p{Cc}]/u.test(url) ||
    url.startsWith("//") ||
    /^[^/:?]*&(?:#|[a-z]+;)/i.test(url)
  )
    throw new NativeWriteError("Unsafe article link.");
  const clean = (s: string) => s.replace(/^www\./, "");
  if (!/^https?:\/\//i.test(url) || clean(link.host) !== clean(origin.host))
    return url;
  return link.pathname + link.search + link.hash;
}

function safeMarkdown(text: string, origin: URL) {
  const tokens = marked.lexer(text);
  marked.walkTokens(tokens, (token) => {
    if (token.type === "html" || token.type === "image" || token.type === "def")
      throw new NativeWriteError(
        "Use reviewed Markdown and verified illustrations.",
      );
    if (token.type === "link") slugPath(token.href, origin);
  });
  return tokens
    .map((t, i) => {
      if (t.type === "code") return t.raw;
      if (
        t.type === "space" &&
        /^[ \t]*\n$/.test(t.raw) &&
        /^\d{1,9}[.)]$/.test(tokens[i - 1]?.raw ?? "") &&
        tokens[i + 1]?.type === "paragraph"
      )
        return " ";
      if (
        /^\s*(?:import|export)\s/m.test(t.raw) ||
        /[{}]|<(?=[a-z!/])/i.test(t.raw.replace(/`+[^`\n]*`+/g, " "))
      )
        throw new NativeWriteError(
          "Article content may not introduce executable markup.",
        );
      return t.raw.replace(
        /`+[^`\n]*`+|\]\((https?:\/\/[^()\s]+)\)|([ \t]+\([,; \t]*[,;][,; \t]*\)(?=[.!?]))/gi,
        (match, url: string | undefined, empty: string | undefined) =>
          empty ? "" : url ? "](" + slugPath(url, origin) + ")" : match,
      );
    })
    .join("");
}

function assetPath(
  input: NativeInput,
  dir: string,
  sample: string,
  name: string,
) {
  const { root } = input.native;
  const folder = posix.dirname(sample);
  if (/^\.\.?\//.test(sample) && /^[\p{L}\p{M}\p{N}_./-]+$/u.test(sample)) {
    const path = posix.join(dir, folder, name);
    if (
      /^(?:\/|\.\.\/)/.test(path) ||
      (root && !path.startsWith(root + "/")) ||
      path.split("/").some((p) => p.startsWith("."))
    )
      throw new NativeWriteError(
        "The article image path leaves its public source folder.",
      );
    return { path, ref: folder + "/" + name };
  }
  const media =
    /^\/(?!\/)[\p{L}\p{M}\p{N}_./-]+$/u.test(sample) &&
    !sample.split("/").some((p) => p.startsWith("."))
      ? folder
      : "/images";
  const choices: string[] = [];
  let parent = dir;
  while (parent !== "." && parent !== "/" && parent !== root) {
    choices.push(posix.join(parent, "public"), posix.join(parent, "static"));
    parent = posix.dirname(parent);
  }
  choices.push(posix.join(root, "public"), posix.join(root, "static"));
  const paths = Array.from(input.files.keys());
  const base =
    choices.find((p) => input.files.has(p + sample)) ??
    choices.find((p) => paths.some((path) => path.startsWith(p + "/"))) ??
    posix.join(root, "public");
  return { path: posix.join(base, media, name), ref: posix.join(media, name) };
}

function artwork(
  input: NativeInput,
  visual: ArticleVisual,
  dir: string,
  example: string,
  slug: string,
  changes: Map<string, string>,
) {
  const { svg } = visual;
  if (
    svg.length > 120000 ||
    !/^<svg\b[\s\S]+<\/svg>\s*$/.test(svg) ||
    /<(?!\/?(?:svg|defs|radialGradient|linearGradient|pattern|stop|path|circle|rect|line|text|tspan|g|polyline|polygon|ellipse|title|desc)\b)|\b(?:href|src|style|on\w+)\s*=|url\(\s*(?!#)/i.test(
      svg,
    )
  )
    throw new NativeWriteError(
      "The artwork contains an unsupported SVG element or reference.",
    );
  const hash = createHash("sha256").update(svg).digest("hex").slice(0, 12);
  const { path, ref } = assetPath(
    input,
    dir,
    example,
    slug + "-" + hash + ".svg",
  );
  const prior = input.files.get(path);
  if (prior !== undefined && prior !== svg)
    throw new NativeWriteError(
      "An unrelated illustration already uses this path.",
    );
  if (prior === undefined) changes.set(path, svg);
  return ref;
}

export function content(
  input: NativeInput,
  path: string,
  slug: string,
  sample: Entry,
  options: { titleInBody: boolean; coverInBody: boolean; separateFaq: boolean },
) {
  const { article } = input;
  const draft = article.draft!,
    plan = article.plan!,
    preview = article.preview!;
  const origin = new URL(preview.url);
  const changes = new Map<string, string>();
  const dir = posix.dirname(path);
  const cover = sampleImage(sample);
  const save = (image: ArticleVisual) =>
    artwork(input, image, dir, cover, slug, changes);
  const image = draft.cover ? save(draft.cover) : null;
  const plain = (s: string) =>
    s
      .replace(/[\r\n]+/g, " ")
      .replace(/[\\[\]`*{}<>]/g, "")
      .trim();
  const picture = (ref: string, alt: string) =>
    "![" + plain(alt) + "](" + ref + ")";
  let md = draft.markdown.replaceAll("\r\n", "\n").trim();
  const faq = draft.faq.map(({ question, answer }) => ({
    question: safeMarkdown(question, origin),
    answer: safeMarkdown(answer, origin),
  }));
  const faqAt = draft.faqHeading
    ? md.lastIndexOf("\n## " + draft.faqHeading + "\n")
    : -1;
  if (faq.length && options.separateFaq && faqAt >= 0) md = md.slice(0, faqAt);
  if (faq.length && !options.separateFaq && faqAt < 0) {
    if (!draft.faqHeading) throw new UnknownConvention();
    md +=
      "\n\n## " +
      draft.faqHeading +
      "\n\n" +
      faq.map((f) => "### " + f.question + "\n\n" + f.answer).join("\n\n");
  }
  md = safeMarkdown(md, origin)
    .replace(/^#\s[^\n]+\n+/, "")
    .trim();
  for (const f of draft.figures) {
    const section = "## " + f.heading;
    const index = md.split("\n").indexOf(section);
    if (index < 0) throw new UnknownConvention();
    const lines = md.split("\n");
    lines.splice(
      index + 1,
      0,
      "",
      picture(save(f), f.alt),
      ...(f.caption ? ["", plain(f.caption)] : []),
    );
    md = lines.join("\n");
  }
  if (image && options.coverInBody)
    md = picture(image, draft.cover!.alt) + "\n\n" + md;
  if (options.titleInBody) md = "# " + plan.title + "\n\n" + md;
  return { slug, plan, article, preview, faq, markdown: md, image, changes };
}
function sampleImage(sample: Entry): string {
  for (const [key, value] of Object.entries(sample)) {
    if (coverKey(key)) {
      if (typeof value === "string") return value;
      if (record(value) && typeof value.src === "string") return value.src;
    }
  }
  return "";
}
export type Content = ReturnType<typeof content>;
