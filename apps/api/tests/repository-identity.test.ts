import { expect, test } from "bun:test";
import { serveSite, html, missing } from "../../worker/tests/crawl-fixture";
import { repositoryHome } from "../src/repository-folder";
import { identifyRepository } from "../src/repository-identity";
import { homepageAssets } from "../src/setup-github-recovery";

const site = "https://studio.example/";
const title = "Photo printing for independent artists";
const brand = "Paper Kite";
const page = {
  url: site,
  title: title + " | " + brand,
  headings: ["A keepsake in every envelope"],
  links: [
    "/formats",
    "/orders",
    "/printing/cotton-rag-art-papers",
    "https://other.example/help",
  ],
};
const input = {
  site,
  brand,
  pages: [page],
  homepage: null,
  deployments: [],
  assets: [],
};
function project(entries: Record<string, string>, media: string[]) {
  const files = new Map(Object.entries(entries));
  return { ...input, files, paths: [...files.keys(), ...media] };
}
const web = {
  "app/layout.tsx": 'export const metadata = {title: "Paper Kite"}',
  "app/page.tsx": "<main>{home.title}</main>",
  "lib/content.ts":
    'export const home={title:"Photo printing for independent artists"}',
  "components/Navigation.tsx":
    '<a href="/formats">Formats</a><a href="/orders">Orders</a>',
};

test("page titles and route-scoped navigation can identify a site with too few named files", () => {
  const repo = project(web, []);
  const matched = identifyRepository(repo);
  expect(matched).toMatchObject({
    verdict: "match",
    root: "",
    assets: { named: 0, found: 0 },
  });
  expect(matched.signals.join(" ")).toContain("navigation");
  expect(JSON.stringify(matched)).not.toContain(title);
  for (const variation of [
    { brand: "Kiteworks" },
    { pages: [{ ...page, url: "https://other.example/" }] },
    {
      pages: [
        {
          ...page,
          links: [
            "https://other.example/formats",
            "https://other.example/orders",
          ],
        },
      ],
    },
    { pages: [{ ...page, url: site + "faq" }] },
    { pages: [{ ...page, title: null, headings: [] }] },
  ])
    expect(identifyRepository({ ...repo, ...variation })).toMatchObject({
      verdict: "unknown",
      root: null,
    });
});

test("Branded copies cannot override a conclusive asset mismatch or a truncated listing", () => {
  const assets = homepageAssets({
    url: site,
    html: '<img src="/_next/image?url=%2Fink.jpg&amp;w=600"><img src="/press.svg"><img src="/cover.webp"><img src="/logo.svg">',
  });
  const base = project(web, ["public/ink.jpg", "public/press.svg"]);
  const repo = { ...base, assets };
  expect(identifyRepository(repo)).toMatchObject({
    verdict: "match",
    assets: { named: 3, found: 2 },
  });
  expect(identifyRepository({ ...repo, truncated: true })).toMatchObject({
    verdict: "unknown",
    root: null,
  });
  const wrong = {
    ...project(web, []),
    assets,
    homepage: site,
    deployments: [site],
  };
  expect(identifyRepository(wrong)).toMatchObject({
    verdict: "mismatch",
    root: null,
    assets: { named: 3, found: 0 },
  });
  expect(identifyRepository({ ...wrong, truncated: true })).toMatchObject({
    verdict: "unknown",
    root: null,
  });
});

test("same domain alone cannot claim a sibling folder, and unrelated headings are excluded", () => {
  const repo = project(
    {
      "src/app/page.tsx": "<h1>Paper Kite</h1>",
      "src/app/(read)/printing/cotton-rag-art-papers/page.tsx":
        "<h1>A keepsake in every envelope</h1>",
    },
    [],
  );
  const root = site + "journal/";
  const article = { ...page, url: root + "printing/cotton-rag-art-papers" };
  const scoped = { ...repo, site: root, pages: [article] };
  expect(identifyRepository(scoped)).toMatchObject({
    root: "",
    verdict: "match",
  });
  expect(
    identifyRepository({
      ...scoped,
      pages: [
        { ...page, url: site + "journals/printing/cotton-rag-art-papers" },
      ],
      homepage: site,
      deployments: [site + "journals/"],
    }),
  ).toMatchObject({ root: null, verdict: "unknown" });
});

