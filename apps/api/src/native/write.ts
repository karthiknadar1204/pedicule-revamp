import { posix } from "node:path";
import type { NativeImplementation } from "@repo/contracts";
import { scope } from "./project";
import { publicPath } from "./routes";
import {
  NativeWriteError,
  UnknownConvention,
  type NativeInput,
} from "./write-content";
import { fields } from "./write-fields";
import { writeMarkdown } from "./write-markdown";
import { prepareStore, storeSlugs } from "./write-store";

export { NativeWriteError } from "./write-content";

function leaf(route: string) {
  const clean = publicPath(route);
  if (!clean || clean === "/" || /[?#]/.test(route))
    throw new NativeWriteError("Invalid public article route.");
  return posix.basename(clean).replace(/\.html?$/, "");
}

export function nativeSlug(
  native: NativeImplementation,
  files: ReadonlyMap<string, string>,
  slug: string,
) {
  const { store } = native.articles;
  if (
    !store ||
    native.articleRoutes.length < 2 ||
    (store.format !== "file" && !files.has(store.path))
  )
    return slug;
  let samples;
  try {
    samples = storeSlugs(store, files);
  } catch (error) {
    if (error instanceof UnknownConvention || error instanceof SyntaxError)
      throw new NativeWriteError("The article slugs could not be verified.");
    throw error;
  }
  const first = samples[0]!;
  let name = slug.toLowerCase();
  for (
    let i = first.lastIndexOf("-");
    i > 0;
    i = first.lastIndexOf("-", i - 1)
  ) {
    const part = first.slice(0, i + 1);
    if (!samples.every((s) => s.startsWith(part))) continue;
    if (part.length <= 12 && !name.startsWith(part)) name = part + name;
    break;
  }
  for (let i = first.indexOf("-"); i >= 0; i = first.indexOf("-", i + 1)) {
    const part = first.slice(i);
    if (!samples.every((s) => s.endsWith(part))) continue;
    if (part.length <= 12 && !name.endsWith(part)) name += part;
    break;
  }
  return name;
}

export function verifiedInput(input: NativeInput) {
  const { article, native, route } = input;
  const { pattern } = native.articles;
  const { draft, plan, preview } = article;
  if (
    !draft ||
    !plan ||
    !preview ||
    article.review !== "approved" ||
    article.superseded ||
    article.status !== "completed" ||
    !draft.markdown.trim()
  )
    throw new NativeWriteError("An approved current manuscript is required.");
  const slug = leaf(route);
  const target = article.target && URL.parse(article.target);
  const base = article.evidence?.site.url
    ? new URL(article.evidence.site.url).pathname.replace(/\/+$/, "")
    : "";
  const canonical = URL.parse(preview.url);
  if (
    !canonical ||
    !["http:", "https:"].includes(canonical.protocol) ||
    canonical.username ||
    canonical.password ||
    publicPath(canonical.pathname) !== publicPath(route) ||
    (target &&
      target.hostname.replace(/^www\./, "") !==
        canonical.hostname.replace(/^www\./, ""))
  )
    throw new NativeWriteError(
      "The destination does not match the approved website.",
    );
  if (
    pattern &&
    publicPath(pattern.replace("{slug}", slug)) !== publicPath(route) &&
    publicPath(base + pattern.replace("{slug}", slug)) !== publicPath(route)
  )
    throw new NativeWriteError(
      "The route does not match the article collection.",
    );
  if (
    plan.mode === "edit"
      ? !target || publicPath(target.pathname) !== publicPath(route)
      : article.target || slug !== nativeSlug(native, input.files, plan.slug)
  )
    throw new NativeWriteError("The article does not own this route.");
  if (
    !/^[\p{L}\p{N}][\p{L}\p{N}\p{M}_~-]*$/u.test(slug) ||
    [plan.title, plan.description, article.keyword].some((value) =>
      /[<>{}\r\n]/.test(value),
    )
  )
    throw new NativeWriteError("Unsafe article path or metadata.");
  const { files } = scope({
    root: native.root,
    files: input.files,
    paths: [...input.files.keys()],
    routes: [],
  });
  function verified(changes: Map<string, string>) {
    for (const [path, text] of changes) {
      if (
        !text.trim() ||
        text.length > 1_250_000 ||
        path.startsWith("/") ||
        posix.normalize(path) !== path ||
        /[\\\p{Cc}]/u.test(path) ||
        path.split("/").some((segment) => segment.startsWith(".")) ||
        (native.root && !path.startsWith(native.root + "/")) ||
        (input.files.has(path) && !files.has(path))
      )
        throw new NativeWriteError(
          "Article change is outside the verified collection.",
        );
    }
    return changes;
  }
  return { scoped: { ...input, files }, slug, verified };
}

export function writeNative(input: NativeInput): Map<string, string> {
  const { kind, store } = input.native.articles;
  if (!["markdown", "mdx", "structured"].includes(kind)) return new Map();
  const { scoped, slug, verified } = verifiedInput(input);
  try {
    if (!store) return verified(writeMarkdown(scoped, slug));
    const draft = prepareStore(scoped, store, slug);
    const story = draft.render(draft.coverInBody, draft.separateFaq);
    const entry = fields(draft.peers, story, true, store);
    return verified(draft.save(story, entry));
  } catch (error) {
    if (error instanceof UnknownConvention) return new Map();
    if (error instanceof SyntaxError)
      throw new NativeWriteError("The article collection could not be read.");
    throw error;
  }
}
