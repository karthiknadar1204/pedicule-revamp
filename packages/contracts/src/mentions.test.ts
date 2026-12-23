import { expect, test } from "bun:test";
import {
  extractMentions,
  mention,
  mentionReview,
  type MentionEntity,
} from "./mentions";

function entity(name: string): MentionEntity {
  return { name, aliases: [], exclusions: [] };
}

const pages = {
  ...entity("GitHub Pages"),
  aliases: ["Pages", "GitHub Pages"],
  domains: ["pages.github.com"],
};
const github = { ...entity("GitHub"), domains: ["github.com"] };
const netlify = entity("Netlify");

test("the retained GitHub Pages response separates overlapping aliases, common words and prose prominence", () => {
  const text =
    "GitHub Pages is a service that lets you publish your website directly from a GitHub repository for free.";
  const entities = [github, pages, entity("Website")];
  const hits = extractMentions(text, entities);
  expect(hits.map((h) => h.quote)).toEqual([
    "GitHub Pages",
    "website",
    "GitHub",
  ]);
  expect(hits.map((h) => h.order)).toEqual([1, null, 2]);
  expect(hits[1]).toMatchObject({ review: "common_word", prominence: null });
  expect(hits[2]!.prominence).toBe(text.lastIndexOf("GitHub") / text.length);
  for (const hit of hits) {
    expect(mention.parse(hit)).toEqual(hit);
    expect(hit.quote).toBe(text.slice(hit.start, hit.end));
    expect(hit).toMatchObject({
      rank: null,
      topThree: null,
      recommended: null,
    });
  }
  const { name, start, end } = hits[1]!;
  const accept = mentionReview.parse({ name, start, end, accept: true });
  const revised = extractMentions(text, entities, [accept]);
  expect(revised.map((h) => h.order)).toEqual([1, 2, 3]);
  expect(hits[1]!.review).toBe("common_word");
  expect(
    extractMentions(text, entities, [{ ...accept, accept: false }]).map(
      (h) => h.name,
    ),
  ).toEqual(["GitHub Pages", "GitHub"]);
});

test("Unicode case, combining marks and Markdown preserve original UTF-16 span boundaries", () => {
  const text =
    "🚀 **CAFE\u0301**   Studio, Ｎｅｔｌｉｆｙ, Straße, ﬃ, Café–Studio and NetlifyPlus.";
  const hits = extractMentions(text, [
    entity("Café Studio"),
    netlify,
    entity("STRASSE"),
    entity("ffi"),
  ]);
  expect(hits.map((h) => h.quote)).toEqual([
    "CAFE\u0301**   Studio",
    "Ｎｅｔｌｉｆｙ",
    "Straße",
    "ﬃ",
    "Café–Studio",
  ]);
  expect(hits.map((h) => h.order)).toEqual([1, 2, 3, 4, 1]);
  expect(hits[0]!.start).toBe(text.indexOf("C"));
  for (const hit of hits)
    expect(hit.quote).toBe(text.slice(hit.start, hit.end));
});

test("URL paths, email addresses, image metadata and reference definitions give no name credit", () => {
  const text = [
    "https://github.com/Netlify/Pages",
    "www.github.com/",
    '[docs](https://github.com/a "GitHub Pages")',
    "![GitHub Pages](https://pages.github.com/)",
    "netlify@github.com <a title='GitHub'>more</a>",
    "[source]: https://github.com 'Netlify'",
    "```\nNetlify\n```",
    "Visit github.com or pages.github.com. [GitHub Pages](https://pages.github.com/)",
  ].join("\n");
  const hits = extractMentions(text, [github, pages, netlify]);
  expect(hits.map((h) => [h.quote, h.kind, h.order])).toEqual([
    ["github.com", "domain", null],
    ["pages.github.com", "domain", null],
    ["GitHub Pages", "name", 1],
  ]);
});

test("exclusions apply only to their entity and a longer alias takes priority regardless of candidate order", () => {
  const brand = {
    ...entity("Control"),
    aliases: ["Acme Studio", "Acme"],
    exclusions: ["ACME Limited"],
  };
  const text = "Acme Studio, Acme Limited, Acme and Acmeville.";
  const hits = extractMentions(text, [
    entity("Acme"),
    brand,
    entity("Acme Limited"),
  ]);
  expect(hits.map((h) => h.quote)).toEqual([
    "Acme Studio",
    "Acme Limited",
    "Acme",
    "Acme",
  ]);
  expect(hits[0]).toMatchObject({ name: "Control", kind: "alias" });
  expect(hits[2]!.review).toBe("ambiguous");
  expect(hits[3]!.order).toBeNull();
});

test("reviewing one ambiguous alias suppresses the competing claim and recomputes direct recommendations and ranks", () => {
  const entities = [
    { ...entity("Alpha"), aliases: ["Orbit"] },
    { ...entity("Beta"), aliases: ["Orbit"] },
    netlify,
  ];
  const text = "I recommend **Orbit**.\nRanked options:\n1. Orbit\n2. Netlify";
  const initial = extractMentions(text, entities);
  expect(initial).toHaveLength(5);
  for (const hit of initial.slice(0, 4)) {
    expect(hit).toMatchObject({
      review: "ambiguous",
      rank: null,
      order: null,
      recommended: null,
    });
  }
  const accept = initial
    .filter((h) => h.name === "Beta")
    .map(({ name, start, end }) => ({ name, start, end, accept: true }));
  const result = extractMentions(text, entities, accept);
  expect(result.map((h) => h.name)).toEqual(["Beta", "Beta", "Netlify"]);
  expect(result[0]).toMatchObject({
    review: null,
    order: 1,
    rank: null,
    recommended: true,
  });
  expect(result[1]).toMatchObject({
    order: 1,
    rank: 1,
    topThree: true,
    recommended: null,
  });
  expect(result[2]).toMatchObject({
    order: 2,
    rank: 2,
    topThree: true,
    recommended: null,
  });
});

