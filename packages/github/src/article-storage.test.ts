import { expect, test } from "bun:test";
import { analyzeRepository } from "@repo/contracts";
import { articleFiles, discoverStore, livePosts } from "./article-storage";

const stories = Array.from({ length: 4 }, (_, i) => ({
  pathKey: "city-" + i,
  headingText: "Cycling in city " + i,
  markdown:
    "Rainy conditions call for more space between riders and a longer braking distance on roads near the river.",
}));
const pages = stories.map((story) => ({
  url: "https://cyclist.example/learning/weekly/" + story.pathKey + "/",
  title: story.headingText + " | Cyclist",
  headings: [story.headingText],
  purpose: "article",
}));
const posts = livePosts("cyclist.example", pages);
const path = "apps/site/resources/editorial/library.ts";
const content =
  "export const stories: ReadonlyArray<Story>=" +
  JSON.stringify(stories) +
  " as const;";

test("custom TypeScript collections match public slugs, titles, content and route patterns", () => {
  const files = {
    "apps/site/app/layout.tsx":
      'export const metadata={metadataBase:new URL("https://cyclist.example/")}',
    "apps/site/app/(public)/blog/page.tsx":
      "export default function Guides(){}",
    [path]: content,
  };
  const paths = Object.keys(files);
  const store = discoverStore(posts, files);
  expect(store).toEqual({
    path,
    pattern: "/learning/weekly/{slug}/",
    titleKey: "headingText",
    bodyKey: "markdown",
    slugKey: "pathKey",
    verifiedSlugs: 4,
  });
  const report = analyzeRepository({
    hostname: "cyclist.example",
    brand: "Cyclist",
    homepage: null,
    protectedBranch: false,
    truncated: false,
    deploymentUrls: ["https://cyclist.vercel.app"],
    sitePages: pages,
    files,
    paths,
    store: store!,
  });
  expect(report.status).toBe("ready");
  expect(report.format).toBe("Code collection");
  expect(report.confirmedHeadings).toHaveLength(4);
  expect(JSON.stringify(report)).not.toContain(stories[0]!.markdown);
});

test("untrusted or ambiguous repositories never provide a publishing recipe", () => {
  const invalid = [
    path.replace("resources", "secrets"),
    ".env",
    path.replace("site", "another"),
    "apps/site/private/library.ts",
    "apps/site/api/handler.ts",
    "apps/site/../library.ts",
  ];
  expect(articleFiles([path, ...invalid], "apps/site", posts)).toEqual([path]);
  expect(
    discoverStore(posts, { [path]: content, [path + "x"]: content }),
  ).toBeNull();
  expect(
    discoverStore(posts, {
      [path]: "export const stories=" + JSON.stringify(stories.slice(0, 2)),
    }),
  ).toBeNull();
  expect(
    discoverStore(posts, { [path]: content.replaceAll("Cycling", "Walking") }),
  ).toBeNull();
  expect(
    discoverStore(posts, {
      [path]: content.replace(/"Rainy.*?"/g, "someCode()"),
    }),
  ).toBeNull();
  expect(livePosts("different.example", pages)).toEqual([]);
});

test("nested JSON and one file per live article preserve the verified URL pattern", () => {
  expect(
    discoverStore(posts, {
      "site/archive.json": JSON.stringify({ records: { published: stories } }),
    })?.path,
  ).toBe("site/archive.json");
  const files = Object.fromEntries(
    stories.map((story) => [
      "lib/" + story.pathKey + ".json",
      JSON.stringify(story),
    ]),
  );
  expect(discoverStore(posts, files)?.path).toBe("lib/{slug}.json");
});

test("a nonstandard file directory is linked to its live path through matching slugs and public titles", () => {
  const files = Object.fromEntries(
    stories.map((row) => [
      "src/archive/local/" + row.pathKey + ".mdx",
      '---\ntitle: "' + row.headingText + '"\n---\n' + row.markdown,
    ]),
  );
  expect(discoverStore(posts, files)).toMatchObject({
    path: "src/archive/local/{slug}.mdx",
    pattern: "/learning/weekly/{slug}/",
    verifiedSlugs: 4,
  });
});
