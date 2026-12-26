import { expect, test } from "bun:test";
import { load } from "cheerio";
import { articleElements, includeSitemapRoutes } from "../src/native/elements";

test("section links address actual headings across scripts, repeated titles and inline markup", () => {
  const page = articleElements(
    "## A & **B**\n\nText\n\n## テスト\n\n## A & **B**\n\n|A|B|\n|---|---|\n|1|2|",
  );
  const doc = load(page.html);
  expect(page.sections.map((s) => s.title)).toEqual([
    "A & B",
    "テスト",
    "A & B",
  ]);
  for (const { id, title } of page.sections) {
    expect(doc("#" + id)).toHaveLength(1);
    expect(doc("#" + id).text()).toBe(title);
  }
  expect(doc("table").parent().attr("style")).toContain("overflow-x:auto");
});

test("typed sitemap extension retains the original entry and adds only missing destinations", async () => {
  const original =
    'export default function sitemap(): MetadataRoute.Sitemap {return [{url:"https://site.test/guides",priority:1, changeFrequency:"monthly"}];}';
  const routes = ["https://site.test/guides", "https://site.test/guides/words"];
  const result = includeSitemapRoutes(original, routes);
  expect(result).toBeString();
  const code = new Bun.Transpiler({ loader: "ts" }).transformSync(result!);
  const sitemap = await import(
    "data:text/javascript;base64," + Buffer.from(code).toString("base64")
  );
  expect(sitemap.default()).toEqual([
    { url: routes[0], priority: 1, changeFrequency: "monthly" },
    { url: routes[1] },
  ]);
  expect(
    includeSitemapRoutes(
      original.replace("sitemap()", "sitemap(id: string)"),
      routes,
    ),
  ).toBeNull();
  expect(
    includeSitemapRoutes(
      original.replace("return", "if (closed) return [];return"),
      routes,
    ),
  ).toBeNull();
});
