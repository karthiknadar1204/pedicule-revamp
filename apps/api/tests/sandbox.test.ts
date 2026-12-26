import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { cleanupSandbox, previewSite, type PreviewInput } from "../src/sandbox";
import { localDocker, names } from "../src/sandbox/docker";

const html =
  '<title>Journal</title><link rel="canonical" href="https://example.org/posts/first"><h1>First article</h1><a href="/posts">Back</a>';
const pkg = (scripts: Record<string, string>) =>
  JSON.stringify({ name: "journal", version: "1.0.0", private: true, scripts });
const lock = JSON.stringify({
  name: "journal",
  version: "1.0.0",
  lockfileVersion: 3,
  packages: { "": { name: "journal", version: "1.0.0" } },
});

async function fixture(
  files: Record<string, string>,
  use: (input: PreviewInput) => Promise<void>,
) {
  const directory = await mkdtemp(join(tmpdir(), "inspection-"));
  const id = randomUUID();
  try {
    for (const [name, data] of Object.entries(files)) {
      const path = join(directory, name);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, data);
    }
    await use({
      id,
      directory,
      root: "",
      routes: ["/posts/first"],
      viewports: [
        { width: 1280, height: 800 },
        { width: 390, height: 844 },
      ],
      publicConfig: {},
    });
    for (const kind of ["container", "network"]) {
      const remaining = await localDocker([
        kind,
        "ls",
        "-q",
        "--filter",
        "label=" + names(id).label,
      ]);
      expect(remaining.length).toBe(0);
    }
  } finally {
    await cleanupSandbox(id);
    await rm(directory, { recursive: true, force: true });
  }
}

test("a locked nested npm app builds offline without install scripts, host credentials or secret files and previews static articles", async () => {
  const build = String.raw`
const fs=require("node:fs");
if(process.getuid()===0||Object.keys(require("node:os").networkInterfaces()).some(key=>key!=="lo"))throw Error("unexpected privilege");
if(process.env.OPENAI_API_KEY||process.env.GITHUB_TOKEN||process.env.NEXT_PUBLIC_TITLE!=="Journal")throw Error("unexpected environment");
if([".env.local","/site/.env","/site/.npmrc","private.pem","/var/run/docker.sock","/tmp/install"].some(name=>fs.existsSync(name)))throw Error("unexpected configuration");
fs.mkdirSync("dist/posts/first",{recursive:true});
fs.copyFileSync("article.html","dist/posts/first/index.html");
fs.writeFileSync("dist/index.html","Welcome");
`;
  await fixture(
    {
      "package-lock.json": lock,
      "package.json": pkg({ postinstall: "touch /tmp/install" }),
      ".env": "private",
      "apps/web/.env.local": "private",
      ".npmrc": "private",
      "apps/web/private.pem": "private",
      "apps/web/package.json": pkg({ build: "node build.cjs" }),
      "apps/web/build.cjs": build,
      "apps/web/article.html": html,
    },
    async (input) => {
      const pages = await previewSite({
        ...input,
        root: "apps/web",
        publicConfig: { NEXT_PUBLIC_TITLE: "Journal" },
      });
      expect(pages.length).toBe(2);
      for (const [index, shot] of pages.entries()) {
        expect(shot).toMatchObject({
          ...input.viewports[index],
          mode: "static",
          status: 200,
          path: "/posts/first",
          heading: "First article",
          title: "Journal",
          canonical: "https://example.org/posts/first",
          links: ["/posts"],
          overflow: 0,
        });
        expect(shot.image.subarray(1, 4).toString()).toBe("PNG");
        expect(shot.image.readUInt32BE(16)).toBe(shot.width);
        expect(shot.image.readUInt32BE(20)).toBe(shot.height);
      }
    },
  );
}, 240000);

test("a Bun lockfile runs a real server and preserves 404 results and mobile overflow", async () => {
  const server =
    'require("node:http").createServer((req,res)=>{res.writeHead(req.url==="/posts/first"?200:404,{"content-type":"text/html"});res.end(require("node:fs").readFileSync("page.html"))}).listen(Number(process.env.PORT),"127.0.0.1")';
  await fixture(
    {
      "package.json": JSON.stringify({
        name: "journal",
        version: "1.0.0",
        private: true,
        dependencies: { "is-number": "7.0.0" },
        scripts: {
          build:
            "node -e 'require(\"is-number\")' && cp article.html page.html",
          start: "node server.cjs",
        },
      }),
      "bun.lock": JSON.stringify({
        lockfileVersion: 1,
        configVersion: 1,
        workspaces: {
          "": { name: "journal", dependencies: { "is-number": "7.0.0" } },
        },
        packages: {
          "is-number": [
            "is-number@7.0.0",
            "",
            {},
            "sha512-41Cifkg6e8TylSpdtTpeLVMqvSBEVzTttHvERD741+pnZ8ANv0004MRL43QKPDlK9cGvNp6NZWZUBlbGXYxxng==",
          ],
        },
      }),
      "article.html":
        html + '<section style="width:550px">Wide content</section>',
      "server.cjs": server,
    },
    async (input) => {
      const pages = await previewSite({
        ...input,
        routes: ["/posts/first", "/missing"],
      });
      expect(pages.map((s) => s.status)).toEqual([200, 200, 404, 404]);
      expect(pages[0]).toMatchObject({ mode: "server", overflow: 0 });
      expect(pages[1]!.overflow).toBeGreaterThan(0);
    },
  );
}, 240000);

