import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  cleanupSandbox,
  forwardedUrls,
  previewSite,
  type PreviewInput,
} from "../src/sandbox";
import { image, localDocker, names, restrictions } from "../src/sandbox/docker";
import { buildPreview, discardPreview } from "../src/sandbox/provider";
import { transferServer } from "../src/sandbox/agent37";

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
if(process.env.AGENT37_API_KEY||process.env.OPENAI_API_KEY||process.env.GITHUB_TOKEN||process.env.NEXT_PUBLIC_TITLE!=="Journal")throw Error("unexpected environment");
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
      const pages = await buildPreview(
        {
          ...input,
          root: "apps/web",
          publicConfig: { NEXT_PUBLIC_TITLE: "Journal" },
        },
        {
          NODE_ENV: "production",
          PUBLICATION_SANDBOX: "docker",
          AGENT37_API_KEY: randomUUID(),
        },
      );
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
          const shots = await buildPreview(
            { ...input, routes: ["/"] },
            { NODE_ENV: "development" },
          );
          expect(shots[0]?.heading).toBe("First article");
        },
      );
    },
    120000,
  );

test("production without a provider, unknown providers and unconfigured remote builds fail closed", async () => {
  await fixture({ "index.html": html }, async (input) => {
    for (const env of [
      { NODE_ENV: "production" },
      { PUBLICATION_SANDBOX: "unknown" },
      { PUBLICATION_SANDBOX: "agent37" },
      { PUBLICATION_SANDBOX: "agent37", AGENT37_API_KEY: " " },
    ]) {
      await expect(buildPreview(input, env)).rejects.toMatchObject({
        code: "SANDBOX_UNAVAILABLE",
      });
      await expect(discardPreview(input.id, env)).rejects.toMatchObject({
        code: "SANDBOX_UNAVAILABLE",
      });
    }
  });
}, 30000);

test("the private VM relay transfers binary captures once and refuses invalid tickets inside a local container", async () => {
  const id = randomUUID();
  const { name, label } = names(id);
  try {
    await localDocker(
      [
        "run",
        "--rm",
        "-d",
        "--name",
        name,
        "--label",
        label,
        ...restrictions,
        "--user=1000:1000",
        "--network=none",
        "--memory=160m",
        "--tmpfs=/transfer:uid=1000,gid=1000,size=12m",
        "-e",
        "TICKET=" + randomUUID(),
        "-e",
        "PORT=8374",
        image,
        "node",
        "-e",
        transferServer,
      ],
      undefined,
      120000,
    );
    const result = await localDocker([
      "exec",
      name,
      "node",
      "-e",
      String.raw`
const {randomBytes,randomUUID}=require("node:crypto");
const url="http://127.0.0.1:"+process.env.PORT+"/"+randomUUID();
const headers={"X-Transfer":process.env.TICKET};
(async()=>{
 const body=randomBytes(1024*1024);
 const blocked=await fetch(url,{method:"PUT",body,headers:{"X-Transfer":randomUUID()}});
 const upload=await fetch(url,{method:"PUT",body,headers});
 const denied=await fetch(url);
 const download=await fetch(url,{headers});
 const identical=Buffer.from(await download.arrayBuffer()).equals(body);
 const consumed=await fetch(url,{headers});
 console.log(JSON.stringify([blocked.status,upload.status,denied.status,download.status,identical,consumed.status]));
})();
`,
    ]);
    expect(JSON.parse(result.toString())).toEqual([
      403,
      201,
      403,
      200,
      true,
      404,
    ]);
    await discardPreview(id, { PUBLICATION_SANDBOX: "docker" });
    const remains = await localDocker([
      "container",
      "ls",
      "-aq",
      "--filter",
      "label=" + label,
    ]);
    expect(remains.length).toBe(0);
  } finally {
    await cleanupSandbox(id);
  }
}, 180000);

