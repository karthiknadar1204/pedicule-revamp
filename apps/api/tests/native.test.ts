import { expect, test } from "bun:test";
import { analyzeImplementation } from "../src/native";
import { fileRoute, publicPath } from "../src/native/routes";

function inspect(data: Record<string, string>, routes: string[], root: string) {
  return analyzeImplementation({
    root,
    paths: Object.keys(data),
    files: new Map(Object.entries(data)),
    routes,
  });
}
const issue = "2026-01-08";
const story = (title: string) =>
  "---\ntitle: " +
  title +
  "\npubDatetime: " +
  issue +
  "\ntags:\n  - one\n---\n# " +
  title;
const collection = [
  {
    slug: "rivers",
    title: "Protecting waterways",
    date: "2025-07-01",
    body: "Text that should stay private",
  },
  {
    slug: "hills",
    title: "Hill paths",
    date: "2025-06-01",
    body: "Hill walking tips",
  },
  {
    slug: "caves",
    title: "Walking in caves",
    date: "2025-05-01",
    body: "Caving resources",
  },
];
const posts = collection.map((post) => "/blog/" + post.slug + "/");

test("the deployed workspace uses its own build and shared public UI, preserving externally routed articles and specialist pages", () => {
  const result = inspect(
    {
      "package.json": '{"packageManager":"pnpm@10.0.0"}',
      "apps/docs/src/content/blog/post.mdx": story("Documentation"),
      "apps/site/package.json": JSON.stringify({
        dependencies: { next: "16", shadcn: "latest" },
        scripts: { build: "next build && echo sensitive" },
      }),
      "apps/site/app/layout.tsx":
        'import { Page } from "@team/layout"; import { Playfair_Display } from "next/font/google"; export const metadata={openGraph:{}}',
      "apps/site/app/(private)/layout.tsx":
        'import { Other } from "@team/hidden";',
      "apps/site/app/(site)/reports/page.tsx":
        '<a href="/reports/river">Yearly report</a>',
      "apps/site/app/(site)/reports/river/page.tsx":
        'const schema={"@type":"Dataset"}; <article>Rainfall</article>',
      "apps/site/app/(site)/reports/unlinked/page.tsx":
        "<article>Nonpublic</article>",
      "apps/site/app/sitemap.ts": "export default function sitemap(){}",
      "apps/site/app/opengraph-image.tsx": "new ImageResponse()",
      "apps/site/app/page.tsx":
        'import Image from "next/image"; <a href="/login">Log in</a>',
      "apps/site/vercel.json": JSON.stringify({
        rewrites: [
          { source: "/blog", destination: "https://external.example/hiddenID" },
          {
            source: "/blog/:path*",
            destination: "https://external.example/hiddenID/:path*",
          },
        ],
      }),
      "packages/layout/package.json": '{"name":"@team/layout"}',
      "packages/layout/src/components/banner.tsx": "<p>Banner</p>",
      "packages/layout/src/styles.css":
        '@import "tailwindcss"; :root {--primary: oklch(0.52 0.1 120); color:#abcdef}',
      "packages/hidden/package.json": '{"name":"@team/hidden"}',
      "packages/hidden/global.css": "body { color: #123123 }",
      "apps/site/components/secret-card.tsx":
        'import { Other } from "@team/hidden";',
    },
    posts,
    "apps/site",
  );
  expect(result).toMatchObject({
    root: "apps/site",
    framework: "Next.js",
    packageManager: "pnpm",
    buildCommand: "pnpm run build",
    routing: "App Router",
    articles: { kind: "forwarded", directory: null },
    articleRoutes: [],
    exampleRoutes: ["/reports/river"],
    forwarded: ["/blog"],
    fonts: ["Playfair Display"],
    layouts: ["apps/site/app/layout.tsx"],
    components: ["packages/layout/src/components/banner.tsx"],
    images: ["next/image"],
    metadata: ["apps/site/app/layout.tsx"],
    sitemaps: ["apps/site/app/sitemap.ts"],
    internalLinks: ["/reports/river"],
  });
  expect(result.openGraph).toContain("apps/site/app/opengraph-image.tsx");
  expect(result.occupied).toEqual(["/blog", "/reports"]);
  expect(result.styles).toContain("Tailwind CSS");
  expect(result.styles).toContain("shadcn");
  expect(result.colors).toEqual([
    "--primary: oklch(0.52 0.1 120)",
    "color: #abcdef",
  ]);
  expect(JSON.stringify(result)).not.toMatch(
    /sensitive|hiddenID|hidden|123123|secret|private|Nonpublic|docs/,
  );
});

