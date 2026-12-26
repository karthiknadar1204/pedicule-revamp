import { expect, test } from "bun:test";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { packTar, type TarEntry } from "modern-tar";
import {
  archiveBytes,
  downloadLocation,
  extractRepository,
} from "../src/repository-archive";
import { tree } from "../src/sandbox/prepare";

const unsafe = { status: 409, code: "GITHUB_UNSAFE" };
const tooLarge = { status: 409, code: "GITHUB_TOO_LARGE" };
const root = "publisher-journal-623e14a";
const text = "<main>Journal</main>";
const page = file(root + "/src/page.tsx", text);

function file(name: string, body: string | Buffer): TarEntry {
  return { header: { name, size: Buffer.byteLength(body) }, body };
}
function directory(name: string): TarEntry {
  return { header: { name, size: 0, type: "directory" } };
}
async function archive(entries: TarEntry[]) {
  return gzipSync(await packTar(entries), { level: 1 });
}

test("the signed codeload redirect stays on the selected GitHub repository and commit", () => {
  const sha = "623e14a" + "0".repeat(33);
  const repo = "publisher/journal";
  const source =
    "https://codeload.github.com/" + repo + "/legacy.tar.gz/" + sha;
  for (const url of [
    source + "?token=temporary",
    source.replace("legacy.", ""),
  ]) {
    expect(downloadLocation(url, repo, sha).href).toBe(url);
  }
  for (const url of [
    null,
    source + "#fragment",
    source.replace("https:", "http:"),
    source.replace("codeload", "user@codeload"),
    source.replace("github.com", "github.com.example"),
    source.replace(sha, "main"),
    source.replace(repo, "publisher/other"),
  ]) {
    expect(() => downloadLocation(url, repo, sha)).toThrow("GITHUB_UNSAFE");
  }
});

test("a GitHub archive yields public analysis text and a separate build tree free of private configuration", async () => {
  const output = await mkdtemp(join(tmpdir(), "journal-source-"));
  const launcher = file(root + "/scripts/serve.sh", "#!/bin/sh\nexit 0");
  launcher.header.mode = 0o755;
  const longPath = "content/" + "article/".repeat(32) + "name.md";
  const blocked = [
    ".env.local",
    "nested/.env.production",
    ".github/workflows/deploy.yml",
    ".git/config",
    ".git-credentials",
    ".ssh/config",
    ".aws/credentials",
    ".npmrc",
    "config/service-account.json",
    "secrets.yml",
    "private-key.pem",
    "site.sqlite",
    "node_modules/library/index.js",
    ".next/cache/file",
  ];
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]);
  const bytes = await archive([
    directory(root + "/"),
    directory(root + "/src/"),
    page,
    launcher,
    file(root + "/" + longPath, "# First entry"),
    file(root + "/public/logo.png", png),
    file(root + "/app/api/posts/route.ts", "export const posts=[];"),
    file(root + "/package-lock.json", "{}"),
    file(root + "/content/large.txt", "a".repeat(1024 * 1024 + 1)),
    ...blocked.map((path) => file(root + "/" + path, 'password="excluded"')),
  ]);
  try {
    const data = await archiveBytes(new Response(bytes));
    const result = await extractRepository(data, null);
    expect(result.excluded).toBe(blocked.length);
    expect([...result.files]).toEqual([
      ["src/page.tsx", text],
      [longPath, "# First entry"],
    ]);
    expect(result.paths).toEqual([
      "src/page.tsx",
      "scripts/serve.sh",
      longPath,
      "public/logo.png",
      "app/api/posts/route.ts",
      "package-lock.json",
      "content/large.txt",
    ]);
    expect(await extractRepository(data, output)).toEqual(result);
    const files = await tree(output);
    expect([...files.keys()].sort()).toEqual([...result.paths].sort());
    expect(files.get("public/logo.png")).toEqual(png);
    expect(await readFile(join(output, longPath), "utf8")).toBe(
      "# First entry",
    );
    expect((await stat(join(output, "src/page.tsx"))).mode & 0o777).toBe(0o600);
    expect((await stat(join(output, "scripts/serve.sh"))).mode & 0o777).toBe(
      0o700,
    );
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});

test("inconsistent archive roots, traversal, duplicates, links and special entries are rejected", async () => {
  const rejected: TarEntry[] = [
    page,
    directory(root + "/../escape/"),
    directory("unexpected/"),
    ...[
      "index.html",
      "other/index.html",
      "/index.html",
      root + "/a/../../index.html",
      root + "/./index.html",
      root + "//index.html",
      root + "/a\\index.html",
      root + "/a\u0085b",
      root + "/" + "x".repeat(256),
      root + "/" + "long/".repeat(220) + "a",
    ].map((path) => file(path, "entry")),
    ...(["symlink", "link", "fifo", "character-device"] as const).map(
      (type) => ({
        header: { type, name: root + "/target", size: 0, linkname: "../../" },
      }),
    ),
  ];
  for (const entry of rejected) {
    await expect(
      extractRepository(await archive([page, entry]), null),
    ).rejects.toMatchObject(unsafe);
  }
});

test("pre-existing links cannot redirect writes outside the extraction folder", async () => {
  const parent = await mkdtemp(join(tmpdir(), "journal-links-"));
  const source = join(parent, "source");
  const outside = join(parent, "outside");
  const bytes = await archive([page]);
  try {
    await mkdir(source);
    await mkdir(outside);
    await symlink(outside, join(source, "src"));
    await symlink(outside, join(parent, "linked"));
    for (const folder of [source, join(parent, "linked")]) {
      await expect(extractRepository(bytes, folder)).rejects.toMatchObject(
        unsafe,
      );
    }
    expect(await readdir(outside)).toEqual([]);
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

test("credentials block extraction even when the file is omitted from analysis", async () => {
  for (const path of [
    "src/config.ts",
    "server/credentials.ts",
    "package-lock.json",
    "public/asset.png",
  ]) {
    await expect(
      extractRepository(
        await archive([
          file(root + "/" + path, 'const apiKey="sensitive-value"'),
        ]),
        null,
      ),
    ).rejects.toMatchObject(unsafe);
  }
});

test("empty, unreadable and truncated archives produce workspace errors", async () => {
  await expect(
    archiveBytes(new Response(null, { status: 404 })),
  ).rejects.toMatchObject({ code: "GITHUB_UNAVAILABLE" });
  await expect(archiveBytes(new Response("not gzip"))).rejects.toMatchObject(
    unsafe,
  );
  const tar = await packTar([page]);
  for (const bytes of [
    await archive([]),
    await archive([file(root + "/.env", "ignored")]),
    gzipSync(tar.subarray(0, 514)),
    Buffer.from("broken"),
  ]) {
    await expect(extractRepository(bytes, null)).rejects.toMatchObject(unsafe);
  }
});

test("oversized archive responses and individual tar files are rejected", async () => {
  const response = new Response("ignored", {
    headers: { "content-length": String(96 * 1024 * 1024 + 1) },
  });
  await expect(archiveBytes(response)).rejects.toMatchObject(tooLarge);
  const chunk = new Uint8Array(1024 * 1024);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < 97; i++) controller.enqueue(chunk);
      controller.close();
    },
  });
  await expect(archiveBytes(new Response(body))).rejects.toMatchObject(
    tooLarge,
  );
  const bytes = await archive([
    file(root + "/public/media.mp4", Buffer.alloc(32 * 1024 * 1024 + 1)),
  ]);
  await expect(extractRepository(bytes, null)).rejects.toMatchObject(tooLarge);
});