test("native article verification follows real links, expands answers and rejects broken rendering on both screen sizes", async () => {
  const article = {
    route: "/posts/first",
    listing: "/posts",
    home: "/",
    url: "https://example.org/posts/first",
    title: "First article",
    description: "How to choose a class.",
    markdown:
      "# First article\n\nChoose a [class](/classes) with a 12.50% deposit.\n\n## Questions\n\n### Where?\n\nAttend online.\n\n[Read on](/journal/exams#dates)",
    faq: [{ question: "Where?", answer: "Attend online." }],
    images: 1,
    forwarded: ["/journal"],
    author: { name: "Ava" },
  };
  const schema = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BlogPosting",
        headline: article.title,
        description: article.description,
        author: { "@type": "Person", name: "Ava" },
        publisher: { "@type": "Organization", name: "College" },
        mainEntityOfPage: { "@id": article.url },
        datePublished: "2026-12-01",
        dateModified: "2026-12-02",
      },
      {
        "@type": "FAQPage",
        mainEntity: [
          {
            "@type": "Question",
            name: "Where?",
            acceptedAnswer: { "@type": "Answer", text: "Attend online." },
          },
        ],
      },
    ],
  };
  const page =
    '<title>First article | School</title><meta name=description content="How to choose a class."><link rel=canonical href="' +
    article.url +
    '"><script type="application/ld+json">' +
    JSON.stringify(schema) +
    '</script><main><h1>First article</h1><img src="/class.svg" alt="Class timetable"><p>Choose a <a href="/classes">class</a> with a 12.50% deposit.</p><details><summary>Sections</summary><a href="#questions">Questions</a></details><h2 id="questions">Questions</h2><details><summary>Where?</summary>Attend online.</details><a href="/journal/exams#dates">Read on</a><a href="/posts">All articles</a></main>';
  const listing =
    '<main><h1>Articles</h1><a href="' +
    article.url +
    '">First article</a></main>';
  await fixture(
    {
      "index.html":
        '<main><h1>School</h1><a href="/posts">Read the journal</a></main>',
      "posts/index.html": listing
        .replace("<a", '<a onclick="return false"')
        .replace("First article", "Generic link"),
      "posts/first/index.html": page
        .replace("12.50%", "1250")
        .replace('href="#questions"', 'href="#unavailable"')
        .replace("class.svg", "missing.svg")
        .replace('"/classes"', '"/error"')
        .replace("rel=canonical", "rel=alternate")
        .replace("BlogPosting", "WebPage")
        .replace(
          "<main>",
          '<main style="width:700px;font-family:monospace"><style>body{font-family:monospace}</style>',
        ),
      "classes/index.html": "<h1>Classes</h1>",
      "class.svg":
        '<svg width="100" height="60" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="30" r="10"/></svg>',
    },
    async (input) => {
      const request = {
        ...input,
        routes: [article.home, article.listing, article.route],
        article,
      };
      expect(
        forwardedUrls({
          ...article,
          markdown:
            article.markdown +
            "\n[Duplicate](https://example.org/journal/exams) [Other](https://external.example.org/journal/abc) `[Code](/journal/code)`",
        }),
      ).toEqual(["https://example.org/journal/exams"]);
      const running = previewSite(request);
      await expect(previewSite(request)).rejects.toMatchObject({
        code: "SANDBOX_BUSY",
      });
      const failed = await running;
      expect(failed[2]!.issues?.join(" ")).toContain("visible, working link");
      expect(failed[2]!.issues?.join(" ")).toContain("approved title");
      const issues = failed[5]!.issues?.join(" ");
      for (const phrase of [
        "overflow",
        "canonical",
        "JSON-LD",
        "images",
        "missing or changed",
        "internal page",
        "section link",
        "citations",
        "typefaces",
      ])
        expect(issues).toContain(phrase);
      expect(failed[4]!.issues?.join(" ")).not.toContain("overflow");
      await writeFile(join(input.directory, "posts/index.html"), listing);
      await writeFile(join(input.directory, "posts/first/index.html"), page);
      const repaired = await previewSite(request);
      expect(repaired).toHaveLength(6);
      for (const capture of repaired) {
        expect(capture.issues).toEqual([]);
        expect(capture.checks).toContain("Navigation");
        expect(capture).not.toHaveProperty("observation");
      }
      expect(repaired[5]!.checks).toContain("Structured data");
      expect(repaired[5]!.warnings?.join(" ")).toContain("Hosted links");
    },
  );
}, 120000);

test("a failed compile keeps actionable public file coordinates while excluding repository output and private data", async () => {
  await fixture(
    {
      "package.json": pkg({ build: "node compile.cjs" }),
      "package-lock.json": lock,
      "compile.cjs":
        'console.error("./app/news/[slug]/page.tsx:17:9\\nType error: Cannot find name secretValue.\\n./secret.ts:15:1\\nAPI_KEY=privateExample");process.exit(1)',
    },
    async (input) => {
      await expect(previewSite(input)).rejects.toMatchObject({
        code: "BUILD_FAILED",
        diagnostics: "app/news/[slug]/page.tsx:17:9\nUndefined identifier",
      });
    },
  );
}, 30000);
