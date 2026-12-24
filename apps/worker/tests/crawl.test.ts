import { afterAll, beforeAll, expect, test } from "bun:test";
import { createSocket } from "node:dgram";
import { Resolver } from "node:dns/promises";
import { once } from "node:events";
import { AUTHORITATIVE_ANSWER, decode, encode } from "dns-packet";
import { crawlState, type CrawlState } from "@repo/contracts";
import { crawl } from "../src/website/crawl";
import type { Network } from "../src/website/network";

const root = "http://crawl.example/";
const address = "93.184.216.34";
const authority = createSocket("udp4");
const dns = new Resolver({ timeout: 500, tries: 1 });
const hits: string[] = [];
let revision = 1;
const site = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const { pathname, search } = new URL(request.url);
    hits.push(pathname + search);
    if (pathname === "/robots.txt")
      return new Response(
        "User-agent: *\nDisallow: /hidden\nSitemap: " + root + "index.xml",
      );
    const xml = (body: string) =>
      new Response(body, { headers: { "Content-Type": "application/xml" } });
    if (pathname === "/blog/sitemap.xml")
      return xml(
        "<urlset><url><loc>" +
          root +
          "blog/published</loc></url>" +
          "<url><loc>https://elsewhere.example/escape</loc></url>" +
          "<url><loc>/private/story</loc></url><url><loc>/hidden/news</loc></url></urlset>",
      );
    if (pathname === "/library/")
      return new Response(
        '<html><head><title>Library</title><link rel="sitemap" href="archive.xml">' +
          '<link rel="sitemap" href="/other.xml"><link rel="sitemap" href="https://other.example/private.xml">' +
          "</head><body><h1>Library</h1></body></html>",
        { headers: { "Content-Type": "text/html" } },
      );
    if (pathname === "/library/archive.xml")
      return xml("<urlset><url><loc>/library/article</loc></url></urlset>");
    if (pathname === "/tenant/sitemap.xml")
      return xml(
        "<urlset><url><loc>/tenant/from-map</loc></url><url><loc>/unrelated</loc></url></urlset>",
      );
    if (pathname === "/tenant/redirect")
      return Response.redirect(root + "another");
    if (pathname === "/index.xml")
      return xml(
        "<sitemapindex><sitemap><loc>/nested.xml</loc></sitemap><sitemap><loc>/private/sitemap.xml</loc></sitemap></sitemapindex>",
      );
    if (pathname === "/nested.xml")
      return xml(
        "<sitemapindex><sitemap><loc>/index.xml</loc></sitemap><sitemap><loc>/list.xml</loc></sitemap></sitemapindex>",
      );
    if (pathname === "/list.xml")
      return xml(
        "<urlset>" +
          [
            "/pricing?utm_medium=blog",
            "/pricing#annual",
            "/docs",
            "/hidden",
            "/private",
            "/%70rivate/depth",
            "/restricted",
            "/redirect",
            "/offsite",
            "/local",
          ]
            .map((u) => "<url><loc>" + u + "</loc></url>")
            .join("") +
          "</urlset>",
      );
    if (pathname === "/redirect")
      return Response.redirect(root + "private/actions");
    if (pathname === "/offsite")
      return Response.redirect("https://elsewhere.example/");
    if (pathname === "/local") return Response.redirect("http://127.0.0.1/");
    const links = (targets: string[]) =>
      targets.map((target) => '<a href="' + target + '">Read</a>').join("");
    const body =
      pathname === "/"
        ? "<script>build = " +
          revision +
          "</script><nav>" +
          links([
            "/pricing#monthly",
            "/pricing?utm_campaign=ad",
            "/product",
            "/private/secret",
            "/hidden",
            "/img.png",
            "/api/admin",
            "https://elsewhere.example/",
            "/private%2fsecret",
            "/private%252Fsecret",
          ]) +
          "</nav>"
        : pathname === "/tenant/"
          ? links([
              "/",
              "/tenant/guide",
              "/tenant-two",
              "/other",
              "/tenant/redirect",
            ])
          : pathname === "/product"
            ? links(["/blog/topic"])
            : pathname === "/pricing"
              ? "Plan " + revision
              : pathname === "/restricted"
                ? '<meta name="robots" content="noindex">'
                : "";
    return new Response(
      '<html lang="en"><title>Studio</title><h1>Photo editor</h1><p>Compare photo editing tools for stores.</p>' +
        body +
        "</html>",
      { headers: { "Content-Type": "text/html" } },
    );
  },
});

beforeAll(async () => {
  authority.on("message", (packet, from) => {
    const { id, questions } = decode(packet);
    const answers = questions
      ?.filter((q) => q.type === "A")
      .map(({ name }) => ({
        name,
        type: "A" as const,
        data: name === "private.example" ? "127.0.0.1" : address,
      }));
    authority.send(
      encode({
        id,
        questions,
        answers,
        type: "response",
        flags: AUTHORITATIVE_ANSWER,
      }),
      from.port,
      from.address,
    );
  });
  authority.bind(0, "127.0.0.1");
  await once(authority, "listening");
  dns.setServers(["127.0.0.1:" + authority.address().port]);
});
afterAll(async () => {
  authority.close();
  await site.stop(true);
});

const network: Network = {
  dns,
  send(destination, options) {
    const url = new URL(destination);
    if (url.hostname !== address) throw new Error("Unexpected destination");
    url.host = site.url.host;
    return fetch(url, options);
  },
};
function initial(): CrawlState {
  return {
    url: root,
    exclusions: ["/private"],
    pending: [],
    pages: [],
    sitemaps: [],
    sitemapUrls: [],
    skipped: [],
    initialized: false,
    truncated: false,
  };
}
async function save(state: CrawlState) {
  crawlState.parse(state);
}