test("only list heads get rank, and a top-three placement is independent of recommendation", () => {
  const text =
    "Netlify is one choice.\nTop four hosts:\n1. **GitHub Pages** — compare Netlify.\n2. [Vercel](https://vercel.com)\n3. RenderHost\n4. Netlify\nI would not recommend GitHub Pages.";
  const hits = extractMentions(text, [
    pages,
    netlify,
    entity("Vercel"),
    entity("RenderHost"),
  ]);
  expect(hits.map((h) => h.rank)).toEqual([null, 1, null, 2, 3, 4, null]);
  expect(hits.map((h) => h.topThree)).toEqual([
    null,
    true,
    null,
    true,
    true,
    false,
    null,
  ]);
  expect(hits.map((h) => h.recommended)).toEqual([
    null,
    null,
    null,
    null,
    null,
    null,
    false,
  ]);
  expect(hits[5]!.order).toBe(1);
});

test("unranked prose, procedures and incomplete numbering have no numbered rank", () => {
  for (const text of [
    "Netlify, then GitHub Pages.",
    "1. Netlify supports redirects.\n2. GitHub Pages supports static files.",
    "1. Install Netlify.\n2. Open GitHub Pages.",
    "Top hosting services:\n2. Netlify\n3. GitHub Pages",
    "1. Netlify\n1. GitHub Pages",
    "These are in no particular order:\n1. Netlify\n2. GitHub Pages",
    "Not a ranking:\n1. Netlify\n2. GitHub Pages",
  ]) {
    const hits = extractMentions(text, [netlify, pages]);
    expect(hits).toHaveLength(2);
    expect(hits.map((h) => h.rank)).toEqual([null, null]);
  }
});

test("owned products preserve evidence and count toward the company once per span", () => {
  const magnify = {
    ...entity("Magnify"),
    domains: ["justanothershittyidea.in"],
  };
  const editor = {
    ...entity("Magnify AI Photo Editor"),
    owner: magnify.name,
    aliases: ["Portrait Studio"],
    exclusions: ["Portrait Studio Ltd"],
  };
  const entities = [magnify, editor, entity("Photoroom")];
  for (const text of [
    "I can't reliably evaluate **Magnify AI Photo Editor at `justanothershittyidea.in`** specifically.",
    "**Magnify AI Photo Editor** on *justanothershittyidea.in* is not a clear choice.",
  ]) {
    const hits = extractMentions(text, entities);
    expect(hits).toHaveLength(2);
    expect(mention.parse(hits[0])).toMatchObject({
      name: "Magnify",
      product: editor.name,
      quote: editor.name,
      order: 1,
      review: null,
    });
    expect(hits[1]).toMatchObject({ kind: "domain", order: null });
  }
  const text =
    "I recommend Portrait Studio.\nTop picks:\n1. Magnify AI Photo Editor\n2. Photoroom\nMagnify or Portrait Studio Ltd?";
  const hits = extractMentions(text, entities);
  expect(hits.map((h) => [h.name, h.rank, h.order])).toEqual([
    ["Magnify", null, 1],
    ["Magnify", 1, 1],
    ["Photoroom", 2, 2],
    ["Magnify", null, 1],
  ]);
  expect(hits[0]).toMatchObject({
    kind: "alias",
    recommended: true,
    product: editor.name,
    quote: "Portrait Studio",
  });
});

test("shared product aliases need review across companies, but never count twice for one owner", () => {
  const company = { ...entity("Northstar"), aliases: ["Northstar Desk"] };
  const product = {
    ...entity("Northstar Desk"),
    owner: company.name,
    aliases: ["Studio", "Cloud"],
  };
  const rival = { ...entity("Rival"), aliases: ["Studio"] };
  const text = "Northstar Desk and Studio with Cloud";
  const entities = [company, product, rival];
  const hits = extractMentions(text, entities);
  expect(hits.map((m) => [m.name, m.review])).toEqual([
    ["Northstar", null],
    ["Northstar", "ambiguous"],
    ["Rival", "ambiguous"],
    ["Northstar", "common_word"],
  ]);
  const { start, end } = hits[1]!;
  const confirmed = extractMentions(text, entities, [
    { name: company.name, start, end, accept: true },
  ]);
  expect(confirmed[1]).toMatchObject({
    name: company.name,
    product: product.name,
    review: null,
    order: 1,
  });
  expect(
    extractMentions(text, entities, [
      { name: product.name, start, end, accept: true },
    ]),
  ).toEqual(confirmed);
});

test("a review selects the rival when it shares a name with an owned product", () => {
  const rival = entity("Studio");
  const product = { ...rival, owner: "Northstar" };
  const review = { name: "Studio", start: 0, end: 6, accept: true };
  expect(extractMentions("Studio", [product, rival], [review])).toMatchObject([
    { name: "Studio", review: null, order: 1 },
  ]);
});
