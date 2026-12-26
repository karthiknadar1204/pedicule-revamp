import { expect, test } from "bun:test";
import { designContext } from "../src/native/design";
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
    ["app/routes/(site).news._index.tsx", "/news"],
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

test("live titles disambiguate unconventional collection field names without trusting stale slugs", () => {
  const items = collection.map(({ slug, title, body }) => ({
    permalink: slug,
    labelForIndex: title,
    body,
  }));
  const pages = collection.map(({ slug, title }) => ({
    url: "https://publication.example/blog/" + slug + "/",
    title: title + " | Field notes",
    h1: null,
  }));
  const inspectCollection = () =>
    analyzeImplementation({
      root: "",
      paths: ["stories.ts"],
      files: new Map([
        ["stories.ts", "export const stories=" + JSON.stringify(items)],
      ]),
      routes: posts,
      pages,
    });
  expect(inspectCollection().articles.store).toMatchObject({
    titleKey: "labelForIndex",
    slugKey: "permalink",
    format: "code",
    matched: 3,
  });
  items[0]!.labelForIndex = "Replaced article";
  expect(inspectCollection().articles.kind).toBe("uncertain");
  const files = Object.fromEntries(
    collection.map((post, i) => [
      "data/" + post.slug + ".json",
      JSON.stringify(collection[(i + 1) % collection.length]),
    ]),
  );
  expect(inspect(files, posts, "").articles.kind).toBe("uncertain");
});

test("native suggestions exclude occupied routes, wildcard roots, headers and existing collections", () => {
  const base = {
    "app/page.tsx": "<main/>",
    "vercel.json": JSON.stringify({
      headers: [{ source: "/articles/:path*", headers: [] }],
      rewrites: [
        {
          source: "/blog/:path*",
          destination: "https://publisher.example/:path*",
        },
      ],
    }),
  };
  expect(inspect(base, [], "")).toMatchObject({
    suggestedRoute: "/articles",
    forwarded: ["/blog"],
  });
  expect(
    inspect(
      { ...base, "app/(public)/articles/[...path]/page.tsx": "<main/>" },
      [],
      "",
    ).suggestedRoute,
  ).toBe("/guides");
  expect(
    inspect(
      { ...base, "src/routes/_layout/articles_.$slug.tsx": "<main/>" },
      ["/guides"],
      "",
    ).suggestedRoute,
  ).toBeNull();
  expect(
    inspect({ ...base, "app/[[...slug]]/page.tsx": "<main/>" }, [], "")
      .suggestedRoute,
  ).toBeNull();
  expect(
    inspect({ "app/page.tsx": "", "guides/test.mdx": story("Test") }, [], "")
      .suggestedRoute,
  ).toBeNull();
  for (const path of [
    "src/pages/Login.tsx",
    "src/pages/demo.test.tsx",
    "public/googleff12a.html",
  ])
    expect(fileRoute(path)).toBeNull();
});

test("public page imports select shared nested components without including unrelated features or dynamic links", () => {
  const report = inspect(
    {
      "src/app/page.tsx":
        'import { Banner } from "@/components/banner"; export const metadata = {}; <a href="/docs?ref=hero">Start</a>',
      "src/components/banner/index.tsx": 'import { Mark } from "../mark";',
      "src/components/mark.tsx": 'import { Banner } from "./banner"; <img/>',
      "src/components/other.tsx": "const metadata = readImage()",
      "src/jobs.ts": "const metadata = readImage()",
      "src/use.ts":
        '<a href="/billing">Pay</a><a href={`/result/${id}`}>View</a>',
    },
    [],
    "",
  );
  expect(report.components).toEqual([
    "src/components/banner/index.tsx",
    "src/components/mark.tsx",
  ]);
  expect(report.metadata).toEqual(["src/app/page.tsx"]);
  expect(report.internalLinks).toEqual(["/docs"]);
});

test("site design receives only public examples and keeps shared styles and unrelated routes read-only", () => {
  const data = {
    "apps/web/app/page.tsx": "<main>Home</main>",
    "apps/web/app/layout.tsx": 'import { Footer } from "@product/theme";',
    "apps/web/app/articles/page.tsx": "<main>Articles</main>",
    "apps/web/app/(app)/create/page.tsx": "Personal workspace",
    "apps/web/app/api/page.tsx": "Internal",
    "apps/web/app/internal/page.tsx": "Internal",
    "apps/web/app/unlisted/page.tsx": "Sensitive draft",
    "apps/web/app/terms/page.tsx": "Terms",
    "apps/web/components/marketing-footer.tsx": "<footer>Links</footer>",
    "apps/web/components/marketing-header.tsx":
      "const u = process.env.SERVICE_URL",
    "packages/theme/package.json": '{"name":"@product/theme"}',
    "packages/theme/theme.css": ":root {--brand: purple;}",
    "packages/theme/components/footer.tsx": "<footer>Shared</footer>",
    "apps/other/app/page.tsx": "A different product",
  };
  const native = inspect(data, ["/", "/articles", "/terms"], "apps/web");
  const result = designContext(native, "/articles", {
    files: new Map(Object.entries(data)),
    paths: Object.keys(data),
    excluded: 0,
  });
  expect(result.selected.get("apps/web/app/page.tsx")).toContain("Home");
  expect(result.selected.has("packages/theme/theme.css")).toBe(true);
  expect(result.selected.has("packages/theme/components/footer.tsx")).toBe(
    true,
  );
  expect(result.editable.has("packages/theme/components/footer.tsx")).toBe(
    false,
  );
  expect(result.editable.has("apps/web/app/terms/page.tsx")).toBe(false);
  expect(result.editable.has("apps/web/app/articles/page.tsx")).toBe(true);
  expect([...result.selected.values()].join(" ")).not.toMatch(
    /personal workspace|internal|sensitive draft|process\.env|different product/i,
  );
});
