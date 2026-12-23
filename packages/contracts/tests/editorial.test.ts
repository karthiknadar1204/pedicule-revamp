import { expect, test } from "bun:test";
import { prepareRevision } from "../src/article-plan";
import { verifyArticle } from "../src/editorial-checks";
import { articleBody, writingTask } from "../src/writing";

const site = "https://ink.example/";
const canonical = site + "cards";
const guide = "https://print.example/typography";
const pricing = site + "pricing";
const now = new Date().toISOString();
const article = articleBody.parse({
  title: "Prepare a business card for print",
  description:
    "Set the size of a business card and compare printed samples to make sure the contact details are legible.",
  slug: "prepare-business-cards",
  introduction:
    "A business card has room for a name and a few contact details. Start with a plain layout. Print the card at its final size before choosing a typeface or adding a logo.",
  sections: [
    {
      heading: "Start with a name and contact details",
      paragraphs: [
        "Ink supports business card templates. Choose a layout with enough room for the longest name on the team. Place the business name below it and type the phone number on a separate line. Leave room for the trim along each edge.",
      ],
      factIds: [1, 2, 3],
      linkIds: [1],
    },
    {
      heading: "Check the printed result",
      paragraphs: [
        "Print a sample for a colleague. Ask them to read the number aloud without looking at the screen. Compare their reading with the digits in the design. If they pause over the area code, try a wider typeface and check a new copy.",
        "Look at the printed card again in daylight. When dark ink blends into the paper, try a lighter stock and repeat the test.",
      ],
      factIds: [4, 5],
      linkIds: [],
    },
  ],
});

function input(): Parameters<typeof verifyArticle>[0] {
  const task = writingTask.parse({
    baseRevision: 0,
    company: "Ink",
    description: "A print design tool",
    language: "en",
    plan: {
      format: "Page improvement",
      intent: "How to design a legible business card",
      sections: article.sections.map((s) => s.heading),
      contribution: "Check the contact details by reading a number aloud.",
    },
    brief: {
      id: crypto.randomUUID(),
      workspaceId: crypto.randomUUID(),
      projectId: crypto.randomUUID(),
      country: "US",
      createdAt: now,
      from: "2026-11-01",
      to: "2026-11-30",
      timeZone: "UTC",
      policy: {
        grantId: crypto.randomUUID(),
        authorizedBy: "Owner",
        authorizedAt: now,
        repository: "ink/site",
        repositoryId: 1,
        branch: "main",
        sha: "abc",
        permission: "briefs_only",
        version: 1,
      },
      topic: {
        id: "cards",
        title: "Business card design",
        action: "improve",
        reason: "Missing workflow",
        nextStep: "Show how to check the printed number",
        questions: [],
        keywords: [],
        pages: [],
        sources: [],
        search: [],
        score: 40,
        factors: [],
      },
      context: {
        country: "US",
        domain: "ink.example",
        rating: null,
        crawledAt: now,
        pages: 2,
        researchedAt: now,
        searchThrough: null,
        questionCount: 0,
        keywordCount: 0,
      },
      audience: ["Shop owners"],
      destination: canonical,
      outline: [],
      internalLinks: [{ title: "Printing", url: site + "printing" }],
      recentGuides: [],
      measurement: "Track visibility",
      estimatedCostMicros: 0,
      research: {
        status: "ready",
        createdAt: now,
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
        reasons: [],
        issues: [],
        contribution: "Read a number aloud.",
        sources: [canonical, pricing, guide].map((url) => ({
          url,
          finalUrl: url,
          kind: url === guide ? "search" : "owned",
          title: "Design",
          position: null,
          retrievedAt: now,
          error: null,
        })),
        facts: [
          {
            kind: "capability",
            url: canonical,
            quote:
              "Ink supports business card templates and custom paper sizes.",
          },
          {
            kind: "step",
            url: canonical,
            quote: "Choose a business card layout and fill in your name.",
          },
          {
            kind: "price",
            url: pricing,
            quote: "The Pro plan costs $10 per month.",
          },
          {
            kind: "guidance",
            url: guide,
            quote: "Print a physical sample and inspect the letter forms.",
          },
          {
            kind: "guidance",
            url: guide,
            quote: "Use contrasting paper and ink to make type legible.",
          },
        ],
      },
    },
  });
  const draft = prepareRevision(task, article, "agent", null)!;
  return {
    task,
    article: draft.article,
    others: [],
    pages: [],
    canonical,
    invalidUrls: [],
  };
}

test("valid emphasis, product facts and matching official prices survive verification", () => {
  const draft = input();
  draft.article.sections[0]!.paragraphs[0] += " Ink Pro costs $10 per month.";
  draft.article.sections[1]!.paragraphs[0] =
    "**" + draft.article.sections[1]!.paragraphs[0] + "**";
  expect(verifyArticle(draft)).toEqual({
    article: draft.article,
    passes: [[]],
  });
});

test("repairs remove only unsupported claims and recheck the edited draft", () => {
  const draft = input();
  const paragraph = draft.article.sections[0]!;
  paragraph.paragraphs[0] +=
    " Ink supports holographic printing. Ink Pro costs $10 per year. The design increases sales by 40%.";
  const before = structuredClone(draft);
  const result = verifyArticle(draft);
  expect(draft).toEqual(before);
  expect(result.article).toEqual(article);
  expect(result.passes).toHaveLength(2);
  expect(result.passes[0]?.join(" ")).toMatch(/product claim.*price.*figure/);
  expect(result.passes.at(-1)).toEqual([]);
});

