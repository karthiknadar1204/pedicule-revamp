import { expect, test } from "bun:test";
import {
  publicSections,
  reservedSections,
  rewriteFiles,
} from "./rewrite-paths";

test("only paired public index and descendant rules become crawl paths", () => {
  const sources = [
    "/blog",
    "/fr/articles",
    "/fr/articles/:slug*",
    "/हिन्दी/लेख",
    "/हिन्दी/लेख/:page*",
    "/blog/:path*",
    "/guides/:path*",
    "/articles",
    "/api",
    "/api/:path*",
    "/fr/admin",
    "/fr/admin/:path*",
    "//external.example/blog",
    "//external.example/blog/:path*",
    "/../blog",
    "/../blog/:path*",
  ];
  const rewrites = sources.map((source) => ({
    source,
    destination:
      "https://unrelated.example/hosted/key/blog" +
      (source.includes(":") ? source.slice(source.lastIndexOf("/")) : ""),
  }));
  expect(
    publicSections({
      "vercel.json": JSON.stringify({ rewrites }),
      "public/_redirects": [
        "/articles/* https://elsewhere.example/:splat 200",
        "/guides https://elsewhere.example 301",
        "/guides/* https://elsewhere.example/:splat 200",
        "/news https://elsewhere.example/feed 200",
        "/news/* https://elsewhere.example/feed/:splat 200",
        "/mismatched https://elsewhere.example/one 200",
        "/mismatched/* https://elsewhere.example/two/:splat 200",
      ].join("\n"),
    }).sort(),
  ).toEqual(["/blog", "/fr/articles", "/news", "/हिन्दी/लेख"]);
});

test("repository config discovery uses fixed files in the approved app and root only", () => {
  expect(rewriteFiles("web/client")).toEqual([
    "web/client/vercel.json",
    "web/client/_redirects",
    "web/client/public/_redirects",
    "vercel.json",
    "_redirects",
    "public/_redirects",
  ]);
  expect(rewriteFiles("../sensitive")).toEqual(rewriteFiles("."));
  expect(publicSections({ "vercel.json": "invalid" })).toEqual([]);
});

test("section proposals exclude the site's existing pages and externally served paths", () => {
  expect(
    reservedSections(
      "web",
      [
        "web/app/(marketing)/learn/page.tsx",
        "web/src/pages/about.tsx",
        "other/app/blog/page.tsx",
      ],
      {
        "vercel.json": JSON.stringify({
          rewrites: [
            {
              source: "/blog/:path*",
              destination: "https://elsewhere.example/:path*",
            },
          ],
        }),
        "web/public/_redirects": "/articles/* https://external.test/:splat 200",
      },
    ),
  ).toEqual(["/about", "/articles", "/blog", "/learn"]);
});
