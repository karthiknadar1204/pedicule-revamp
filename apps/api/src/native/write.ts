import { posix } from "node:path";
import type { NativeImplementation } from "@repo/contracts";
import { scope } from "./project";
import { publicPath } from "./routes";
import {
  NativeWriteError,
  UnknownConvention,
  type NativeInput,
} from "./write-content";
import { writeMarkdown } from "./write-markdown";
import { writeStore } from "./write-store";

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
  const samples = native.articleRoutes.map(leaf);
  const initial = samples[0]!;
  let name = slug;
  for (let n = Math.min(12, initial.length - 1); n > 0; n--) {
    const start = initial.slice(0, n);
    if (start.endsWith("-") && samples.every((s) => s.startsWith(start))) {
      if (!name.startsWith(start)) name = start + name;
      break;
    }
  }
  for (let n = Math.min(12, initial.length - 1); n > 0; n--) {
    const end = initial.slice(-n);
    if (end.startsWith("-") && samples.every((s) => s.endsWith(end))) {
      if (!name.endsWith(end)) name += end;
      break;
    }
  }
  return name;
}

export function writeNative(input: NativeInput): Map<string, string> {
  const { article, native, route } = input;
  const { kind, pattern, store } = native.articles;
  if (!["markdown", "mdx", "structured"].includes(kind)) return new Map();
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
  if (
    pattern &&
    publicPath(pattern.replace("{slug}", slug)) !== publicPath(route)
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
  const scoped = { ...input, files };
  try {
    const changes = store
      ? writeStore(scoped, store, slug)
      : writeMarkdown(scoped, slug);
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
  } catch (error) {
    if (error instanceof UnknownConvention) return new Map();
    if (error instanceof SyntaxError)
      throw new NativeWriteError("The article collection could not be read.");
    throw error;
  }
}
