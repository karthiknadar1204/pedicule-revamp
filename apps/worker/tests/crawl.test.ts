import { expect, test } from "bun:test";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { siteDigest } from "@repo/contracts";
import {
  buildDigest,
  crawlBatch,
  linkCandidates,
  renderDocument,
  repositoryCrawl,
} from "../src/website/crawl";
import { examples, html, missing, scan, serveSite } from "./crawl-fixture";

const site = "https://studio.example";
const served = "https://www.studio.example";

function map(entries: string[], index: boolean) {
  const [container, element] = index
    ? ["sitemapindex", "sitemap"]
    : ["urlset", "url"];
  const nodes = entries
    .map(
      (url) =>
        `<${element}><loc>${url.replaceAll("&", "&amp;")}</loc></${element}>`,
    )
    .join("");
  return new Response(`<${container}>${nodes}</${container}>`, {
    headers: { "Content-Type": "application/xml" },
  });
}

test("independent businesses keep their language, offerings and navigation", async () => {
  const [clinic, factory] = await examples();
  expect(clinic!.home?.language).toBe("es");
  expect(clinic!.home?.navigation).toEqual([
    {
      text: "Rehabilitación",
      url: "https://consulta.example/services/rehabilitacion",
    },
  ]);
  expect(clinic!.pages.map((p) => p.purpose)).toEqual(["home", "service"]);
  expect(factory!.home?.text).not.toContain("competing brand");
  expect(factory!.pages.map((p) => p.purpose)).toEqual([
    "home",
    "product",
    "pricing",
  ]);
  expect(factory!.digest.topSections).toEqual([
    { path: "pricing", count: 1 },
    { path: "products", count: 1 },
  ]);
});

test("served origin, site folder, public parameters and denied pages constrain evidence", async () => {
  const { network, requests, close } = await serveSite(
    ({ origin, pathname: path }) => {
      if (path === "/robots.txt")
        return new Response(
          "User-agent: *\nDisallow: /\nUser-agent: PediculeBot\nDisallow: /shop/hidden\n",
        );
      if (origin === site && path === "/shop")
        return Response.redirect(served + "/shop/", 308);
      if (path === "/shop/")
        return html(`<title>Lonja</title><nav>
      <a href="guide?locale=es&utm_term=uno#primer">Español</a>
      <a href="guide?locale=es">Duplicate</a><a href="guide?locale=it&fbclid=tx">Italiano</a>
      <a href="/shop/hidden">Blocked</a><a href="/shop/hidden%2Ffile">Encoded</a>
      <a href="/sibling">Another site</a><a href="/shopping">Prefix</a><a href="${site}/shop/old">Original origin</a>
      <a href="https://app.studio.example/shop/old">Private app</a>
      <a href="/shop/feed">RSS</a><a href="/shop/file.pdf">File</a>
      <a href="/shop/private/one">Excluded</a><a href="/shop/session?token=private">Session</a>
      <a href="/shop/article">Story</a><a href="/shop/noindex">Unlisted</a><a href="/shop/jump">Shortcut</a>
      <a rel="nofollow" href="/shop/skip">Skip</a></nav>`);
      if (path === "/shop/guide")
        return html(
          `<html lang="es"><head><title>Guía</title><link rel="canonical" href="/shop/guide?locale=es&utm_campaign=sample#intro"></head><h1>Texto</h1></html>`,
        );
      if (path === "/shop/article")
        return html(
          `<meta name="robots" content="nofollow"><a href="/shop/skip">Don't follow</a>`,
        );
      if (path === "/shop/noindex")
        return html(
          `<meta content="noindex" name="robots"><h1>Unavailable</h1>`,
        );
      if (path === "/shop/jump")
        return Response.redirect("https://app.studio.example/shop/old");
      return missing();
    },
  );
  try {
    const url = site + "/shop";
    const excluded = ["/shop/private"];
    const { pages, batches } = await scan(network, url, excluded);
    expect(pages.map((p) => p.url)).toEqual(
      [
        "/shop",
        "/shop/guide?locale=es",
        "/shop/guide?locale=it",
        "/shop/article",
      ].map((path) => served + path),
    );
    expect(pages[1]?.canonical).toBe(served + "/shop/guide?locale=es");
    expect(pages.at(-1)?.links).toEqual([]);
    expect(batches.flatMap((b) => b.skipped.map((s) => s.reason))).toEqual([
      "robots_denied",
      "external_redirect",
    ]);
    expect(
      requests
        .filter((url) => !url.endsWith("/robots.txt") && !url.endsWith(".xml"))
        .sort(),
    ).toEqual(
      [
        url,
        ...[
          "/shop/",
          "/shop/guide?locale=es",
          "/shop/guide?locale=it",
          "/shop/article",
          "/shop/noindex",
          "/shop/jump",
        ].map((path) => served + path),
      ].sort(),
    );
    const doc = await renderDocument(url, url, excluded, network);
    expect(doc.page.href).toBe(served + "/shop/");
    expect(doc.allowed(new URL(served + "/shop/styles.css"))).toBe(true);
    for (const path of [
      "/script.js",
      "/shop/private/file.css",
      "/shop/hidden",
      "/shop/img?auth=secret",
    ])
      expect(doc.allowed(new URL(served + path))).toBe(false);
  } finally {
    await close();
  }
});