test("Markdown ranking preserves editorial hierarchy, date prefixes and neighboring front matter without exposing prose", () => {
  const source: Record<string, string> = {
    "README.md": story("Start"),
    ".changeset/notes.md": story("Ignore"),
    "docs/blog/demo.md": story("Ignore"),
    ["src/content/guides/" + issue + "-winter.md"]: story("A winter walk"),
    ["src/content/guides/" + issue + "-spring.mdx"]: story("A spring walk"),
  };
  for (let i = 0; i < 12; i++)
    source["src/content/misc-" + i + ".md"] = story("Other");
  const result = inspect(source, ["/guides/winter", "/guides/spring"], "");
  expect(result.articles).toMatchObject({
    kind: "mdx",
    directory: "src/content/guides",
    pattern: "/guides/{slug}",
    dated: true,
    frontmatter: ["title", "pubDatetime", "tags"],
    bodyHeading: true,
  });
  expect(result.articleRoutes.sort()).toEqual([
    "/guides/spring",
    "/guides/winter",
  ]);
  expect(JSON.stringify(result)).not.toContain("spring walk");
});

test("unconventional folders require two verified front matter titles and ignore manuals and dot folders", () => {
  const one = {
    "manuals/one.md": story("One"),
    "manuals/two.md": "# Two",
    "docs/guide/post.md": story("Guide"),
    "README.md": story("Company"),
    ".changeset/blog/post.md": "---\ntitle: nope\n---",
  };
  expect(inspect(one, [], "").articles.kind).toBe("none");
  const two = { ...one, "manuals/two.md": story("Two") };
  expect(inspect(two, [], "").articles).toMatchObject({
    kind: "markdown",
    directory: "manuals",
    pattern: null,
  });
});

test("nested JSON and typed literal arrays retain field names and detect changes to real URL evidence", () => {
  const data = JSON.stringify({ data: { entries: collection } });
  const route = { "app/blog/[slug]/page.tsx": "<article />" };
  const json = inspect({ ...route, "content/library.json": data }, posts, "");
  expect(json.articles).toMatchObject({
    kind: "structured",
    template: "app/blog/[slug]/page.tsx",
    pattern: "/blog/{slug}/",
    store: {
      collection: ["data", "entries"],
      format: "json",
      matched: 3,
      slugKey: "slug",
      titleKey: "title",
      order: "start",
    },
  });
  expect(json.articleRoutes).toEqual(posts);
  const typed = {
    ...route,
    "src/weekly.ts":
      "export const archive: Library = " +
      data +
      " as const satisfies Library;",
  };
  const code = inspect(typed, posts, "");
  expect(code.articles.store).toMatchObject({
    collection: ["archive", "data", "entries"],
    format: "code",
    matched: 3,
  });
  expect(JSON.stringify(code)).not.toContain(collection[0]!.body);
  const changed = inspect(
    {
      ...typed,
      "src/weekly.ts": typed["src/weekly.ts"].replace("rivers", "forests"),
    },
    posts,
    "",
  );
  expect(changed.articles).toMatchObject({ kind: "uncertain", store: null });
});

test("individual article JSON files must correspond to published slugs", () => {
  const files = Object.fromEntries(
    collection.map((post) => [
      "data/" + post.slug + ".json",
      JSON.stringify(post),
    ]),
  );
  const result = inspect(files, posts, "");
  expect(result.articles.store).toMatchObject({
    format: "file",
    path: "data/{slug}.json",
    matched: 3,
  });
});

