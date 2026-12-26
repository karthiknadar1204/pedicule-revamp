import { expect, test } from "bun:test";
import type { ArticlePlan, EvidenceSheet } from "@repo/contracts";
import { pageSource, siteContext } from "../src/article-evidence-sources";
import { formatArticle } from "../src/article-writer-text";
import {
  editorialChecks,
  editorialSignature,
  editorialScore,
  synchronizeArticle,
} from "../src/editorial-checks";
import {
  editorialNumbers,
  editorialUnits,
  numberSupported,
} from "../src/editorial-check-numbers";
import type { EditorialContext } from "../src/editorial-context";
import { inventory, url } from "./inventory-fixture";

const keyword = "lesson length";
const title = "Lesson length for adults studying after work";
const introduction =
  "Choose a lesson length that fits your schedule and concentration after work.";
const practice =
  "Listen to the pronunciation of a single phrase before trying it at conversational speed. Record yourself and compare your consonant sounds to the example from your teacher.";
const sourceText =
  "Learners can practice speaking by repeating a short expression from the lesson and comparing their own recording against a sample spoken slowly by a teacher.";
function context(): EditorialContext {
  const input: EditorialContext["input"] = {
    runId: "language",
    keyword,
    intent: "informational",
    profile: {
      name: "School",
      domain: new URL(url).hostname,
      url,
      about: "Speaking classes.",
      details: "",
      categories: [],
      tags: [],
      market: "US",
      language: "en",
      blockedTopics: [],
    },
    history: {
      pages: [],
      topics: [],
      approved: [],
      tracked: [],
      rejected: [],
      search: [],
    },
    pages: inventory().pages,
    market: { country: "US", language: "en" },
    now: "2026-12-01T00:00:00Z",
    requireSources: true,
    minFacts: 1,
    target: null,
    instructions: "",
    style: "",
    tone: "",
    ownerFacts: [],
    internalLinks: true,
    colors: [],
    prior: [],
    crossSite: [],
    disabledBlocks: [],
    disabledArchetypes: [],
    latinSlugs: false,
    cachedSheet: null,
  };
  const sources = ["school", "college"].map((host, i) =>
    pageSource(
      {
        url: "https://" + host + ".edu/costs",
        title: host,
        publishedAt: null,
        text: i ? "Evening classes" : sourceText,
        wordCount: 25,
        headings: [],
      },
      "en",
      i + 1,
    ),
  );
  const evidence: EvidenceSheet = {
    keyword,
    intent: input.intent,
    grounding: "serp",
    sources,
    facts: sources.map((s, i) => ({
      id: "f" + (i + 1),
      url: s.url,
      claim: "Tuition",
      quote: i ? "Evening class costs 40 USD" : "Day class costs $20.",
      support: 1,
      kind: "price",
      date: null,
    })),
    site: siteContext(input),
    coverage: [],
    medianWords: 900,
    peopleAlsoAsk: [],
    relatedSearches: [],
    organic: [],
    unread: [],
    retrievedAt: input.now,
  };
  const plan: ArticlePlan = {
    mode: "new",
    targetUrl: null,
    archetype: "tutorial",
    angle: "Study after work",
    intent: [],
    title,
    slug: "lesson-length",
    reader: "Adults",
    description:
      "Compare what you can learn during brief evening lessons, then build a practice schedule around work, commuting and childcare.",
    introduction,
    gain: { type: "example", backedBy: ["f1"], where: "Class length" },
    targetWords: 900,
    sections: ["Class length", "Lesson schedule", "Study practice"].map(
      (heading) => ({
        heading,
        outcome: "Plan lessons",
        format: "text",
        factIds: ["f1"],
      }),
    ),
    faq: [],
    layout: { summary: false, table: false, faq: false },
    reviews: [],
  };
  const article = [
    introduction,
    "The day class costs $20 [f1].",
    ...plan.sections.map(
      (s) => "## " + s.heading + "\n\n" + (practice + "\n\n").repeat(9),
    ),
  ].join("\n\n");
  const draft = {
    ...formatArticle(article, input, evidence, plan),
    cover: null,
    figures: [],
  };
  return {
    draft,
    plan,
    evidence,
    input,
    corpus: [],
    key: "first",
    cacheKey: "profile",
    round: 0,
  };
}
function codes(ctx: EditorialContext) {
  return editorialChecks(ctx)
    .issues.filter((i) => i.severity === "block")
    .map((i) => i.code);
}
test("the actual writer's submission passes structure, numeric and link preflight", () => {
  const ctx = context();
  expect(codes(ctx)).toEqual([]);
  const checked = editorialChecks(ctx);
  expect(
    checked.issues.some(
      (i) => i.code === "keyword_h2" && i.severity === "warning",
    ),
  ).toBe(true);
  expect(editorialScore([])).toBe(100);
  expect(editorialScore([...checked.issues, ...checked.issues])).toBe(
    checked.score,
  );
  ctx.draft.markdown = ctx.draft.markdown.replace(
    introduction,
    practice.repeat(5) + " " + introduction,
  );
  expect(codes(ctx)).toContain("keyword_intro");
  ctx.draft.markdown = ctx.draft.markdown.replace(
    practice,
    (" " + keyword).repeat(25),
  );
  expect(codes(ctx)).toContain("keyword_stuffing");
});
test("localized digits, suffixes, units, currency and versions retain their meaning", () => {
  expect(
    editorialNumbers("٢٠٠٬٠٠٠. €١.٥k. २ million. 18% v2.1.3 1999", "en"),
  ).toEqual(["200000", "€1500", "2000000", "18%", "2.1.3"]);
  expect(numberSupported("$29", "29 pages")).toBe(false);
  expect(numberSupported("$29", "USD 29.00 for admission")).toBe(true);
  expect(numberSupported("5%", "5 per cent")).toBe(true);
  expect(numberSupported("2000000000", "٢ million")).toBe(false);
  expect(numberSupported("150", "1500 applications")).toBe(false);
  expect(editorialNumbers("料金は3円です", "ja")).toEqual(["¥3"]);
  expect(editorialNumbers("`250` H264 2026-11-16 &#123; [f99]", "en")).toEqual(
    [],
  );
});
test("number preflight fixes a uniquely misattributed source while preserving adjacent sentences", () => {
  const ctx = context();
  ctx.draft.markdown = ctx.draft.markdown.replace(
    "day class costs $20",
    "evening class costs $40",
  );
  const fixed = editorialChecks(ctx);
  expect(fixed.fixes[0]).toContain("college.edu");
  expect(fixed.draft.citations.some((c) => c.factIds.includes("f2"))).toBe(
    true,
  );
  ctx.draft.markdown = ctx.draft.markdown.replace(
    "evening class costs $40",
    "day class costs $450",
  );
  const issue = editorialChecks(ctx).issues.find(
    (i) => i.code === "unsupported_number",
  );
  expect(issue?.passage).toContain("$450");
  expect(issue?.factIds).toEqual([]);
  const text =
    "## Intro\n\nThis is an example. This costs $27.\n\n| One | $8 |\n\n~~~\n$300\n~~~";
  const units = editorialUnits(text, "en");
  expect(units.map((u) => u.raw)).toEqual([
    "## Intro",
    "This is an example.",
    "This costs $27.",
    "| One | $8 |",
  ]);
  expect(
    units.every((u) => text.slice(u.start, u.start + u.raw.length) === u.raw),
  ).toBe(true);
});
test("quoted passages are exempt from source overlap, unattributed copies point to their actual section", () => {
  const ctx = context();
  ctx.draft.markdown = ctx.draft.markdown.replace(practice, `“${sourceText}”`);
  expect(codes(ctx)).not.toContain("source_overlap");
  ctx.draft.markdown = ctx.draft.markdown.replace(
    `“${sourceText}”`,
    sourceText,
  );
  expect(
    editorialChecks(ctx).issues.find((i) => i.code === "source_overlap")
      ?.passage,
  ).toBe("## Class length");
});
test("local reuse is identified by title and cross-project reports never expose another title or excerpt", () => {
  const ctx = context();
  const other = {
    title: "Private article",
    markdown: ctx.draft.markdown,
    keyword,
    slug: "other",
  };
  ctx.corpus = [other];
  const here = editorialChecks(ctx);
  expect(
    here.issues.find((i) => i.code === "opening_overlap")?.message,
  ).toContain(other.title);
  ctx.corpus = [];
  const signature = editorialSignature(
    { ...ctx.plan, title: other.title },
    ctx.draft,
    keyword,
  );
  expect(JSON.stringify(signature)).not.toContain("lesson");
  ctx.input.crossSite = [signature];
  const away = editorialChecks(ctx);
  expect(away.issues.map((i) => i.code)).toEqual(
    expect.arrayContaining([
      "opening_overlap",
      "heading_overlap",
      "phrase_overlap",
    ]),
  );
  expect(JSON.stringify(away.issues)).not.toContain(other.title);
  expect(JSON.stringify(away.issues)).not.toContain(introduction.slice(0, 36));
});
test("shared phrases require at least half the corpus and four distinct runs", () => {
  const ctx = context();
  const phrases = [
    "turn left near that entrance",
    "select another short example before",
    "add further examples as needed",
    "use plain words where possible",
  ];
  ctx.draft.markdown += "\n\n" + phrases.join(" here ");
  ctx.corpus = Array.from({ length: 8 }, (_, i) => ({
    keyword,
    title: "Study " + i,
    slug: String(i),
    markdown: i < 4 ? phrases.join(" there ") : "Unrelated text",
  }));
  expect(codes(ctx)).toContain("phrase_overlap");
  ctx.draft.markdown = ctx.draft.markdown.replace(phrases[3]!, "");
  expect(codes(ctx)).not.toContain("phrase_overlap");
});
test("missing related links receive a fallback only after repair and the best available anchor is linked once", () => {
  const ctx = context();
  const page = {
    n: 1,
    url: url + "guides/speaking",
    title: "Consonant sounds",
    snippet: "Spoken exercises",
    why: "Related",
    says: [],
  };
  ctx.evidence.site.pages = [page];
  const linked = editorialChecks(ctx);
  expect(linked.draft.markdown.split("](" + page.url + ")").length).toBe(2);
  expect(linked.draft.markdown).toContain("[consonant sounds]");
  expect(synchronizeArticle({ ...ctx, draft: linked.draft })).toEqual(
    linked.draft,
  );
  page.title = "Speech exercises";
  expect(codes(ctx)).toContain("internal_link");
  ctx.round = 2;
  expect(editorialChecks(ctx).draft.markdown).toContain(
    "[Speech exercises](" + page.url + ")",
  );
  page.url = url + "blog";
  expect(codes(ctx)).not.toContain("internal_link");
});
test("reject unsafe prose, placeholders, prohibited topics, invalid layout and duplicate metadata without matching code", () => {
  const ctx = context();
  ctx.draft.markdown +=
    "\n\n```html\n<script>danger</script>\n```\n\n**Useful words**";
  expect(codes(ctx)).toEqual([]);
  ctx.draft.markdown +=
    "\n\n**open\n\n[missing](javascript:foo) [f99] lorem ipsum\n\nIn this article we delve into prohibited matters.";
  ctx.input.profile.blockedTopics = ["prohibited matters"];
  ctx.input.ownerFacts = ["Every student receives monthly tuition rebates"];
  ctx.plan.archetype = "reference";
  ctx.plan.layout = { summary: true, table: true, faq: true };
  ctx.input.prior = [{ title, slug: ctx.plan.slug, headings: [] }];
  expect(codes(ctx)).toEqual(
    expect.arrayContaining([
      "unsafe_markup",
      "invalid_link",
      "placeholder",
      "generated_phrase",
      "prohibited_claim",
      "owner_evidence",
      "layout_summary",
      "layout_table",
      "duplicate_title",
      "duplicate_slug",
    ]),
  );
});
test("canonical page links allow only known aliases and internal paths, excluding code and third-party URLs", () => {
  const ctx = context();
  const page = url + "resources/classes";
  ctx.evidence.site.pages.push({
    n: 1,
    title: "Schools",
    url: page,
    snippet: "Class details",
    why: "Schools",
    says: [],
  });
  ctx.draft.markdown +=
    "\n\n[school](https://www.studio.example.org) [sessions](/resources/classes/?from=study#days) `[inline](/resources/classes)` [external](https://www.school.edu/costs)";
  const result = editorialChecks(ctx);
  expect(result.draft.markdown).toContain(
    "[school](" + url + ") [sessions](" + page + ")",
  );
  expect(result.draft.markdown).toContain("`[inline](/resources/classes)`");
  expect(result.draft.markdown).toContain(
    "[external](https://www.school.edu/costs)",
  );
  expect(
    result.issues
      .filter((i) => i.code === "invalid_link")
      .map((i) => i.passage),
  ).toEqual(["[external](https://www.school.edu/costs)"]);
});
test("link placement never grows after replay or inserts into a heading, code or existing anchor", () => {
  const ctx = context();
  const labels = [
    "our evening",
    "the example",
    "your teacher",
    "spoken lesson",
    "a sample phrase",
    "study practice",
    "their tutor",
  ];
  const more = labels.join(". ");
  ctx.input.pages = labels.map((title, n) => ({
    ...inventory().pages[0]!,
    title,
    url: url + "classes/" + n,
  }));
  ctx.draft.markdown +=
    "\n\n[Other information](" + url + "classes/6)\n\n" + more;
  const first = editorialChecks(ctx).draft;
  expect(
    first.citations.filter(
      (c) => c.insertedAnchor && c.url.startsWith(url + "classes/"),
    ),
  ).toHaveLength(5);
  expect(
    first.citations.filter((c) => c.url.startsWith(url + "classes/")),
  ).toHaveLength(6);
  expect(first.markdown).toContain("## Study practice\n");
  expect(editorialChecks({ ...ctx, draft: first }).draft).toEqual(first);
});
test("table in a tutorial body is allowed after a heading, comparison pages need one before the first section", () => {
  const ctx = context();
  ctx.plan.layout.table = true;
  ctx.draft.markdown += "\n\n| Choice | Cost |\n| --- | --- |\n| Day | $20 |";
  expect(codes(ctx)).not.toContain("layout_table");
  ctx.plan.archetype = "comparison";
  expect(codes(ctx)).toContain("layout_table");
  ctx.input.disabledBlocks = ["comparison_table"];
  expect(codes(ctx)).not.toContain("layout_table");
  expect(codes(ctx)).toContain("disabled_block");
});