test("robots denial, upstream failure and inaccessible home have distinct outcomes", async () => {
  for (const [robots, homepage] of [
    [403, 200],
    [503, 200],
    [404, 403],
    [404, 503],
    [404, 200],
  ] as const) {
    const { network, requests, close } = await serveSite(({ pathname }) =>
      pathname === "/robots.txt"
        ? new Response(null, { status: robots })
        : homepage === 200
          ? html("<title>Home</title>")
          : new Response(null, { status: homepage }),
    );
    try {
      const batch = await crawlBatch(site, [], null, network);
      expect(batch.denied).toBe(robots !== 404);
      expect(batch.unreachable).toBe(robots === 404 && homepage !== 200);
      expect(!!batch.home).toBe(robots === 404 && homepage === 200);
      expect(requests.length).toBe(robots === 404 ? 2 : 1);
      if (homepage !== 200)
        expect(batch.skipped[0]?.reason).toBe("http_" + homepage);
    } finally {
      await close();
    }
  }
});

test("child map checkpoints preserve traversal order, metadata and original text across resume", async () => {
  let price = "100";
  const doc = () =>
    html(
      `<title>Plans</title><h1>Pricing</h1><p>From €${price}</p><article><h2>Our news</h2><time datetime="2025-06-02"></time></article>`,
    );
  const { network, requests, close } = await serveSite(({ pathname: path }) => {
    if (path === "/robots.txt")
      return new Response("User-agent: *\nSitemap: " + site + "/main.xml");
    if (path === "/") return html('<a href="/unlisted">Link</a>');
    if (path === "/main.xml")
      return map(
        Array.from({ length: 20 }, (_, i) => site + "/part-" + i + ".xml"),
        true,
      );
    if (path.startsWith("/part-")) {
      const n = Number(path.slice(6, -4));
      if (n === 19) return map([site + "/story/19", site + "/pricing"], false);
      return map([site + "/pricing", site + "/story/" + n], false);
    }
    if (path === "/pricing") return doc();
    if (path === "/story/19")
      return html(`<html lang="fr"><head><title>Les vignes</title><meta content="2025-06-09" property="article:published_time">
      <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"NewsArticle","headline":"Les vignes","articleSection":"Climat","datePublished":"2025-05-15","dateModified":"2025-06-10"}]}</script>
      </head><body><h1>Le vignoble</h1><h2>Conditions locales</h2><h3>La pluie</h3>
      <p>Des nuits plus chaudes</p><p data-nosnippet>Private</p><script>alert('Danger')</script></body></html>`);
    if (path.startsWith("/story/"))
      return html(`<title>Entry ${path.slice(7)}</title><h1>Item</h1>`);
    return missing();
  });
  try {
    const { pages, batches, digest } = await scan(network, site, []);
    expect(batches.at(-1)).toMatchObject({
      source: "sitemap",
      truncated: false,
    });
    expect(pages.length).toBe(21);
    expect(requests.filter((u) => u.includes("/part-")).length).toBe(20);
    expect(requests.filter((u) => u.endsWith("/pricing")).length).toBe(1);
    expect(requests).not.toContain(site + "/unlisted");
    expect(pages[0]?.purpose).toBe("pricing");
    expect(pages.at(-1)).toMatchObject({
      title: "Les vignes",
      h1: "Le vignoble",
      language: "fr",
      purpose: "article",
      published: "2025-06-09",
      modified: "2025-06-10",
      structuredTypes: ["NewsArticle"],
      categories: ["Climat"],
      headings: ["Conditions locales", "La pluie"],
      headingLevels: [2, 3],
      text: "Le vignoble Conditions locales La pluie Des nuits plus chaudes",
    });
    expect(digest).toMatchObject({
      totalPages: 21,
      oldestDate: "2025-06-02T00:00:00.000Z",
      newestDate: "2025-06-10T00:00:00.000Z",
      categories: ["Climat"],
    });
    expect(digest.sampleTitles).toHaveLength(12);
    expect(linkCandidates(pages).at(-1)?.keywords).toEqual([
      "Conditions locales",
      "La pluie",
    ]);
    price = "125";
    const refreshed = await scan(network, site, []);
    expect(
      refreshed.pages
        .filter((p, i) => p.fingerprint !== pages[i]!.fingerprint)
        .map((p) => p.url),
    ).toEqual([site + "/pricing"]);
  } finally {
    await close();
  }
});