test("production metadata and deployment addresses use exact hosts, even for similar brands", () => {
  const repo = project(
    { "index.html": "<a href='https://studio.example/'>Paper Kite</a>" },
    [],
  );
  expect(identifyRepository(repo).verdict).toBe("unknown");
  expect(identifyRepository({ ...repo, homepage: site }).verdict).toBe("match");
  expect(
    identifyRepository({
      ...repo,
      deployments: ["https://www.studio.example/"],
    }).verdict,
  ).toBe("match");
  expect(
    identifyRepository({
      ...repo,
      deployments: ["https://studio.example.invalid/"],
    }).verdict,
  ).toBe("unknown");
  const foreign = project(
    {
      "public/CNAME": "studio.example.invalid",
      "app/page.tsx": "<p>Paper Kite</p>",
    },
    [],
  );
  expect(identifyRepository(foreign)).toMatchObject({
    root: null,
    verdict: "mismatch",
  });
  expect(identifyRepository({ ...foreign, deployments: [site] }).verdict).toBe(
    "unknown",
  );
  const canonical = project(
    {
      "index.html": '<link rel="canonical" href="https://www.studio.example/">',
    },
    [],
  );
  expect(identifyRepository(canonical).verdict).toBe("match");
  expect(
    identifyRepository({ ...canonical, site: "https://unrelated.example/" })
      .verdict,
  ).toBe("mismatch");
});

test("choose one deployment directory, never combine files across app boundaries", () => {
  const domain =
    'export const metadata={metadataBase:new URL("https://studio.example")}';
  const roots = {
    "apps/api/package.json": '{"dependencies":{"hono":"4"}}',
    "apps/web/next.config.ts": "",
    "apps/web/app/page.tsx": "<h1>Paper Kite</h1>",
    "packages/docs/next.config.mjs": "",
    "packages/docs/app/page.tsx": domain,
    "fixtures/app/layout.tsx": domain,
  };
  expect(identifyRepository(project(roots, []))).toMatchObject({
    verdict: "match",
    root: "packages/docs",
  });
  const tie = { ...roots, "apps/web/app/layout.tsx": domain };
  expect(
    identifyRepository({ ...project(tie, []), deployments: [site] }),
  ).toMatchObject({ verdict: "ambiguous", root: null });
  const split = project(
    {
      "apps/docs/app/layout.tsx": web["app/layout.tsx"],
      "apps/site/app/page.tsx": title,
      "apps/site/nav.tsx": web["components/Navigation.tsx"],
    },
    [],
  );
  expect(identifyRepository(split).root).toBeNull();
  const assets = ["one.png", "two.png", "three.png"];
  const paired = project(
    { "apps/one/next.config.js": "", "apps/two/next.config.js": "" },
    assets.map((p) => "apps/two/public/" + p),
  );
  expect(identifyRepository({ ...paired, assets })).toMatchObject({
    root: "apps/two",
    verdict: "match",
  });
});

test("deployment markers prefer root or one conventional site and keep multiple candidate sites unresolved", () => {
  const web = "apps/marketing/vercel.json",
    docs = "packages/manual/netlify.toml",
    second = "apps/web/next.config.ts";
  const cases: [string[], string | null][] = [
    [[docs], "packages/manual"],
    [[web, docs], "apps/marketing"],
    [[web, docs, second], null],
    [[web, docs, second, "next.config.mjs"], ""],
    [["index.html", "blog/index.html", "blog/spring/index.html"], ""],
  ];
  for (const [paths, root] of cases) {
    const result = identifyRepository({
      ...input,
      paths,
      files: new Map(),
      deployments: [site],
    });
    expect(result).toMatchObject({
      root,
      verdict: root === null ? "ambiguous" : "match",
    });
  }
  const huge = Array.from(
    { length: 25 },
    (_, i) => "apps/web-" + i + "/next.config.ts",
  );
  expect(
    identifyRepository({
      ...input,
      paths: huge,
      files: new Map(),
      deployments: [site],
    }),
  ).toMatchObject({ verdict: "unknown", root: null });
});

