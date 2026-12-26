import { expect, test } from "bun:test";
import { type EvidenceSheet, type ArticlePlan } from "@repo/contracts";
import { articlePalette, figuresFor } from "../src/article-writer-art";

const heading = "Compare editions";
const alt = "A comparison of the changes between editions.";
const url = "https://example.org/editions";
const plan: ArticlePlan = {
  mode: "new",
  targetUrl: null,
  archetype: "comparison",
  angle: "Differences between editions",
  reader: "Student",
  intent: ["Compare"],
  gain: { type: "comparison_table", backedBy: ["f1", "S1"], where: heading },
  title: heading,
  slug: "editions",
  description: alt,
  introduction: "",
  sections: [
    {
      heading,
      outcome: "Choose an edition",
      format: "steps",
      factIds: ["f1", "S1"],
    },
  ],
  faq: [],
  targetWords: 900,
  reviews: [],
  layout: { summary: false, table: false, faq: false },
};
const sheet: EvidenceSheet = {
  keyword: "editions",
  intent: "comparison",
  grounding: "serp",
  sources: [],
  facts: [
    {
      id: "f1",
      url,
      claim: "Earlier edition",
      quote: "Early buyers save 10%.",
      date: null,
      kind: "discount",
      support: 1,
    },
  ],
  site: {
    name: "Publisher",
    url: "https://publisher.example/",
    about: "",
    tone: "",
    ownerFacts: [],
    rivals: [],
    queries: [],
    alreadyRanks: null,
    pages: [
      {
        n: 1,
        url: "https://publisher.example/offers",
        title: "Discounts",
        why: "Pricing",
        snippet: "New edition saves 20%.",
        says: [],
      },
    ],
  },
  coverage: [],
  medianWords: 900,
  peopleAlsoAsk: [],
  relatedSearches: [],
  unread: [],
  organic: [],
  retrievedAt: "2026-01-01T00:00:00Z",
};
const palette = articlePalette("sample", ["#101114", "#049caa"], []);
const draft = {
  markdown:
    "## " + heading + "\nCompare the early 10% offer and the new 20% offer.",
  faqHeading: null,
};
const header = [
  "=== FIGURE",
  "SECTION: 1",
  "FACTS: f1, S1",
  "ALT: " + alt,
  "CAPTION: Compare the offers",
  "",
].join("\n");
const vector =
  '<svg fill="none" stroke="#fff" viewBox="0 0 1200 360"><rect x="40" y="30" width="200" height="100"/><line x1="240" y1="80" x2="300" y2="80"/><text x="140" y="80" fill="#fff" text-anchor="middle" font-size="30px" onclick="x()">Earlier edition</text></svg>';
const legacy = (svg: string) =>
  JSON.stringify({
    figures: [
      {
        kind: "diagram",
        section: 1,
        alt,
        caption: "Compare offers",
        factIds: ["f1", "S1"],
        svg,
      },
    ],
  });
const render = (reply: string) =>
  figuresFor(reply, draft, plan, sheet, palette);

test("literal SVG blocks keep labels, lines, inherited paints and proportions inside the article canvas", () => {
  const block = header + vector;
  const result = render(block + "\n" + block);
  expect(result).toHaveLength(1);
  const figure = result[0]!;
  expect(figure.factIds).toEqual(["f1", "S1"]);
  expect(figure.heading).toBe(heading);
  expect(figure.svg).toContain('viewBox="0 0 1200 360"');
  expect(figure.svg).toContain('<g fill="none" stroke="#fff">');
  expect(figure.svg).toContain('<line x1="240" y1="80" x2="300" y2="80"/>');
  expect(figure.svg).toContain('textLength="172"');
  expect(figure.svg).toContain('font-size="30px" stroke="none"');
  expect(figure.svg).not.toContain("onclick");
  expect(
    render(block.replace("FACTS: f1, S1", "NAME: Offers"))[0]?.factIds,
  ).toEqual(["f1", "S1"]);
});