test("a partial sitemap keeps its first 150 candidates and a dead map recovers through links", async () => {
  let dead = false;
  const { network, requests, close } = await serveSite(({ pathname: path }) => {
    if (path === "/")
      return html('<title>Home</title><a href="/level/1">First</a>');
    if (path === "/sitemap_index.xml")
      return map(
        Array.from({ length: 151 }, (_, i) => site + "/candidate/" + i),
        false,
      );
    if (path.startsWith("/level/"))
      return html(
        `<title>Level ${path}</title><a href="/level/${Number(path.slice(7)) + 1}">Next</a>`,
      );
    if (path === "/candidate/149" && !dead)
      return html("<title>Last candidate</title>");
    return missing();
  });
  try {
    const partial = await scan(network, site, []);
    expect(partial.pages.map((p) => p.title)).toEqual(["Last candidate"]);
    expect(partial.batches.at(-1)).toMatchObject({
      source: "sitemap",
      truncated: true,
    });
    expect(partial.batches.flatMap((b) => b.skipped)).toHaveLength(149);
    expect(requests).not.toContain(site + "/level/1");
    expect(requests).not.toContain(site + "/candidate/150");
    dead = true;
    const recovery = await scan(network, site, []);
    expect(recovery.batches.at(-1)?.source).toBe("bfs");
    expect(recovery.pages.map((p) => p.url)).toEqual([
      site + "/",
      ...Array.from({ length: 4 }, (_, i) => site + "/level/" + (i + 1)),
    ]);
    expect(requests).not.toContain(site + "/level/5");
    expect(recovery.batches.flatMap((b) => b.notes).join(" ")).toContain(
      "No sitemap pages were readable",
    );
  } finally {
    await close();
  }
});

test("large documents retain complete entries within the sample and earlier indexes have priority", async () => {
  const padding = "x".repeat(410_000);
  const server = await serveSite(({ pathname }) => {
    if (pathname === "/")
      return html("<title>Home</title><h1>Weekly<br>classes</h1>");
    if (pathname === "/sitemap.xml") return map([site + "/child.xml"], true);
    if (pathname === "/child.xml")
      return new Response(
        `<urlset><url><loc>${site}/first</loc></url><!--${padding}--><url><loc>${site}/outside</loc></url></urlset>`,
        { headers: { "Content-Type": "application/xml" } },
      );
    if (pathname === "/sitemap_index.xml") return map([site + "/next"], false);
    if (pathname === "/first")
      return html(
        `<title>First</title><h1>First</h1><!--${padding}--><a href="/outside">Unread</a>`,
      );
    if (pathname === "/next") return html("<title>Next</title>");
    return missing();
  });
  try {
    const result = await scan(server.network, site, []);
    expect(result.home?.h1).toBe("Weekly classes");
    expect(result.pages.map((p) => p.title)).toEqual(["First", "Next"]);
    expect(result.pages[0]?.links).toEqual([]);
    expect(result.batches.at(-1)?.truncated).toBe(true);
    expect(server.requests).not.toContain(site + "/outside");
  } finally {
    await server.close();
  }
});

test("a successful response with a non-page content type does not trigger repository fallback", async () => {
  const server = await serveSite(({ pathname }) =>
    pathname === "/" ? new Response("download") : missing(),
  );
  try {
    const batch = await crawlBatch(site, [], null, server.network);
    expect(batch.skipped[0]?.reason).toBe("unsupported_type");
    expect(batch.unreachable).toBe(false);
    expect(batch.denied).toBe(false);
  } finally {
    await server.close();
  }
});

