import { expect, test } from "bun:test";
import {
  articleOutline,
  articleSubmission,
  modelTask,
  type ArticlePlan,
  type ArticleReview,
  type EvidenceSheet,
} from "@repo/contracts";
import { checkSubmission, submittedBody } from "../src/article-writer-intake";
import { draftOutline } from "../src/article-input";
import { type ArticleInput, ArticlePark } from "../src/article-runtime";
import {
  articleLayout,
  articleMetadata,
  articleSlug,
  outlineIssues,
  outlineSignature,
  outlineSupport,
  reviewQuestions,
  reviewScores,
  selectQuestions,
  sharedTopics,
} from "../src/article-writer-plan";
import { articleRequest, formatArticle } from "../src/article-writer-text";
import {
  articlePalette,
  figuresFor,
  illustrationLayer,
  renderCover,
} from "../src/article-writer-art";
import { inventory, url, profile } from "./inventory-fixture";

const phrase = "language courses";
const input: ArticleInput = {
  runId: "spring",
  keyword: phrase,
  intent: "commercial",
  profile: {
    name: profile.name,
    domain: new URL(url).hostname,
    url,
    about: profile.short,
    details: profile.long,
    categories: profile.categories,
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
  now: "2026-04-01T00:00:00Z",
  requireSources: true,
  minFacts: 1,
  target: null,
  instructions: "",
  style: "",
  tone: "",
  ownerFacts: [],
  internalLinks: true,
  colors: ["#ffffff", "#206bb8"],
  prior: [],
  crossSite: [],
  disabledBlocks: [],
  disabledArchetypes: [],
  latinSlugs: false,
  cachedSheet: null,
};
const faq = "Which course fits evening shifts?";
const sources = ["academy", "college", "university"].map((name, n) => ({
  n: n + 1,
  url: `https://${name}.edu/classes`,
  host: name + ".edu",
  title: name,
  date: null,
  wordCount: 900,
  type: "guide",
  headings: [],
  shingles: [],
}));
const sheet: EvidenceSheet = {
  keyword: phrase,
  intent: input.intent,
  grounding: "serp",
  sources,
  facts: sources.map((s, i) => ({
    id: "f" + (i + 1),
    claim: "Duration",
    quote: `One class lasts ${(i + 1) * 15} minutes.`,
    kind: "duration",
    support: 1,
    url: s.url,
    date: null,
  })),
  site: {
    name: profile.name,
    about: profile.short,
    url,
    tone: "",
    rivals: [],
    ownerFacts: [],
    queries: [],
    alreadyRanks: null,
    pages: [
      {
        n: 1,
        url: url + "calendar",
        title: "Calendar",
        why: "Meetings",
        snippet: "Evening classes",
        says: [],
      },
    ],
  },
  coverage: [
    { topic: "Duration", sources: 1 },
    { topic: "Enrollment", sources: 2 },
  ],
  medianWords: 900,
  peopleAlsoAsk: [faq],
  relatedSearches: [],
  organic: [],
  unread: [],
  retrievedAt: input.now,
};
const headings = [
  "Compare class lengths",
  "Identify time conflicts",
  "Choose a timeslot",
];
const plan: ArticlePlan = {
  mode: "new",
  targetUrl: null,
  archetype: "comparison",
  angle: "Choose the course that fits your schedule",
  intent: ["Enrollment"],
  title: "Language courses for shift workers",
  slug: "language-courses",
  reader: "shift workers",
  description: "Choose a course",
  introduction: "Check your shifts",
  gain: {
    type: "comparison_table",
    backedBy: ["f1", "f2"],
    where: headings[0]!,
  },
  targetWords: 900,
  sections: headings.map((heading, i) => ({
    heading,
    outcome: "Decide",
    format: "table",
    factIds: [["f1", "f2"], ["S1"], ["f3"]][i]!,
  })),
  faq: [faq],
  layout: { summary: true, table: true, faq: true },
  reviews: [],
};
const text = `# Intro

## Compare class lengths

| Course | Length |
| --- | --- |
| Early | 15 minutes [f1] [f1] |
| Late | 30 minutes [f2] |

## Identify time conflicts

Check the [calendar](${url}calendar) [S1].

## Choose a timeslot

Reserve 45 minutes [3].

## Frequently asked questions

**${faq}**

Ask the school if their 15 minute class runs in the evening [f1].`;

test("coverage, FAQ overlap and article-specific layout follow the measured input", () => {
  expect(sharedTopics(sheet)).toEqual(["Enrollment"]);
  expect(sharedTopics({ ...sheet, sources: sources.slice(0, 2) })).toEqual([
    "Duration",
    "Enrollment",
  ]);
  expect(sharedTopics({ sources: [], coverage: [] })).toEqual([]);
  expect(
    selectQuestions(
      ["Which course fits shifts?", "What about remote work?"],
      [faq],
      "en",
    ),
  ).toEqual(["Which course fits shifts?"]);
  expect(
    selectQuestions(
      ["short", faq, "Question one", "Question two", "Question three"],
      [],
      "en",
    ),
  ).toHaveLength(3);
  expect(articleLayout("spring", "tutorial", [faq], []).table).toBeFalse();
  expect(articleLayout("spring", "comparison", [faq], []).table).toBeTrue();
  expect(
    articleLayout(
      "spring",
      "reference",
      [faq],
      ["comparison_table", "faq", "tldr"],
    ),
  ).toEqual({ summary: false, table: false, faq: false });
});

test("a contribution needs exact supporting evidence in its own section", () => {
  const outline = articleOutline.parse(plan);
  expect(outlineSupport(outline, sheet).issues).toEqual([]);
  expect(
    outlineSupport(
      { ...outline, gain: { ...outline.gain, backedBy: ["f1"] } },
      sheet,
    ),
  ).toMatchObject({
    unsupported: false,
    issues: ["A comparison table needs evidence from two different sources."],
  });
  expect(
    outlineSupport(
      { ...outline, gain: { ...outline.gain, backedBy: ["absent"] } },
      sheet,
    ).unsupported,
  ).toBe(true);
  const elsewhere = {
    ...outline,
    sections: plan.sections.map((s) => ({ ...s, factIds: ["f1"] })),
  };
  expect(outlineSupport(elsewhere, sheet).issues).toHaveLength(1);
  expect(
    outlineSupport({ ...outline, archetype: "data-study" }, sheet).issues,
  ).toHaveLength(1);
  expect(
    outlineSupport(
      { ...outline, gain: { ...outline.gain, backedBy: ["f1", "f1"] } },
      sheet,
    ).issues,
  ).toHaveLength(1);
  expect(outlineSupport(outline, sheet).backing[1]!.quote).toContain(
    "30 minutes",
  );
});

test("unsupported refusals and outline warnings are distinct from rejection of the actual contribution", () => {
  expect(Object.keys(reviewQuestions(false, false, true))).toEqual([
    "cannot_beat",
  ]);
  expect(Object.keys(reviewQuestions(true, false, false))).toEqual([
    "template",
  ]);
  const review: ArticleReview = {
    issues: [],
    scores: {},
    attempt: 1,
    fixes: [],
    unjudged: [],
  };
  expect(
    reviewScores(
      {
        template: { type: "noul", noul: 0.6 },
        cannot_beat: { type: "noul", noul: 0.69 },
      },
      review,
    ),
  ).toEqual({ refused: false, unsupported: false });
  expect(review.issues).toHaveLength(1);
  expect(
    reviewScores(
      {
        real_gain: { type: "noul", noul: 0.4 },
        cannot_beat: { type: "noul", noul: 0.7 },
      },
      review,
    ),
  ).toEqual({ refused: true, unsupported: true });
});

test("metadata repairs include all prior URLs, whole grapheme clusters and editing in place", () => {
  expect(articleSlug("もう一度、勉強しよう！", false)).toBe(
    "もう一度-勉強しよう",
  );
  expect(articleSlug("हिंदी".repeat(50), false)).toBe("हिंदी".repeat(16));
  expect(articleSlug("Crème brûlée", true)).toBe("creme-brulee");
  expect(articleSlug("לימוד", true)).toBe("lymvd");
  const inventory = { slugs: new Set([plan.slug]), titles: ["Other topic"] };
  const fixed = articleMetadata(
    {
      ...plan,
      title: "Classes for shift workers",
      description: "Look closer ".repeat(20),
    },
    input,
    inventory,
  );
  expect(fixed.title).toStartWith("Language courses");
  expect(fixed.description.length).toBeLessThanOrEqual(158);
  expect(fixed.slug).toBe(plan.slug + "-2026");
  inventory.slugs.add(fixed.slug);
  expect(articleMetadata(plan, input, inventory).errors).toHaveLength(1);
  expect(
    articleMetadata(plan, { ...input, target: url + "existing" }, inventory)
      .slug,
  ).toBe("existing");
});

test("only digest comparisons cross projects, recent local outlines extend beyond eight entries", () => {
  const digest = outlineSignature(plan.title, headings, phrase);
  expect(JSON.stringify(digest)).not.toContain("shift");
  const entry = { title: plan.title, slug: "sample", headings };
  const unrelated = outlineSignature(
    "Prehistoric settlements",
    ["Research design"],
    phrase,
  );
  const crossSite = [...Array.from({ length: 8 }, () => unrelated), digest];
  expect(outlineIssues(plan, { ...input, crossSite })).toHaveLength(0);
  expect(
    outlineIssues(plan, { ...input, crossSite: crossSite.slice(1) }),
  ).toHaveLength(2);
  const prior = [
    ...Array.from({ length: 8 }, () => ({ ...entry, headings: [] })),
    entry,
  ];
  expect(outlineIssues(plan, { ...input, prior })).toHaveLength(1);
  const selection = {
    suggestedTitle: "When to enroll for spring classes",
    rationale: "Readers asked about the enrollment deadline.",
    cluster: "Registration",
  };
  const request = articleRequest(
    { ...input, crossSite, selection },
    sheet,
    plan,
  );
  expect(request.state.selection).toEqual(selection);
  expect(request.state.searchIntent).toBe(input.intent);
  expect(JSON.stringify(modelTask.parse(request))).not.toContain(digest[0]!);
  expect(request.state.existingPage).toBeNull();
  expect(
    articleRequest({ ...input, target: url }, sheet, plan).state.existingPage!
      .text,
  ).toBe(input.pages[0]!.text);
  expect(() =>
    articleRequest({ ...input, target: url + "missing" }, sheet, plan),
  ).toThrow(ArticlePark);
});

test("body and FAQ link citations belong to the right section with no duplicate links or stale markers", () => {
  const result = formatArticle(text, input, sheet, plan);
  expect(result.faq).toHaveLength(1);
  expect(result.faq[0]!.answer).toContain(sources[0]!.url);
  expect(result.markdown).toContain(result.faq[0]!.answer);
  expect(result.markdown).not.toMatch(/\[[Sf]?\d+\]/);
  expect(result.markdown.split(sources[0]!.url)).toHaveLength(3);
  expect(result.markdown.split(url + "calendar")).toHaveLength(2);
  expect(result.citations.map((c) => [c.section, c.factIds])).toContainEqual([
    headings[1]!,
    ["S1"],
  ]);
  expect(result.citations.map((c) => [c.section, c.factIds])).toContainEqual([
    faq,
    ["f1"],
  ]);
  expect(result.markdown).toContain("[**Studio**]");
  expect(result.warnings).toEqual([]);
});

test("links follow the project preference and real inventory, editorial text cannot inject HTML or arbitrary URLs", () => {
  const raw = text.replace(
    "Reserve",
    `<b>Reserve</b> [other](${url}absent) [offsite](https://unknown.example/) [unsafe](javascript:run()) [home](${url}) [f999]`,
  );
  const result = formatArticle(raw, input, sheet, plan);
  expect(result.markdown).not.toMatch(
    /<b>|unknown\.example|absent|javascript:|\[f999\]|\[\*\*Studio/,
  );
  expect(result.markdown).toContain("[home](" + url + ")");
  const disabled = formatArticle(
    text,
    { ...input, internalLinks: false },
    sheet,
    plan,
  );
  expect(disabled.markdown).not.toContain(url);
  expect(
    formatArticle(text, { ...input, disabledBlocks: ["cta"] }, sheet, plan)
      .markdown,
  ).not.toContain("[**Studio**]");
  expect(() =>
    formatArticle("## Draft\nUnverified", input, sheet, plan),
  ).toThrow(ArticlePark);
});

const palette = articlePalette(input.runId, input.colors, []);
test("covers rotate recent colors, remove active content and use a reproducible fallback after illustration failure", () => {
  expect(palette.base).toBe("#ffffff");
  const next = articlePalette(input.runId, [], []);
  expect(articlePalette(input.runId, [], [next.accent]).accent).not.toBe(
    next.accent,
  );
  expect(
    illustrationLayer(
      '<svg><path d="M 0 0" onclick="abc()" style="filter:url(x)" fill="url(x)"/></svg>',
    ),
  ).toBe('<path d="M 0 0"/>');
  const cover = renderCover(
    "<svg><script>alert(1)</script></svg>",
    "A & B <test>",
    palette,
  );
  expect(cover).toEqual(renderCover("", "A & B <test>", palette));
  expect(cover.kind).toBe("fallback");
  expect(cover.svg).toContain("A &amp; B &lt;test&gt;");
  expect(
    renderCover(
      '<svg><rect width="200" height="300"/></svg>',
      plan.title,
      palette,
    ).kind,
  ).toBe("cover");
});

test("chart values must survive in cited quotes and the final article, and removed sections lose their figure", () => {
  const draft = formatArticle(text, input, sheet, plan);
  const bar = {
    section: 1,
    kind: "chart",
    alt: "Time needed for both courses",
    caption: "Length in minutes",
    factIds: ["f1", "f2"],
    bars: [
      { label: "Early", value: "15" },
      { label: "Late", value: "30" },
    ],
  };
  const diagram = {
    section: 2,
    kind: "diagram",
    alt: "Calendar and evening availability",
    caption: "Choose a date",
    factIds: ["S1"],
    svg: '<svg viewBox="0 0 1200 600"><path d="M0 0L80 80"/><text x="2">Evening</text></svg>',
  };
  const figures = JSON.stringify({ figures: [bar, diagram] });
  expect(
    figuresFor(figures, draft, plan, sheet, palette).map((f) => f.heading),
  ).toEqual(headings.slice(0, 2));
  expect(
    figuresFor(figures.replace("15", "55"), draft, plan, sheet, palette),
  ).toHaveLength(1);
  expect(
    figuresFor(
      figures,
      { ...draft, markdown: draft.markdown.replaceAll("15", "2015") },
      plan,
      sheet,
      palette,
    ),
  ).toHaveLength(1);
  expect(
    figuresFor(
      figures,
      {
        ...draft,
        markdown: draft.markdown.replace("## Identify time conflicts", ""),
      },
      plan,
      sheet,
      palette,
    ),
  ).toHaveLength(1);
  expect(
    figuresFor(figures.replace("Evening", "51%"), draft, plan, sheet, palette),
  ).toHaveLength(1);
});

test("the newest published shape supplies the opening and headings, segmented using its own topic", () => {
  const prior = draftOutline(
    "# Older\n\nA shared opening on a different topic.\n\n## Compare music lessons\n## Evaluate music lessons\n## Start music lessons",
  );
  expect(prior.opening).toBe("A shared opening on a different topic.");
  const evidence = {
    ...input,
    prior: [
      { ...prior, title: "Music", keyword: "music lessons", slug: "music" },
    ],
  };
  const candidate = {
    ...plan,
    sections: plan.sections.map((s, i) => ({
      ...s,
      heading: ["Compare", "Evaluate", "Start"][i] + " " + phrase,
    })),
  };
  expect(outlineIssues(candidate, evidence)).toHaveLength(1);
  expect(articleRequest(input, sheet, plan).state.priceMonth).toBe(
    "April 2026",
  );
});

test("whole-article preflight reports structure, source, FAQ and safety corrections before provider work", () => {
  const body =
    "Evaluate the lesson length. Account for transit and personal commitments. ";
  const article = articleSubmission.parse({
    title: plan.title,
    slug: plan.slug,
    primary_keyword: phrase,
    markdown: [
      "# " + plan.title,
      "Choose language courses around your commitments.",
      ...headings.map(
        (heading, i) =>
          "## " + heading + "\n\n" + body.repeat(32) + "[" + (i + 1) + "]",
      ),
    ].join("\n\n"),
    faq: [
      {
        question: faq,
        answer: "Choose the one that fits before you begin your evening shift.",
      },
    ],
    sources: sources.map((s) => ({ url: s.url })),
  });
  const site = {
    language: "en",
    domain: input.profile.domain,
    intent: input.intent,
    internalLinks: true,
    requireSources: true,
    latinSlugs: false,
    slugs: [],
    titles: [],
    pages: [],
    disabledBlocks: [],
  };
  expect(checkSubmission(article, site)).toEqual([]);
  const invalid = checkSubmission(
    {
      ...article,
      markdown:
        "# Temp\n\n<script>test</script>\n\n[missing](https://invalid.test/)",
      faq: [{ question: "Missing", answer: "yes" }],
    },
    { ...site, slugs: [article.slug], titles: [article.title] },
  );
  expect(invalid.map((i) => i.id)).toEqual(
    expect.arrayContaining([
      "single-h1",
      "sections",
      "word-count-band",
      "sources-linked",
      "links-well-formed",
      "faq-quality",
      "mdx-safe",
      "slug-not-colliding",
      "title-not-near-duplicate",
    ]),
  );
  expect(() =>
    submittedBody(article, { ...sheet, sources: sources.slice(1) }),
  ).toThrow(ArticlePark);
  const reordered = {
    ...sheet,
    sources: sources.map((s, i) => ({ ...s, n: 3 - i })),
  };
  const bodyWithFaq = submittedBody(article, reordered);
  expect(bodyWithFaq.indexOf("[3]")).toBeLessThan(bodyWithFaq.indexOf("[1]"));
  const result = formatArticle(bodyWithFaq, input, reordered, plan);
  expect(result.faq[0]?.question).toBe(faq);
  expect(result.citations[0]?.url).toBe(sources[0]!.url);
});

test("Keep summary blockquotes and cite an internal page inline once while tracking later sections", () => {
  const raw = text.replace(
    "Reserve",
    "> **TL;DR:** Use the [calendar](" + url + "calendar) [S1].\n\nReserve",
  );
  const draft = formatArticle(raw, input, sheet, plan);
  expect(draft.markdown).toContain("> **TL;DR:**");
  expect(draft.markdown.split(url + "calendar")).toHaveLength(2);
  expect(
    draft.citations.filter((c) => c.url === url + "calendar").length,
  ).toBeGreaterThan(1);
});

test("Adjacent supporting references remain separately readable", () => {
  const result = formatArticle(
    text.replace("Reserve", "Compare both [f1][f2]. Reserve"),
    input,
    sheet,
    plan,
  );
  expect(result.markdown).toContain(
    "([academy.edu](https://academy.edu/classes)) ([college.edu](https://college.edu/classes))",
  );
});