test("failed URLs are removed only if the remaining citations still satisfy the checks", () => {
  const draft = input();
  draft.invalidUrls = [pricing, site + "printing"];
  const result = verifyArticle(draft);
  expect(result.passes[0]?.join(" ")).toMatch(
    /unavailable source.*internal link/,
  );
  expect(result.article.sections[0]).toMatchObject({
    factIds: [1, 2],
    linkIds: [],
  });
  expect(result.passes.at(-1)).toEqual([]);
  draft.invalidUrls = [guide];
  expect(verifyArticle(draft).passes.at(-1)?.join(" ")).toContain(
    "unavailable source",
  );
});

test("a third-party feature and expired research block the article", () => {
  const draft = input();
  const sheet = draft.task.brief.research!;
  sheet.facts[3]!.kind = "capability";
  expect(verifyArticle(draft).passes.at(-1)?.join(" ")).toContain(
    "another provider",
  );
  sheet.expiresAt = new Date(0).toISOString();
  expect(verifyArticle(draft).passes.at(-1)?.join(" ")).toContain("Refresh");
});

test("unverified ownership and ambiguous plan prices cannot supply first-party evidence", () => {
  const draft = input();
  draft.article.sections[0]!.paragraphs[0] += " Ink costs $10 per month.";
  expect(verifyArticle(draft).article).toEqual(article);
  draft.task.brief.research!.sources[0]!.finalUrl = guide;
  const result = verifyArticle(draft);
  expect(result.passes[0]?.join(" ")).toContain("unavailable source");
  expect(result.passes.at(-1)?.join(" ")).toContain("Cite facts");
});

test("supported comparisons identify the cited vendor without assigning its features to the site", () => {
  const draft = input();
  draft.task.brief.topic.action = "create";
  draft.task.brief.destination = null;
  draft.canonical = site + "blog/" + article.slug;
  draft.task.brief.research!.facts.push({
    kind: "capability",
    url: guide,
    quote: "Print supports engraving as well as raised lettering.",
  });
  const section = draft.article.sections[1]!;
  section.factIds.push(6);
  section.paragraphs[0] += " Print supports engraving.";
  expect(verifyArticle(draft).passes).toEqual([[]]);
  section.paragraphs[0] += " Ink supports engraving.";
  const result = verifyArticle(draft);
  expect(result.article.sections[1]?.paragraphs[0]).toEndWith(
    "Print supports engraving.",
  );
  expect(result.passes).toHaveLength(2);
});

test("a rejected research quote stays blocked and broad rewrites are never applied", () => {
  const draft = input();
  const quote = "Start with a plain layout.";
  draft.task.brief.research!.issues.push({
    kind: "conflict",
    quote,
    url: guide,
    reason: "Sources disagree",
  });
  expect(verifyArticle(draft).passes.at(-1)?.join(" ")).toContain(
    "rejected during research",
  );
  draft.article.sections[1]!.paragraphs.push(
    "Ink includes " +
      "unlimited video conversion and processing ".repeat(10) +
      ".",
  );
  const result = verifyArticle(draft);
  expect(result.article).toEqual(draft.article);
  expect(result.passes.at(-1)?.join(" ")).toContain("product claim");
});

test("duplicate paragraphs are removed while similar articles, repeated openings and copied passages remain blocked", () => {
  const draft = input();
  const section = draft.article.sections[1]!;
  section.paragraphs.push(section.paragraphs[1]!);
  const result = verifyArticle(draft);
  expect(result.article).toEqual(article);
  expect(result.passes.at(-1)).toEqual([]);
  draft.others = [article];
  draft.pages = [
    {
      url: guide,
      title: "Print typography",
      text: section.paragraphs[0]!.toUpperCase(),
    },
  ];
  draft.task.brief.recentGuides = [
    {
      url: site + "older",
      title: "Older guide",
      opening: article.introduction,
      headings: [],
    },
  ];
  const failed = verifyArticle(draft);
  expect(failed.passes).toHaveLength(2);
  expect(failed.passes.at(-1)?.join(" ")).toMatch(
    /another article.*recent guide.*copied/,
  );
});

test("new articles must use an unoccupied address on the verified site", () => {
  const draft = input();
  draft.task.brief.topic.action = "create";
  draft.task.brief.destination = null;
  draft.canonical = site + "blog/" + article.slug;
  expect(verifyArticle(draft).passes).toEqual([[]]);
  draft.pages = [
    { url: draft.canonical, title: "Other guide", text: "Other content" },
  ];
  expect(verifyArticle(draft).passes.at(-1)?.join(" ")).toContain(
    "already uses",
  );
  draft.canonical = "https://another.example/" + article.slug;
  expect(verifyArticle(draft).passes.at(-1)?.join(" ")).toContain("canonical");
});

test("unrelated copy, missing original guidance and unsafe markup never become eligible", () => {
  const draft = input();
  draft.task.brief.topic.title = "Poster delivery";
  draft.article.title = "Ordering shipping supplies";
  for (const section of draft.article.sections)
    section.paragraphs = section.paragraphs.map((p) =>
      p.replace(/\b(?:if|when)\b/gi, "As"),
    );
  draft.article.introduction = draft.article.introduction.replace(
    "before",
    "while",
  );
  expect(verifyArticle(draft).passes.at(-1)?.join(" ")).toMatch(
    /title.*question.*example/,
  );
  for (const markup of [
    "import data from 'other-file'",
    "export default App",
    "Read [unsafe][link]",
    "Broken **emphasis",
    "{run()}",
    "<Component />",
  ]) {
    const unsafe = input();
    unsafe.article.introduction = markup + " " + article.introduction;
    expect(verifyArticle(unsafe).passes.at(-1)?.join(" ")).toMatch(
      /MDX|markup|italic/,
    );
  }
});
