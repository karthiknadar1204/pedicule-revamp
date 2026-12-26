import { lstat, mkdir, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createGzipDecoder, createTarDecoder } from "modern-tar";
import { WorkspaceError } from "@repo/db";

const archiveLimit = 96 * 1024 * 1024;

export function downloadLocation(
  location: string | null,
  fullName: string,
  sha: string,
) {
  const url = location && URL.parse(location);
  if (
    !url ||
    url.origin !== "https://codeload.github.com" ||
    url.username ||
    url.password ||
    url.hash ||
    !["legacy.tar.gz", "tar.gz"].some(
      (folder) => url.pathname === "/" + fullName + "/" + folder + "/" + sha,
    )
  )
    throw new WorkspaceError(409, "GITHUB_UNSAFE");
  return url;
}

export async function archiveBytes(response: Response) {
  if (!response.ok || !response.body)
    throw new WorkspaceError(409, "GITHUB_UNAVAILABLE");
  if (Number(response.headers.get("content-length")) > archiveLimit) {
    await response.body.cancel();
    throw new WorkspaceError(409, "GITHUB_TOO_LARGE");
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body.getReader();
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > archiveLimit) {
      await reader.cancel();
      throw new WorkspaceError(409, "GITHUB_TOO_LARGE");
    }
    chunks.push(chunk.value);
  }
  const data = Buffer.concat(chunks, size);
  if (data[0] !== 31 || data[1] !== 139 || data[2] !== 8)
    throw new WorkspaceError(409, "GITHUB_UNSAFE");
  return data;
}

export async function downloadArchive(
  token: string,
  fullName: string,
  sha: string,
): Promise<Uint8Array> {
  try {
    const signal = AbortSignal.timeout(60000);
    const response = await fetch(
      "https://api.github.com/repos/" + fullName + "/tarball/" + sha,
      {
        headers: {
          Authorization: "Bearer " + token,
          "User-Agent": "Pedicule",
          Accept: "application/vnd.github+json",
        },
        redirect: "manual",
        signal,
      },
    );
    await response.body?.cancel();
    if (response.status !== 302)
      throw new WorkspaceError(409, "GITHUB_UNAVAILABLE");
    const location = downloadLocation(
      response.headers.get("location"),
      fullName,
      sha,
    );
    return await archiveBytes(
      await fetch(location, { redirect: "error", signal }),
    );
  } catch (error) {
    if (error instanceof WorkspaceError) throw error;
    throw new WorkspaceError(409, "GITHUB_UNAVAILABLE");
  }
}

const secrets =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|xox[baprs]-|sk-(?:live-|proj-)?|AIza|sk_live_|rk_live_)[a-zA-Z0-9_.-]{16,}|\beyJ[\w-]{12,}\.[\w-]{12,}\.[\w-]+|\b\w+:\/\/[^\s/:@"'<>]+:[^/\s"'<>]+@|(?:api[_-]?key|access[_-]?token|secret|password|private[_-]?key|auth[_-]?token|database[_-]?url)["']?\s*[:=]\s*["'\x60][^"'\x60\r\n]{4,}["'\x60]|\bBearer\s+[\w+./=-]{12,}/i;

export function safeSourceText(content: string) {
  return (
    !content.includes("\0") &&
    !/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/.test(content) &&
    !secrets.test(content)
  );
}

const excluded =
  /(^|\/)(?:\.env[^/]*|\.(?:git(?:hub|config|-credentials)?|npmrc|yarnrc[^/]*|netrc|ssh|aws|config|docker|gnupg|pypirc|vercel|next|cache|turbo|pnpmfile\.cjs)|node_modules|[^/]*\.(?:pem|key|pfx|p12|jks|kdbx|sqlite3?|db|der|crt)|id_(?:rsa|ed25519)|(?:secrets?|credentials|service[-_]?account|firebase-adminsdk)[^/]*\.(?:json|ya?ml|toml|txt))(?:$|\/)/i;
