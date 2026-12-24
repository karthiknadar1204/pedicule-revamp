import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { packTar, unpackTar } from "modern-tar";
import { analyzeRepository, type ConnectedRepository } from "@repo/contracts";
import { transferServer } from "../src/publication/agent37";
import { sandbox, sandboxProvider } from "../src/publication/sandbox";
import { buildArchive } from "../src/publication/sandbox-archive";

async function archive(files: Record<string, string | Uint8Array>) {
  const tar = await packTar(
    Object.entries(files).map(([path, body]) => ({
      header: { name: "studio-123/" + path, size: Buffer.byteLength(body) },
      body,
    })),
  );
  return Bun.gzipSync(Buffer.from(tar));
}

test("VM archive retains binary assets and excludes private files", async () => {
  const image = randomBytes(1024 * 1024 + 42);
  const source = "export default 42\n".repeat(10000);
  const result = await buildArchive(
    await archive({
      "public/banner.webp": image,
      ".env": "PRIVATE",
      "ui/.env.production": "PRIVATE",
      "ui/.npmrc": "PRIVATE",
      ".git/config": "PRIVATE",
      "keys/device.pem": "PRIVATE",
      "src/page.ts": source,
    }),
  );
  const files = await unpackTar(Bun.gunzipSync(result));
  expect(files.map(({ header }) => header.name)).toEqual([
    "studio-123/public/banner.webp",
    "studio-123/src/page.ts",
  ]);
  expect(Buffer.from(files[0]!.data!).equals(image)).toBe(true);
  expect(Buffer.from(files[1]!.data!).toString()).toBe(source);
});

test("VM archive rejects committed secrets and unsafe paths before provisioning", async () => {
  await expect(
    buildArchive(
      await archive({ "src/main.ts": 'const password = "do-not-upload"' }),
    ),
  ).rejects.toMatchObject({ code: "GITHUB_UNSAFE" });
  await expect(
    buildArchive(await archive({ "../bad.txt": "invalid" })),
  ).rejects.toMatchObject({ code: "GITHUB_UNSAFE" });
});

test("local Docker builds and previews a patched site in isolation and removes it", async () => {
  expect(sandboxProvider()).toBe("docker");
  const pkg = { name: "studio", version: "1.0.0" };
  const files = {
    "package.json": JSON.stringify({
      ...pkg,
      private: true,
      scripts: { build: "node build.cjs", start: "node server.cjs" },
    }),
    "package-lock.json": JSON.stringify({
      ...pkg,
      lockfileVersion: 3,
      requires: true,
      packages: { "": pkg },
    }),
    ".env.local": "SECRET=private",
    "ui/.env.production": "SECRET=private",
    ".npmrc": "secret=private",
    "input.txt": "Before",
    "build.cjs": `
      const fs = require("node:fs");
      if (process.getuid() !== 1000 || process.env.AGENT37_API_KEY || process.env.OPENAI_API_KEY) throw Error();
      if (!process.env.DATABASE_URL.includes("@db:5432/postgres")) throw Error();
      if ([".env.local","ui/.env.production",".npmrc","/var/run/docker.sock"].some(path=>fs.existsSync(path))) throw Error();
      fs.copyFileSync("input.txt","output.txt");
    `,
    "server.cjs": `
      const body = require("node:fs").readFileSync("output.txt");
      require("node:http").createServer((req,res)=>res.end(req.url==="/blob"?Buffer.alloc(600000,3):body)).listen(Number(process.env.PORT),"127.0.0.1");
    `,
  };
  const repo: ConnectedRepository = {
    report: analyzeRepository({
      paths: Object.keys(files),
      files,
      hostname: "studio.example",
      brand: "Studio",
      homepage: null,
      protectedBranch: false,
      truncated: false,
      deploymentUrls: ["https://studio.vercel.app"],
    }),
    sha: "a".repeat(40),
    branch: "main",
    installationId: 1,
    repositoryId: 12,
    fullName: "owner/studio",
  };
  const box = await sandbox(repo, await archive(files), randomUUID());
  try {
    await box.build({ "input.txt": "After" });
    expect((await box.read("/")).body.toString()).toBe("After");
    expect((await box.read("/blob")).body.equals(Buffer.alloc(600000, 3))).toBe(
      true,
    );
    await expect(box.read("//example.org")).rejects.toMatchObject({
      code: "INVALID_PATH",
    });
    await expect(box.compile({ "../escape": "fail" })).rejects.toMatchObject({
      code: "BUILD_FAILED",
    });
  } finally {
    await box.cleanup();
  }
  await expect(box.read("/")).rejects.toMatchObject({ code: "BUILD_FAILED" });
}, 180000);

test("transfer container requires the per-attempt ticket for large binary files", async () => {
  const docker = (...args: string[]) =>
    execFileSync("docker", args, { timeout: 30000, encoding: "utf8" }).trim();
  const ticket = randomUUID();
  const container = docker(
    "run",
    "--rm",
    "-d",
    "--user=1000:1000",
    "--read-only",
    "--tmpfs",
    "/transfer:uid=1000,gid=1000,size=4m",
    "-p",
    "127.0.0.1::8374",
    "-e",
    "PORT=8374",
    "-e",
    "TICKET=" + ticket,
    "node:24-bookworm-slim",
    "node",
    "-e",
    transferServer,
  );
  try {
    const origin = "http://" + docker("port", container, "8374");
    const url = origin + "/" + randomUUID();
    const headers = { "X-Transfer": ticket };
    const body = randomBytes(1024 * 1024 + 9);
    for (let i = 0; i < 50; i++) {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(1000),
      }).catch(() => null);
      if (response) break;
      await Bun.sleep(100);
    }
    expect((await fetch(url, { method: "PUT", body })).status).toBe(403);
    expect((await fetch(url, { method: "PUT", headers, body })).status).toBe(
      201,
    );
    expect((await fetch(url)).status).toBe(403);
    expect((await fetch(origin + "/invalid", { headers })).status).toBe(403);
    const downloaded = await fetch(url, { headers });
    expect(Buffer.from(await downloaded.arrayBuffer()).equals(body)).toBe(true);
  } finally {
    docker("rm", "-f", container);
  }
}, 60000);