test("large-site digest retains counts and dates while limiting serialized evidence", async () => {
  const home = (await examples())[0]!.home!;
  const many = Array.from({ length: 150 }, (_, i) => ({
    ...home,
    url: site + (i < 148 ? "/product/" : "/lab/") + i,
    title: "Product " + i,
    links: [site + "/" + "a".repeat(1920) + (i % 10)],
    published: "2025-01-01",
    modified: "2026-01-01",
  }));
  const digest = siteDigest.parse(buildDigest(many));
  expect(digest).toMatchObject({
    totalPages: 150,
    truncated: true,
    newestDate: "2026-01-01T00:00:00.000Z",
    topSections: [
      { path: "product", count: 148 },
      { path: "lab", count: 2 },
    ],
  });
  expect(digest.charLength).toBe(JSON.stringify(digest).length);
  expect(digest.charLength).toBeLessThanOrEqual(6000);
});

test("a verified repository separates real routes from guessed posts and ignores private files", async () => {
  const root = await mkdtemp(join(tmpdir(), "pedicule-inventory-"));
  const files = [
    ["README.md", "# Viveros Alba\n\nCultivamos variedades de temporada."],
    [
      "app/(public)/page.tsx",
      `export const metadata={title:"Viveros de temporada"}; export default function Page(){return <main><h1>Viveros Alba</h1><p>Vendemos semillas de temporada.</p></main>}`,
    ],
    [
      "app/(public)/services/page.tsx",
      `export default function Services(){return <main><h1>Servicios</h1><h2>Riego</h2></main>}`,
    ],
    ["app/[slug]/page.tsx", "<h1>Dynamic route</h1>"],
    ["tests/private/index.html", "<title>Fixture</title>"],
    [
      "public/index.html",
      "<html lang='es'><title>Viveros Alba</title><meta name='description' content='Plantas y semillas'><div id='app'></div><a href='/plants'>Tienda</a></html>",
    ],
    [
      "public/plants.html",
      "<title>Catálogo</title><h1>Plantas<br>de temporada</h1><h2>Semillas</h2>",
    ],
    ["public/no-title.html", "<p>Untitled page</p>"],
    ["public/exclude.html", "<h1>Excluded</h1>"],
    [
      "public/private.html",
      '<meta name="robots" content="noindex"><title>Staff</title>',
    ],
    [
      "content/blog/primavera.mdx",
      "---\ntitle: Calendario\ndate: 2025-03-19\ncategories: [Cultivo, Semillas]\n---\n# Primavera\n## Variedades\nInformación de temporada.",
    ],
    ["CHANGELOG.md", "---\ntitle: Private\n---\nNotes"],
    [".env", "private"],
  ] as const;
  try {
    for (const [name, text] of files) {
      const full = join(root, name);
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, text);
    }
    const read = (path: string) => readFile(join(root, path), "utf8");
    const source = {
      files: files.map(([path, text]) => ({
        path,
        size: Buffer.byteLength(text),
      })),
      read,
    };
    const results = await repositoryCrawl(site, ["/exclude.html"], source);
    expect(results?.home?.text).toContain("semillas de temporada");
    expect(results?.home).toMatchObject({
      title: "Viveros Alba",
      language: "es",
      description: "Plantas y semillas",
      links: [site + "/plants.html"],
    });
    expect(results?.pages.map((p) => new URL(p.url).pathname).sort()).toEqual([
      "/",
      "/blog/primavera",
      "/no-title.html",
      "/plants.html",
      "/services",
    ]);
    expect(results?.pages.find((p) => p.url.endsWith("plants.html"))?.h1).toBe(
      "Plantas de temporada",
    );
    expect(results?.pages.find((p) => p.title === "Calendario")).toMatchObject({
      exact: false,
      published: "2025-03-19",
      categories: ["Cultivo", "Semillas"],
    });
    expect(results?.digest.source).toBe("repo");
    expect(results?.digest.readme).toContain(
      "Cultivamos variedades de temporada.",
    );
    const links = linkCandidates(results!.pages);
    expect(links.map((p) => p.title).sort()).toEqual([
      "Catálogo",
      "Servicios",
      "Viveros Alba",
    ]);
    expect(links.find((l) => l.title === "Servicios")?.keywords).toEqual([
      "Riego",
    ]);
    const none = await repositoryCrawl(site, [], {
      files: source.files.slice(0, 1),
      read,
    });
    expect(none).toBeNull();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
