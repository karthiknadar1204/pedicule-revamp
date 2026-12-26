import { clean, localDocker, PreviewError, type Docker } from "./docker";
import { compile, prepare } from "./build";
import { capture, start, type PreviewCapture } from "./render";

import type { ArticleExpectation } from "./verify";
export { forwardedUrls, type ArticleExpectation } from "./verify";

export { cleanupSandbox, PreviewError, type Docker } from "./docker";
export type { PreviewCapture } from "./render";

export type PreviewInput = {
  id: string;
  article?: ArticleExpectation;
  directory: string;
  root: string;
  routes: string[];
  viewports: { width: number; height: number }[];
  publicConfig: Record<string, string>;
};

const running = new Set<string>();
export async function runPreview(
  input: PreviewInput,
  docker: Docker,
): Promise<PreviewCapture[]> {
  const { article, id, directory, root, routes, viewports, publicConfig } =
    input;
  if (
    !routes.length ||
    routes.length > 6 ||
    routes.some(
      (path) =>
        !/^\/(?!\/)[^\\#?\p{Cc}]*$/u.test(path) ||
        path.length > 1500 ||
        new URL(path, "http://localhost").pathname !== path,
    )
  )
    throw new PreviewError("INVALID_PATH");
  if (
    !viewports.length ||
    viewports.length > 3 ||
    viewports.some(
      (v) =>
        ![v.width, v.height].every(
          (n) => Number.isInteger(n) && n >= 240 && n <= 2560,
        ),
    )
  )
    throw new PreviewError("INVALID_VIEWPORT");
  if (
    article &&
    (![article.route, article.listing, article.home].every((path) =>
      routes.includes(path),
    ) ||
      article.route === article.listing ||
      article.route === article.home ||
      URL.parse(article.url)?.pathname.replace(/\/$/, "") !==
        article.route.replace(/\/$/, ""))
  )
    throw new PreviewError("INVALID_PATH");
  if (running.has(id)) throw new PreviewError("SANDBOX_BUSY");
  running.add(id);
  try {
    await clean(id, docker);
    const box = await prepare(docker, id, directory, root, publicConfig);
    const env = await compile(box, docker);
    const mode = await start(box, docker, routes, env);
    return await capture(box, docker, routes, viewports, mode, article);
  } finally {
    try {
      await clean(id, docker);
    } finally {
      running.delete(id);
    }
  }
}

export const previewSite = (input: PreviewInput) =>
  runPreview(input, localDocker);
