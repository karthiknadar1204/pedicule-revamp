import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname, posix } from "node:path";
import { NativeFailure, nativeDestination, type NativeBuild } from "@repo/db";
import { readEvidencePage } from "worker/article-evidence-fetch";
import {
  githubApp,
  repositoryArchive,
  repositoryHead,
} from "../setup-github-client";
import {
  extractRepository,
  safeSourceText,
  type SourceTree,
} from "../repository-archive";
import { publicSettings } from "../repository-preview";
import { buildPreview } from "../sandbox/provider";
import {
  PreviewError,
  forwardedUrls,
  type ArticleExpectation,
} from "../sandbox";
import { writeNative, nativeSlug, NativeWriteError } from "./write";
import { writeCustom } from "./write-custom";
import { design } from "./design";
import { assess } from "./visual";
export { readNativeCapture } from "./visual";

type Env = Record<string, string | undefined>;
const sizes = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
];
const maxRepairs = 2;
function retry(input: NativeBuild, problems: string[]) {
  const { diagnostics, view } = input;
  const issues = [...new Set([...problems, ...diagnostics])]
    .slice(0, 12)
    .map((s) => s.slice(0, 440));
  if (view.repairs >= maxRepairs)
    throw new NativeFailure(issues.join(" ").slice(0, 770));
  diagnostics.splice(0, diagnostics.length, ...issues);
  view.repairs++;
  view.step = "Repairing the preview · " + view.repairs + " of " + maxRepairs;
  view.reason = issues[0] ?? null;
  return "continue" as const;
}
function validate(input: NativeBuild, tree: SourceTree) {
  const { view, files, native } = input;
  if (!files.size || files.size > 32)
    throw new NativeFailure("No bounded website changes were produced.");
  let bytes = 0;
  view.files = [];
  for (const [path, text] of files) {
    const before = tree.files.get(path);
    if (
      !path ||
      posix.isAbsolute(path) ||
      posix.normalize(path) !== path ||
      /[\\\p{Cc}]/u.test(path) ||
      path.split("/").some((part) => !part || part.startsWith(".")) ||
      (native.root && !path.startsWith(native.root + "/")) ||
      (!before &&
        tree.paths.some((p) => p.toLowerCase() === path.toLowerCase())) ||
      !safeSourceText(text) ||
      !text.trim() ||
      before === text ||
      (before && text.length < before.length * 0.65)
    )
      throw new NativeFailure(
        "The website change would overwrite, clear or expose an unrelated file.",
      );
    bytes += Buffer.byteLength(text);
    view.files.push({ path, created: before === undefined });
  }
  if (bytes > 2200000)
    throw new NativeFailure(
      "The website changes are too large for an isolated preview.",
    );
}

async function propose(input: NativeBuild, tree: SourceTree) {
  const { article, native, view, files } = input;
  const kind = native.articles.kind;
  const stored = ["markdown", "mdx", "structured"].includes(kind);
  if (!files.size && stored) {
    const request = { article, native, files: tree.files, route: view.route };
    let changes = writeNative(request);
    if (!changes.size && kind === "structured")
      changes = await writeCustom(request, input.generate);
    if (!changes.size)
      throw new NativeFailure(
        "The article store has an unsupported schema. Check the collection before creating a page.",
      );
    for (const [path, text] of changes) files.set(path, text);
  } else {
    if (!stored && article.target && !files.size)
      throw new NativeFailure(
        "This update requires an existing writable article store at the exact approved URL.",
      );
    await input.progress(
      input.diagnostics.length
        ? "Repairing the affected website files"
        : "Designing pages from the repository’s components",
    );
    await design(input, tree, stored);
  }
  validate(input, tree);
  input.diagnostics.length = 0;
  view.reason = null;
  view.step = "Changes prepared for sandbox validation";
}

export async function buildNative(
  input: NativeBuild,
  env: Env,
): Promise<"ready" | "continue"> {
  const { repo, article, native, view, files, site, exclusions } = input;
  const app = githubApp(env);
  if (!app || !env.REDIS_URL)
    throw new NativeFailure(
      "Connect the GitHub App and preview cache before building.",
    );
  if (
    !article.plan ||
    !article.draft ||
    !article.preview ||
    article.review !== "approved" ||
    article.superseded ||
    article.revision !== view.revision
  )
    throw new NativeFailure("Approve the current revision before building.");
  const confirm = async () => {
    const head = await repositoryHead(app, repo, repo);
    if (
      head.sha !== repo.sha ||
      head.branch !== repo.branch ||
      head.fullName !== repo.fullName
    )
      throw new NativeFailure(
        "The repository changed. Reinspect its current branch before previewing.",
      );
  };
  await confirm();
  const dir = await mkdtemp(join(tmpdir(), "pedicule-build-"));
  try {
    const tree = await extractRepository(
      await repositoryArchive(app, repo),
      dir,
    );
    const slug = article.target
      ? article.plan.slug
      : nativeSlug(native, tree.files, article.plan.slug);
    Object.assign(view, nativeDestination(site, native, article.plan, slug));
    const { route, listing } = view;
    const url = new URL(route, site).href;
    const home = new URL(site).pathname;
    const preview = article.preview;
    preview.url = url;
    const graph = preview.schema["@graph"];
    const main = Array.isArray(graph) ? graph[0] : preview.schema;
    main.mainEntityOfPage = { "@type": "WebPage", "@id": url };
    if (!files.size || input.diagnostics.length) {
      try {
        await propose(input, tree);
      } catch (error) {
        if (error instanceof NativeWriteError)
          throw new NativeFailure(error.message);
        if (
          (error instanceof NativeFailure || error instanceof SyntaxError) &&
          view.repairs < maxRepairs
        )
          return retry(input, [
            error instanceof SyntaxError
              ? "Return valid proposal JSON."
              : error.message,
          ]);
        throw error;
      }
      return "continue";
    }
    validate(input, tree);
    for (const [path, text] of files) {
      const dest = join(dir, path);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, text, {
        mode: 0o600,
        flag: tree.files.has(path) ? "w" : "wx",
      });
    }
    await input.progress("Building the website in isolation");
    const expected: ArticleExpectation = {
      route,
      listing,
      home,
      url,
      title: article.plan.title,
      description: preview.excerpt,
      author: preview.author,
      markdown: article.draft.markdown,
      faq: article.draft.faq,
      images: article.draft.figures.length + Number(!!article.draft.cover),
      forwarded: native.forwarded,
    };
    const shots = await buildPreview(
      {
        id: view.id,
        root: native.root,
        directory: dir,
        article: expected,
        viewports: sizes,
        routes: [...new Set([route, listing, home])],
        publicConfig: await publicSettings(site, tree.files, exclusions),
      },
      env,
    );
    await input.progress("Checking navigation, links and metadata");
    const problems: string[] = [];
    for (const link of forwardedUrls(expected)) {
      const result = await readEvidencePage(link, input.language);
      if (!result.ok)
        problems.push(
          "The external route could not be confirmed at " +
            new URL(link).pathname +
            ".",
        );
    }
    const findings = await assess(input, shots, home, env.REDIS_URL, problems);
    if (findings.length) return retry(input, findings);
    await confirm();
    view.reason = null;
    return "ready";
  } catch (error) {
    if (error instanceof PreviewError) {
      if (error.diagnostics) return retry(input, [error.diagnostics]);
      throw new NativeFailure(
        "The isolated build stopped. " +
          error.code.replaceAll("_", " ").toLowerCase() +
          ".",
      );
    }
    throw error;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