const pages = {
  site: "https://team.github.io/",
  fullName: "team/prints",
  homepage: "https://team.github.io/website/index.html",
  pagesUrl: "https://team.github.io/press/",
};

test("a live root and an existing folder each keep their original address", async () => {
  const server = await serveSite((url) =>
    url.pathname === "/robots.txt" ? missing() : html("<h1>Site</h1>"),
  );
  try {
    for (const url of [pages.site, pages.site + "known/"]) {
      expect(
        await repositoryHome({ ...pages, site: url }, server.network),
      ).toMatchObject({ url, proposal: null });
    }
    expect(server.requests.filter((u) => !u.endsWith("/robots.txt"))).toEqual([
      pages.site,
      pages.site + "known/",
    ]);
  } finally {
    await server.close();
  }
});

test("a 404 resolves Pages metadata, then same-host homepage, then the owner's repository path", async () => {
  const server = await serveSite((url) =>
    ["/press/", "/website/", "/prints/"].includes(url.pathname)
      ? html("<h1>Site</h1>")
      : missing(),
  );
  try {
    const host = pages.site;
    expect((await repositoryHome(pages, server.network)).proposal).toBe(
      host + "press/",
    );
    expect(
      (await repositoryHome({ ...pages, pagesUrl: null }, server.network))
        .proposal,
    ).toBe(host + "website/");
    const external = {
      ...pages,
      pagesUrl: "https://other.example/press/",
      homepage: "https://team.github.io/a/b/c/d/e",
    };
    expect((await repositoryHome(external, server.network)).proposal).toBe(
      host + "prints/",
    );
    await expect(
      repositoryHome(
        { ...external, fullName: "sibling/prints" },
        server.network,
      ),
    ).rejects.toThrow("http_404");
    await expect(
      repositoryHome({ ...pages, site: host + "verified/" }, server.network),
    ).rejects.toThrow("http_404");
    expect(server.requests.every((url) => url.startsWith(host))).toBeTrue();
  } finally {
    await server.close();
  }
});

test("failed policy checks do not authorize looking for an alternate folder", async () => {
  const server = await serveSite((url) =>
    url.pathname === "/robots.txt"
      ? new Response("User-agent: *\nDisallow: /")
      : html("<h1>Private</h1>"),
  );
  try {
    await expect(repositoryHome(pages, server.network)).rejects.toThrow(
      "robots_denied",
    );
    expect(server.requests).toEqual([pages.site + "robots.txt"]);
  } finally {
    await server.close();
  }
});

test("the scoped home read provides page content, navigation and asset evidence together", async () => {
  const server = await serveSite((url) =>
    url.pathname === "/robots.txt"
      ? missing()
      : html(
          '<title>Photo printing for independent artists</title><h1>Order a custom print</h1><nav><a href="/formats">Formats</a><a href="/orders">Orders</a></nav><img src="/press.svg">',
        ),
  );
  try {
    const home = await repositoryHome(
      { site, homepage: null, pagesUrl: null, fullName: "team/studio" },
      server.network,
    );
    expect(home.page.h1).toBe("Order a custom print");
    expect(home.page.navigation.map((n) => n.text)).toEqual([
      "Formats",
      "Orders",
    ]);
    expect(
      identifyRepository({
        ...project(web, ["public/press.svg"]),
        pages: [home.page],
        assets: homepageAssets(home),
      }),
    ).toMatchObject({
      verdict: "match",
      root: "",
      assets: { found: 1, named: 1 },
    });
    expect(server.requests).toEqual([site + "robots.txt", site]);
  } finally {
    await server.close();
  }
});

test("a canonical address in a sibling folder is insufficient", () => {
  const repo = project(
    {
      "index.html":
        '<link rel="canonical" href="https://studio.example/article/">',
    },
    [],
  );
  expect(identifyRepository({ ...repo, site: site + "shop/" })).toMatchObject({
    root: null,
    verdict: "unknown",
  });
});
