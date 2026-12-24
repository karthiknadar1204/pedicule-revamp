import {
  createTarDecoder,
  createTarPacker,
  createGzipDecoder,
  createGzipEncoder,
} from "modern-tar";
import { safeSourceText } from "@repo/github";
import { PreviewError } from "./sandbox-error";

const excluded =
  /(^|\/)(?:\.env[^/]*|\.git|\.npmrc|\.yarnrc[^/]*|\.netrc|\.ssh|\.aws|\.config|node_modules|[^/]*\.(?:pem|key|pfx|p12|jks)|id_(?:rsa|ed25519)|(?:credentials|service-account)[^/]*\.json)(?:$|\/)/i;

export async function buildArchive(archive: Uint8Array) {
  const { readable, controller } = createTarPacker();
  const result = new Response(
    readable.pipeThrough(createGzipEncoder()),
  ).arrayBuffer();
  let total = 0;
  try {
    const entries = new Response(Buffer.from(archive))
      .body!.pipeThrough(createGzipDecoder())
      .pipeThrough(createTarDecoder({ strict: true }));
    for await (const { header, body } of entries) {
      const { name, size, type, mode } = header;
      total += size;
      if (total > 512 * 1024 * 1024) throw new PreviewError("GITHUB_TOO_LARGE");
      if (type === "directory" || excluded.test(name)) {
        await body.pipeTo(new WritableStream());
        continue;
      }
      if (
        type !== "file" ||
        name.split("/").some((p) => !p || p === "." || p === "..") ||
        !name.includes("/") ||
        name.includes("\\")
      )
        throw new PreviewError("GITHUB_UNSAFE");
      const target = controller.add({ name, size, mode });
      if (
        !/\.(?:[cm]?[tj]sx?|json|env|toml|ya?ml|ini|cfg|sh|py|rb|php|vue|svelte|astro|txt|sql|graphql|html?|xml|svg|css|s[ac]ss|mdx?|markdown|lock|conf|properties|tf|java|go|rs)$/i.test(
          name,
        )
      ) {
        await body.pipeTo(target);
        continue;
      }
      if (size > 32 * 1024 * 1024) throw new PreviewError("GITHUB_TOO_LARGE");
      const data = new Uint8Array(await new Response(body).arrayBuffer());
      if (!safeSourceText(new TextDecoder().decode(data)))
        throw new PreviewError("GITHUB_UNSAFE");
      const writer = target.getWriter();
      await writer.write(data);
      await writer.close();
    }
    controller.finalize();
    return new Uint8Array(await result);
  } catch (error) {
    controller.error(error);
    await result.catch(() => {});
    throw error instanceof PreviewError
      ? error
      : new PreviewError("GITHUB_UNSAFE");
  }
}