const binary =
  /\.(?:jpe?g|png|gif|webp|ico|avif|woff2?|ttf|otf|eot|mp[34]|webm|pdf|wasm|webmanifest\.bin|bunlockb|lockb)$/i;
const privateCode =
  /(^|\/)(?:api|tests?|__tests__|scripts?|server|auth|db|private|admin|drizzle|migrations?|billing|dashboard|internal)(?:[./_-]|$)/i;
export type SourceTree = {
  paths: string[];
  files: Map<string, string>;
  excluded: number;
};
const tooLarge = () => new WorkspaceError(409, "GITHUB_TOO_LARGE");
const unsafe = () => new WorkspaceError(409, "GITHUB_UNSAFE");

export async function extractRepository(
  archive: Uint8Array,
  directory: string | null,
): Promise<SourceTree> {
  if (archive.byteLength > archiveLimit) throw tooLarge();
  if (
    directory !== null &&
    (!(await lstat(directory)).isDirectory() ||
      (await readdir(directory)).length)
  )
    throw unsafe();
  try {
    return await unpack(archive, directory);
  } catch (error) {
    if (error instanceof WorkspaceError) throw error;
    throw unsafe();
  }
}

async function unpack(
  archive: Uint8Array,
  directory: string | null,
): Promise<SourceTree> {
  const files = new Map<string, string>();
  const paths = new Set<string>();
  let ignored = 0,
    total = 0,
    retained = 0,
    entries = 0;
  let root: string | undefined;
  const stream = new Response(Buffer.from(archive))
    .body!.pipeThrough(createGzipDecoder())
    .pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          total += chunk.byteLength;
          if (total > 512 * 1024 * 1024) throw tooLarge();
          controller.enqueue(chunk);
        },
      }),
    )
    .pipeThrough(createTarDecoder({ strict: true }));
  for await (const { header, body } of stream) {
    if (++entries > 50000 || header.size > 32 * 1024 * 1024) throw tooLarge();
    const { type, name } = header;
    const entry = type === "directory" ? name.replace(/\/$/, "") : name;
    const [prefix, ...parts] = entry.split("/");
    root ??= prefix;
    if (
      !prefix ||
      prefix !== root ||
      prefix === "." ||
      prefix === ".." ||
      (!parts.length && type !== "directory") ||
      parts.some(
        (p) => !p || p === "." || p === ".." || Buffer.byteLength(p) > 255,
      ) ||
      Buffer.byteLength(name) > 1024 ||
      /[\\\p{Cc}]/u.test(name) ||
      (type !== "file" && type !== "directory")
    )
      throw unsafe();
    if (type === "directory") {
      await body.pipeTo(new WritableStream());
      continue;
    }
    const path = parts.join("/");
    if (excluded.test(path)) {
      ignored++;
      await body.pipeTo(new WritableStream());
      continue;
    }
    if (paths.has(path)) throw unsafe();
    const data = Buffer.from(await new Response(body).arrayBuffer());
    const asset = binary.test(path);
    if (!asset || !data.includes(0)) {
      const text = data.toString("utf8");
      if (!safeSourceText(text)) throw unsafe();
      if (
        !asset &&
        !privateCode.test(path) &&
        data.length <= 1024 * 1024 &&
        !/(?:^|\/)(?:package-lock.json|yarn.lock|pnpm-lock.yaml|bun.lock)$/.test(
          path,
        )
      ) {
        retained += data.length;
        if (retained > 32 * 1024 * 1024) throw tooLarge();
        files.set(path, text);
      }
    }
    if (directory !== null) {
      const target = join(directory, path);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      await writeFile(target, data, {
        flag: "wx",
        mode: header.mode && header.mode & 0o111 ? 0o700 : 0o600,
      });
    }
    paths.add(path);
  }
  if (!paths.size) throw unsafe();
  return { paths: [...paths], files, excluded: ignored };
}