test("same-origin section indexes and articles survive a full root sitemap and a restart", async () => {
  hits.length = 0;
  const checkpoints: CrawlState[] = [];
  await expect(
    crawl(
      network,
      initial(),
      async (state) => {
        if (!state.initialized) return;
        checkpoints.push(crawlState.parse(state));
        throw new Error("interrupted");
      },
      new Map(),
      {
        maxPages: 3,
        sections: [
          "/blog",
          "/hidden/blog",
          "/private/news",
          "/api/blog",
          "https://example.org/articles",
        ],
      },
    ),
  ).rejects.toThrow("interrupted");
  const state = await crawl(network, checkpoints[0]!, save, new Map(), {
    maxPages: 3,
  });
  expect(state.pages.map((p) => p.url)).toEqual([
    root,
    root + "blog",
    root + "blog/published",
  ]);
  expect(state.pages[2]?.purpose).toBe("article");
  expect(state.truncated).toBe(true);
  expect(state.sitemaps).toContain(root + "blog/sitemap.xml");
  expect(hits.filter((path) => path === "/blog/sitemap.xml")).toHaveLength(1);
  expect(
    hits.some((path) => /hidden|private|api|escape|articles/.test(path)),
  ).toBe(false);
});

test("explicit document sitemap hints stay within the verified folder", async () => {
  hits.length = 0;
  const state = await crawl(
    network,
    { ...initial(), url: root + "library/" },
    save,
    new Map(),
  );
  expect(state.pages.map((p) => p.url)).toEqual([
    root + "library/",
    root + "library/article",
  ]);
  expect(state.sitemaps).toContain(root + "library/archive.xml");
  expect(hits).not.toContain("/other.xml");
  expect(hits).not.toContain("/private.xml");
  hits.length = 0;
});

test("folder crawls read host robots but limit anchors, sitemaps and redirects to their project", async () => {
  hits.length = 0;
  const state = await crawl(
    network,
    { ...initial(), url: root + "tenant/" },
    save,
    new Map(),
  );
  expect(state.pages.map((p) => p.url)).toEqual(
    ["tenant/", "tenant/guide", "tenant/from-map"].map((path) => root + path),
  );
  expect(state.sitemaps).toEqual([root + "tenant/sitemap.xml"]);
  expect(hits.filter((path) => !path.startsWith("/tenant/"))).toEqual([
    "/robots.txt",
  ]);
  hits.length = 0;
});

test("nested sitemap and link traversal resumes at the last batch, respects exclusions and reuses only unchanged pages", async () => {
  const snapshots: CrawlState[] = [];
  const interrupted = crawl(
    network,
    initial(),
    async (state) => {
      snapshots.push(crawlState.parse(state));
      if (state.initialized && state.pages.length === 3)
        throw new Error("interrupted");
    },
    new Map(),
    { concurrency: 2 },
  );
  await expect(interrupted).rejects.toThrow("interrupted");
  const resumed = await crawl(network, snapshots.at(-1)!, save, new Map());
  expect(resumed.pages.map((p) => p.url)).toEqual(
    ["", "pricing", "product", "docs", "blog/topic"].map((p) => root + p),
  );
  expect(resumed.pages[0]?.links).toEqual([root + "pricing", root + "product"]);
  expect(resumed.sitemaps).toEqual(
    ["index.xml", "nested.xml", "list.xml"].map((p) => root + p),
  );
  expect(resumed.skipped.map((s) => s.reason)).toEqual([
    "robots_denied",
    "excluded",
    "external_redirect",
    "private_destination",
  ]);
  expect(
    hits.filter((u) => u === "/" || u === "/product" || u === "/pricing"),
  ).toEqual(["/", "/pricing", "/product"]);
  expect(hits.some((u) => /hidden|private|%|\.png|\?|api/.test(u))).toBe(false);
  const previous = new Map(resumed.pages.map((p) => [p.url, p]));
  revision++;
  const next = await crawl(network, initial(), save, previous);
  expect(next.pages.length).toBe(5);
  expect(
    next.pages.filter((p) => previous.get(p.url) !== p).map((p) => p.url),
  ).toEqual([root + "pricing"]);
  expect(next.pages[1]?.fingerprint).not.toEqual(resumed.pages[1]?.fingerprint);
});

test("page and depth limits cap traversal and block excluded or private destinations before any request", async () => {
  hits.length = 0;
  for (const url of [
    root + "private",
    root + "%70rivate/extra",
    "http://private.example/",
  ]) {
    const result = await crawl(network, { ...initial(), url }, save, new Map());
    expect(result.pages).toHaveLength(0);
    expect(result.skipped[0]?.reason).toBe(
      url === "http://private.example/" ? "private_destination" : "excluded",
    );
  }
  expect(hits).toHaveLength(0);
  const state = await crawl(network, initial(), save, new Map(), {
    maxPages: 2,
    maxLinks: 1,
  });
  expect(state.pages.length).toBe(2);
  expect(state.truncated).toBe(true);
  expect(state.pages[0]?.links.length).toBe(1);
  expect(hits).not.toContain("/product");
  const shallow = await crawl(network, initial(), save, new Map(), {
    maxDepth: 1,
  });
  expect(shallow.truncated).toBe(true);
  expect(hits).not.toContain("/blog/topic");
});