test("multiple stores, inconsistent URL suffixes, dynamic values and duplicate slugs require reinspection", () => {
  const data = JSON.stringify(collection);
  const first = { "data/posts.json": data };
  const stale = [...collection.slice(1), collection[2]!];
  const executable = {
    "blog/posts.ts":
      "export const items=" +
      data.replace('"Protecting waterways"', "readTitle()"),
  };
  for (const result of [
    inspect({ ...first, "more.json": data }, posts, ""),
    inspect(first, [...posts, "/blog/fourth"], ""),
    inspect(executable, posts, ""),
    inspect({ "data/posts.json": JSON.stringify(stale) }, posts, ""),
    inspect(
      { "data/posts.json": JSON.stringify(collection.slice(0, 2)) },
      posts,
      "",
    ),
  ]) {
    expect(result.articles).toMatchObject({ kind: "uncertain", store: null });
    expect(result.articleRoutes).toEqual([]);
  }
});

test("only linked, non-specialist article templates can define a native section", () => {
  const result = inspect(
    {
      "app/field-notes/page.tsx": '<a href="/field-notes/one">Read</a>',
      "app/field-notes/one/page.tsx": 'const graph={"@type":"Article"}',
      "app/field-notes/two/page.tsx": "<article/>",
      "app/admin/list/page.tsx": "<article/>",
    },
    [],
    "",
  );
  expect(result.articles).toMatchObject({
    kind: "pages",
    pattern: "/field-notes/{slug}",
    directory: "app/field-notes",
    template: "app/field-notes/one/page.tsx",
  });
  expect(result.articleRoutes).toEqual(["/field-notes/one"]);
});

test("Netlify, Next, and static host rules reserve occupied sections without retaining destinations", () => {
  const result = inspect(
    {
      "netlify.toml":
        '[[redirects]]\nfrom = "/blog/*"\nto = "https://elsewhere.example"',
      "next.config.ts":
        'export default {rewrites(){return [{source:"/guides/:path*",destination:"https://elsewhere.example/:path*"}]}}',
      "public/_redirects": "/articles/* https://elsewhere.example/:splat 200",
      "app/research/page.tsx": "",
    },
    [],
    "",
  );
  expect(result.occupied).toEqual([
    "/articles",
    "/blog",
    "/guides",
    "/research",
  ]);
  expect(result.forwarded).toEqual(["/articles", "/blog", "/guides"]);
  expect(JSON.stringify(result)).not.toContain("elsewhere");
});

test("file routes omit API, internal and private destinations and preserve dynamic route bases", () => {
  for (const [file, base] of [
    ["src/app/(landing)/pricing/page.tsx", "/pricing"],
    ["src/routes/+page.svelte", "/"],
    ["app/routes/news._index.tsx", "/news"],
    ["src/pages/index.astro", "/"],
    ["index.html", "/"],
    ["pricing/index.html", "/pricing"],
  ] as const)
    expect(fileRoute(file)).toEqual({ base, dynamic: false });
  expect(fileRoute("pages/post/[slug].tsx")).toEqual({
    base: "/post",
    dynamic: true,
  });
  for (const file of [
    "app/private/page.tsx",
    "pages/api/index.tsx",
    "app/@tools/page.tsx",
    "src/app/_components/page.tsx",
  ])
    expect(fileRoute(file)).toBeNull();
  for (const path of [
    "https://other.example",
    "/account",
    "/%2fsecret",
    "/..",
    "/b/%2e%2e",
    "//other.example",
  ])
    expect(publicPath(path)).toBeNull();
});

test("framework detection keeps unresolved builds explicit", () => {
  for (const [marker, framework] of [
    ["astro.config.mjs", "Astro"],
    ["nuxt.config.ts", "Nuxt"],
    ["src/routes/+page.svelte", "SvelteKit"],
    ["vite.config.ts", "Vite"],
    ["index.html", "Static HTML"],
  ] as const) {
    const result = inspect({ [marker]: "" }, [], "");
    expect(result.framework).toBe(framework);
    expect(result.buildCommand).toBeNull();
  }
  const pkg = '{"scripts":{"build":"vite build"}}';
  expect(
    inspect(
      { "package.json": pkg, "package-lock.json": "", "yarn.lock": "" },
      [],
      "",
    ).packageManager,
  ).toBeNull();
});
