import { expect, test } from "bun:test";
import type { Capture } from "./checks";
import { bodyLinks, extractSources, sourceEvidence } from "./sources";

const empty = {
  text: "",
  searches: [],
  citations: [],
  bodyLinks: [],
  searchCalls: null,
};

const capture: Capture = {
  observedLogin: "api-key",
  observedMarket: null,
  searchRan: true,
  queriesCaptured: true,
  citationsComplete: true,
  domains: [],
};

test("a cited article gets one credit and an uncited search result gets none", () => {
  const original =
    "https://docs.example/en/start?utm_source=chatgpt.com#install";
  const article = "https://docs.example/en/start";
  const competitor = "https://competitor.example/catalog";
  const text =
    "📗 [Start here](" + original + ") and [read more](" + article + ").";
  const spans = [
    {
      url: original,
      title: "Getting started",
      start: text.indexOf("Start here"),
      end: text.indexOf("]"),
    },
    {
      url: article,
      title: "Guide",
      start: text.indexOf("read more"),
      end: text.lastIndexOf("]"),
    },
  ];
  const result = sourceEvidence.parse(
    extractSources(
      {
        text,
        citations: spans,
        searchCalls: 1,
        searches: [
          {
            type: "search",
            queries: ["getting started", "installation"],
            urls: [competitor, original],
          },
          { type: "open_page", queries: null, urls: [competitor] },
          { type: "find_in_page", queries: null, urls: [original] },
        ],
        bodyLinks: [original, article],
      },
      capture,
    ),
  );
  expect(result.queryState).toBe("captured");
  expect(result.queries).toEqual(["getting started", "installation"]);
  const pages = result.sources.filter((row) => row.page === article);
  expect(pages.filter((row) => row.firstCitation)).toHaveLength(1);
  expect(
    pages
      .filter((row) => row.role === "cited")
      .map((row) => text.slice(row.start!, row.end!)),
  ).toEqual(["Start here", "read more"]);
  expect(
    pages
      .filter((row) => row.role === "linked")
      .map((row) => text.slice(row.start!, row.end!)),
  ).toEqual([original, article]);
  expect(
    result.sources
      .filter((row) => row.host === "competitor.example")
      .map((row) => [row.role, row.firstCitation]),
  ).toEqual([
    ["returned", false],
    ["fetched", false],
  ]);
});

test("known redirects preserve destinations and content identifiers without merging distinct products", () => {
  const target =
    "https://SHOP.example/fr/catalog?lang=fr&sku=3&ref=kids&sku=4&utm_medium=email#specs";
  const redirect = "https://www.google.com/url?q=" + encodeURIComponent(target);
  const base = "https://shop.example/fr/catalog?lang=fr&sku=3&ref=kids&sku=4";
  const urls = [
    redirect,
    base + "&gclid=A",
    base.replace("sku=4", "sku=5"),
    base.replace("lang=fr", "lang=en"),
    base + "#/details",
  ];
  const { sources } = extractSources(
    {
      ...empty,
      citations: urls.map((url) => ({ url, title: "", start: 0, end: 0 })),
    },
    null,
  );
  expect(sources[0]).toMatchObject({
    originalUrl: redirect,
    destination: new URL(target).href,
    page: base,
    host: "shop.example",
    path: "/fr/catalog",
    title: null,
    start: null,
    end: null,
    role: "cited",
    firstCitation: true,
  });
  expect(sources.map((s) => s.firstCitation)).toEqual([
    true,
    false,
    true,
    true,
    true,
  ]);
});

test("opaque redirects and domains never invent an article or citation span", () => {
  const url =
    "https://vertexaisearch.cloud.google.com/grounding-api-redirect/opaque";
  const { sources } = extractSources(
    { ...empty, citations: [{ url, title: "", start: 0, end: 0 }] },
    { ...capture, domains: ["EXAMPLE.org", "example.org", "invalid/path"] },
  );
  expect(sources).toHaveLength(2);
  expect(sources[0]).toMatchObject({
    originalUrl: url,
    page: null,
    destination: null,
    firstCitation: false,
  });
  expect(sources[1]).toMatchObject({
    role: "domain",
    host: "example.org",
    page: null,
    path: null,
    destination: null,
    originalUrl: null,
    start: null,
    end: null,
    firstCitation: false,
  });
});

test("unknown query text stays distinct from no search and duplicate queries preserve order", () => {
  const action = { type: "search", queries: null, urls: [] };
  expect(extractSources(empty, null).queryState).toBe("unknown");
  expect(extractSources({ ...empty, searchCalls: 0 }, null).queryState).toBe(
    "no_search",
  );
  expect(
    extractSources(
      { ...empty, searchCalls: 1, searches: [action] },
      { ...capture, queriesCaptured: null },
    ).queryState,
  ).toBe("unknown");
  const searches = [
    { ...action, queries: ["A", "B"] },
    action,
    { ...action, queries: ["A"] },
  ];
  expect(extractSources({ ...empty, searches }, capture)).toMatchObject({
    queries: ["A", "B", "A"],
    queryState: "partial",
  });
});

test("repeated body links retain occurrence offsets and never imply a citation", () => {
  const url = "https://docs.example/guide";
  const text = "Read [the guide](" + url + "). The full URL is " + url + ".";
  const { sources } = extractSources(
    { ...empty, text, bodyLinks: [url] },
    null,
  );
  expect(sources.map((r) => r.start)).toEqual([
    text.indexOf(url),
    text.lastIndexOf(url),
  ]);
  expect(
    sources.every((row) => row.role === "linked" && !row.firstCitation),
  ).toBe(true);
});

test("Markdown wrappers are excluded from links, preserving balanced parentheses and exact spans on replay", () => {
  const docs =
    "https://docs.github.com/en/pages/what-is-github-pages?ref=insys.fr&utm_source=openai";
  const zinc = "https://en.wikipedia.org/wiki/Zinc_(disambiguation)";
  const nested = "https://example.org/api/outer(inner(value))?mode=1";
  const text =
    "📚 ([docs.github.com](" +
    docs +
    ")). [Zinc](" +
    zinc +
    ") (" +
    nested +
    "). [Zinc](" +
    zinc +
    ")";
  const links = bodyLinks(text);
  expect(links).toEqual([docs, zinc, nested]);
  for (const saved of [links, [docs + ")", zinc + ")", nested + ")"]]) {
    const { sources } = extractSources(
      { ...empty, text, bodyLinks: saved },
      null,
    );
    expect(sources.map((s) => s.originalUrl)).toEqual([
      docs,
      zinc,
      nested,
      zinc,
    ]);
    expect(sources.map((s) => text.slice(s.start!, s.end!))).toEqual([
      docs,
      zinc,
      nested,
      zinc,
    ]);
    expect(sources.every((s) => s.role === "linked" && !s.firstCitation)).toBe(
      true,
    );
  }
});

test("unknown redirect parameters are content and invalid links are discarded", () => {
  const external =
    "https://store.example/url?url=https://other.example/product";
  const parameters =
    "https://store.example/x?q=a%20b&SKU=1&utm_campaign=qc&sku=2";
  const { sources } = extractSources(
    {
      ...empty,
      bodyLinks: [
        external,
        parameters,
        "http://user@private.invalid/a",
        "javascript:alert(1)",
        "//internal",
      ],
    },
    null,
  );
  expect(sources.map((s) => s.page)).toEqual([
    external,
    "https://store.example/x?q=a%20b&SKU=1&sku=2",
  ]);
});