test("drawing and caption measurements must refer to section evidence and appear in the final article", () => {
  const block = header + vector;
  for (const rejected of [
    block.replace("f1", "f2"),
    block.replace("SECTION: 1", "SECTION: 2"),
    block.replace("1200", "1000"),
    block.replace("360", "710"),
    block.replace("360", "130"),
    block.replace("viewBox", "data-viewBox"),
    block.replace("Earlier edition", ""),
    block.replace("Earlier edition", "90%"),
    block.replace("Compare the offers", "42 votes"),
    block.replace("<line", "<foreignObject/><line"),
  ])
    expect(render(rejected)).toEqual([]);
  const chart =
    header +
    'BARS: [{"label":"Early","value":"10%"},{"label":"Late","value":"20%"}]';
  expect(render(chart)[0]?.kind).toBe("chart");
  expect(render(chart.replace("f1, S1", "f1"))).toEqual([]);
  expect(render(chart.replace("10%", "10"))).toEqual([]);
  expect(
    figuresFor(
      chart,
      { ...draft, markdown: draft.markdown.replace("20%", "more") },
      plan,
      sheet,
      palette,
    ),
  ).toEqual([]);
});

test("legacy diagrams with a structured scene or quoted SVG use the same restricted SVG vocabulary", () => {
  const structured = JSON.stringify({
    viewBox: "0 0 1200 480",
    elements: [
      {
        type: "rect",
        x: 14,
        y: 30,
        width: 200,
        height: 100,
        fill: "url(example)",
      },
      { type: "text", x: 40, y: 84, text: "Early & late", onload: "alert()" },
    ],
  });
  const svg = render(legacy(structured))[0]?.svg;
  expect(svg).toContain("Early &amp; late");
  expect(svg).not.toContain("url(");
  expect(svg).not.toContain("onload");
  const encoded = JSON.stringify({ type: "svg", content: vector }) + "]}";
  expect(render(legacy(encoded))).toHaveLength(1);
  expect(render(legacy(encoded.replace("<line", "<script/><line")))).toEqual(
    [],
  );
  expect(render(legacy(encoded.replace("Earlier edition", "99%")))).toEqual([]);
  expect(render(legacy(structured.replace("rect", "image")))).toEqual([]);
});

test("unreadable scenes rebuild only cited steps and choices from the assigned section", () => {
  const entry = legacy('{"elements":[{"type":"text"}]}');
  const cite = " [editions](" + url + ")";
  const citations = [
    {
      section: heading,
      url,
      title: "Offers",
      factIds: ["f1"],
      internal: false,
    },
  ];
  const markdown =
    "## " +
    heading +
    "\n1. **Choose an edition.**" +
    cite +
    "\n2. **Apply the offer.**" +
    cite +
    "\n3. **Skip this uncited claim.**\n";
  const results = figuresFor(
    entry,
    { ...draft, markdown, citations },
    plan,
    sheet,
    palette,
  );
  expect(results[0]?.factIds).toEqual(["f1"]);
  expect(results[0]?.svg).toContain("Apply the offer.");
  expect(results[0]?.svg).not.toContain("Skip this uncited claim.");
  expect(
    figuresFor(entry, { ...draft, markdown }, plan, sheet, palette),
  ).toEqual([]);
  const table =
    "## " +
    heading +
    "\n| Edition | Offer | Source |\n| First | Early | " +
    cite +
    " |\n| Second | Later | " +
    cite +
    " |";
  const figure = figuresFor(
    entry,
    { ...draft, markdown: table, citations },
    plan,
    sheet,
    palette,
  )[0];
  expect(figure?.svg).toContain("First");
  expect(figure?.svg).toContain("Later");
  expect(
    figuresFor(
      entry,
      { ...draft, markdown: table.replace("Later", "20%"), citations },
      plan,
      sheet,
      palette,
    ),
  ).toEqual([]);
});
