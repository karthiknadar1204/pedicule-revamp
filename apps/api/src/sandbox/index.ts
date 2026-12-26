import { clean, localDocker, PreviewError, type Docker } from "./docker";
import { compile, prepare } from "./build";
import { capture, start, type PreviewCapture } from "./render";

export { cleanupSandbox, PreviewError, type Docker } from "./docker";
export type { PreviewCapture } from "./render";

export type PreviewInput = {
  id: string;
  directory: string;
  root: string;
  routes: string[];
  viewports: { width: number; height: number }[];
  publicConfig: Record<string, string>;
};

export async function runPreview(
  input: PreviewInput,
  docker: Docker,
): Promise<PreviewCapture[]> {
  const { id, directory, root, routes, viewports, publicConfig } = input;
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
  await clean(id, docker);
  try {
    const box = await prepare(docker, id, directory, root, publicConfig);
    const env = await compile(box, docker);
    const mode = await start(box, docker, routes, env);
    return await capture(box, docker, routes, viewports, mode);
  } finally {
    await clean(id, docker);
  }
}

export const previewSite = (input: PreviewInput) =>
  runPreview(input, localDocker);