test("invalid paths, private settings, links and ambiguous toolchains cannot launch a preview", async () => {
  await fixture({ "index.html": html }, async (input) => {
    for (const value of [
      "https://example.org",
      "//host",
      "/../outside",
      "/x\\y",
      "/x?token=key",
    ]) {
      await expect(
        previewSite({ ...input, routes: [value] }),
      ).rejects.toMatchObject({ code: "INVALID_PATH" });
    }
    await expect(
      previewSite({ ...input, publicConfig: { SECRET: "value" } }),
    ).rejects.toMatchObject({ code: "INVALID_PUBLIC_CONFIGURATION" });
    await symlink("index.html", join(input.directory, "alias.html"));
    await expect(previewSite(input)).rejects.toMatchObject({
      code: "GITHUB_UNSAFE",
    });
  });
  await fixture(
    {
      "package.json": pkg({ build: "true" }),
      "package-lock.json": lock,
      "yarn.lock": "",
    },
    async (input) => {
      await expect(previewSite(input)).rejects.toMatchObject({
        code: "AMBIGUOUS_LOCKFILE",
      });
    },
  );
}, 30000);

test("a required install script cannot run and failure cleans up containers and networks", async () => {
  await fixture(
    {
      "package.json": pkg({
        build: "test -f /tmp/prepared",
        postinstall: "touch /tmp/prepared",
      }),
      "package-lock.json": lock,
    },
    async (input) => {
      await expect(previewSite(input)).rejects.toMatchObject({
        code: "BUILD_FAILED",
      });
    },
  );
}, 60000);

for (const phase of ["build", "render"])
  test(
    "a new worker cleans the correct orphaned " + phase + " before replay",
    async () => {
      const marker = 'require("node:fs").writeFileSync("/tmp/reached","yes");';
      const serve =
        'require("node:http").createServer(()=>{' +
        marker +
        '}).listen(Number(process.env.PORT),"127.0.0.1");';
      await fixture(
        {
          "package.json": pkg({
            build: "node build.cjs",
            start: "node server.cjs",
          }),
          "package-lock.json": lock,
          "build.cjs":
            phase === "build" ? marker + "setTimeout(()=>{},90000);" : "",
          "server.cjs": serve,
        },
        async (input) => {
          const entry = new URL("../src/sandbox/index.ts", import.meta.url)
            .pathname;
          const worker = Bun.spawn(
            [
              "bun",
              "--no-env-file",
              "-e",
              "import {previewSite} from " +
                JSON.stringify(entry) +
                ";await previewSite(JSON.parse(await Bun.stdin.text()))",
            ],
            { stdin: "pipe", stdout: "ignore", stderr: "pipe" },
          );
          worker.stdin.write(JSON.stringify(input));
          worker.stdin.end();
          const { name } = names(input.id);
          let reached = false;
          try {
            for (let i = 0; i < 120 && worker.exitCode === null; i++) {
              reached = await localDocker([
                "exec",
                name,
                "test",
                "-f",
                "/tmp/reached",
              ]).then(
                () => true,
                () => false,
              );
              if (reached) break;
              await Bun.sleep(250);
            }
            expect(reached).toBeTrue();
          } finally {
            if (worker.exitCode === null) worker.kill("SIGKILL");
            await worker.exited;
          }
          expect(
            (
              await localDocker([
                "inspect",
                "--format",
                "{{.State.Running}}",
                name,
              ])
            )
              .toString()
              .trim(),
          ).toBe("true");
          await cleanupSandbox(randomUUID());
          expect(
            (
              await localDocker([
                "inspect",
                "--format",
                "{{.State.Running}}",
                name,
              ])
            )
              .toString()
              .trim(),
          ).toBe("true");
          await writeFile(join(input.directory, "package.json"), pkg({}));
          await writeFile(join(input.directory, "index.html"), html);
          const shots = await previewSite({ ...input, routes: ["/"] });
          expect(shots[0]?.heading).toBe("First article");
        },
      );
    },
    120000,
  );
