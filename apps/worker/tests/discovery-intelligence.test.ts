import { expect, test } from "bun:test";
import {
  type Opportunity,
  type TopicDecision,
  crawlPage,
} from "@repo/contracts";
import { nextReview, type ResearchScreen, requestFingerprints } from "@repo/db";
import {
  fitsIntelligenceRequest,
  intelligenceFingerprint,
} from "../src/intelligence";
import { expansionRequest, freshSeeds } from "../src/discovery-seeds";
import {
  groundedChoices,
  completeSupport,
  missingSupport,
  evaluationBatch,
  evaluationPlan,
} from "../src/discovery-intelligence";
const offer = "Convert ticket histories into customer-facing release notes.";
const pages = [
  {
    page: 1,
    url: "https://releases.example/",
    title: "Releases",
    description: undefined,
    text: offer,
    headings: [],
  },
];
const source = crawlPage.parse({
  url: pages[0]!.url,
  title: pages[0]!.title,
  description: null,
  canonical: null,
  language: "en",
  purpose: "product",
  headings: [],
  subject: null,
  links: [],
  fingerprint: "0".repeat(64),
  facts: [],
  text: offer,
});
const topic: Opportunity = {
  id: "ticket history",
  title: "Release notes from tickets",
  action: "defer",
  score: 0,
  nextStep: "",
  reason: "",
  sources: [
    { url: "https://tools.example/notes", title: "Update guide", position: 3 },
  ],
  keywords: [],
  questions: [],
  pages: [],
  search: [],
  factors: [],
};
const review: Parameters<typeof groundedChoices>[2]["decisions"][number] = {
  candidate: 1,
  action: "create",
  page: 1,
  quote: offer,
  fit: 0.95,
  competitorPitch: 0.05,
  evergreen: 0.95,
  intent: "informational",
  audience: "Release managers",
  pillar: "Product operations",
  reason: "Tickets can supply release note content.",
  nextStep: "Demonstrate handling internal ticket data.",
  outline: ["Prepare a ticket", "Remove internal detail"],
  coverageGap: "Privacy review before publishing",
  competitor: "tools.example",
};

test("topic decisions can cite only the observed customer pages and ranking domains", () => {
  const decide = (updates: Partial<typeof review>) =>
    groundedChoices([topic], pages, {
      decisions: [{ ...review, ...updates }],
    })[0];
  expect(decide({})).toMatchObject({
    url: pages[0]?.url,
    quote: offer,
    competitor: "tools.example",
  });
  expect(decide({ page: 2 })).toMatchObject({ url: null, quote: null });
  for (const candidate of [0, -1, 2, 0.5])
    expect(() => decide({ candidate })).toThrow("Unknown or repeated");
  expect(
    decide({
      quote: "An unverified capability.",
      competitor: "unseen.example",
    }),
  ).toMatchObject({ url: null, quote: null, competitor: null });
  expect(() =>
    groundedChoices([topic], pages, { decisions: [review, review] }),
  ).toThrow();
  expect(() => groundedChoices([topic], pages, { decisions: [] })).toThrow();
});

test("all candidates receive a grounded, replayable decision in bounded requests", () => {
  const topics = Array.from({ length: 73 }, (_, i) => ({
    ...topic,
    id: "subject-" + i,
    title: "Workflow " + i,
    relatedSearches: ["release notes changelog"],
    peopleAlsoAsk: ["How do I automate releases?"],
  }));
  const context = {
    topics,
    language: "en",
    country: "US" as const,
    company: "Product",
    pages: [source],
  };
  const choices: TopicDecision[] = [];
  while (choices.length < topics.length) {
    const batch = evaluationBatch(context, {}, choices);
    const { request } = batch;
    expect(request.input.candidates.length).toBeGreaterThan(0);
    expect(request.input.candidates.length).toBeLessThanOrEqual(12);
    expect(request.input.candidates[0]?.related).toContain(
      "release notes changelog",
    );
    expect(request.input.candidates[0]?.questions).toContain(
      "How do I automate releases?",
    );
    expect(fitsIntelligenceRequest(request)).toBe(true);
    const next = evaluationBatch(context, {}, choices);
    expect(next.request.input).toEqual(request.input);
    const decisions = request.input.candidates
      .map(({ candidate }) => ({ ...review, candidate }))
      .reverse();
    expect(request.schema.safeParse({ decisions: [] }).success).toBe(false);
    expect(
      request.schema.safeParse({
        decisions: decisions.map((d) => ({ ...d, fit: 1.1 })),
      }).success,
    ).toBe(false);
    choices.push(
      ...groundedChoices(
        batch.topics,
        request.input.pages,
        request.schema.parse({ decisions }),
      ),
    );
  }
  expect(choices.map((d) => d.id)).toEqual(topics.map((t) => t.id));
  expect(choices.every((d) => d.quote === offer && d.url === source.url)).toBe(
    true,
  );
  expect(choices[0]?.evidence).not.toEqual(choices[72]?.evidence);
});

test("large multilingual evidence yields smaller requests while preserving relevant pages", () => {
  const text = "सॉफ्टवेयर प्रक्रिया ".repeat(900);
  const documents = Array.from({ length: 40 }, (_, i) => ({
    ...source,
    language: "hi",
    text,
    title: "शीर्षक " + i,
    description: text.slice(0, 500),
    headings: Array(6).fill(text.slice(0, 120)) as string[],
    url: source.url + "notes/" + i,
  }));
  const topics = documents.slice(28).map((p) => ({
    ...topic,
    title: p.title,
    id: p.url,
    peopleAlsoAsk: Array.from({ length: 4 }, (_, i) => text.slice(0, 211) + i),
    relatedSearches: Array.from(
      { length: 4 },
      (_, i) => text.slice(0, 130) + i,
    ),
    pages: [{ title: p.title, url: p.url, evidence: text.slice(0, 420) }],
  }));
  const context = {
    company: "प्रकाशन",
    country: "IN" as const,
    language: "hi",
    topics,
    pages: documents,
  };
  const { request, topics: included } = evaluationBatch(context, {}, []);
  expect(fitsIntelligenceRequest(request)).toBe(true);
  expect(included.length).toBeGreaterThan(0);
  expect(included.length).toBeLessThan(topics.length);
  const urls = request.input.pages.map((p) => p.url);
  for (const item of included) expect(urls).toContain(item.id);
  expect(request.input.language).toBe("hi");
});

test("expansion stays useful in small and competitive markets and considers late decisions", () => {
  const topics = Array.from({ length: 270 }, (_, i) => ({
    ...topic,
    id: "topic" + i,
    title: "Dokumentation " + i,
    keywords: [
      {
        keyword: "Hilfe " + i,
        volume: 480,
        difficulty: 59,
        intent: "informational",
        position: null,
        checkedAt: null,
      },
    ],
  }));
  const context = {
    country: "DE" as const,
    language: "de",
    company: "Fahrzeug",
    pages: [source],
    topics,
    minVolume: 50,
    difficultyCeiling: 20,
    exhaustedSeeds: ["Schwache Themen"],
    measuredSeeds: ["Anleitungen schreiben"],
  };
  const choices = topics.flatMap((t) =>
    groundedChoices([t], pages, { decisions: [review] }),
  );
  const request = expansionRequest(context, {}, choices);
  expect(request.instructions).not.toContain("Move one step earlier");
  const wider = {
    ...context,
    purchaseStage: "suggestions" as const,
    indexedCount: 5,
    focus: "Reparaturen",
    clusters: ["Reparaturen", "Kundenservice"],
  };
  const proposal = expansionRequest(wider, {}, choices);
  expect(proposal.input.focus).toBe(wider.focus);
  expect(proposal.input.clusters).toEqual(wider.clusters);
  expect(proposal.instructions).toContain("one to three words");
  expect(
    freshSeeds(wider, {
      groups: [
        {
          subject: "Reparaturen",
          searches: [
            "Motoröl",
            "Warum läuft der Motor unrund",
            "Motor Kosten?",
          ],
        },
      ],
    }).seeds,
  ).toEqual(["motoröl", "motor kosten"]);
  expect(proposal.instructions).toContain("Move one step earlier");
  expect(
    expansionRequest({ ...wider, indexedCount: 4 }, {}, choices).instructions,
  ).not.toContain("Move one step earlier");
  expect(
    expansionRequest(
      { ...wider, topics: topics.slice(0, 9) },
      {},
      choices.slice(0, 9),
    ).instructions,
  ).not.toContain("Move one step earlier");
  expect(
    expansionRequest({ ...wider, purchaseStage: "overview" }, {}, choices)
      .instructions,
  ).not.toContain("Move one step earlier");
  expect(
    freshSeeds(wider, {
      groups: [
        {
          subject: "Teil",
          searches: Array.from({ length: 15 }, (_, i) => "Buchung " + i),
        },
      ],
    }).seeds,
  ).toHaveLength(10);
  expect(request.input.demand).toMatchObject({
    measured: 270,
    withDemand: 270,
    tooDifficult: 270,
  });
  expect(request.input.language).toBe("de");
  expect(request.input.examples.at(-1)?.subject).toBe("Dokumentation 269");
  expect(request.input.exhausted).toContain("Schwache Themen");
  expect(request.input.investigated).toContain("Anleitungen schreiben");
  expect(fitsIntelligenceRequest(request)).toBe(true);
  const thin = expansionRequest({ ...context, minVolume: 500 }, {}, choices);
  expect(thin.input.demand.withDemand).toBe(0);
  expect(thin.instructions).not.toBe(request.instructions);
});

test("suggestions distribute searches across subjects and exclude exhausted topics, paid variants and brands", () => {
  const context = {
    country: "IN" as const,
    language: "hi",
    company: "Release tool",
    pages: [source],
    topics: [topic],
    measuredSeeds: ["कंप्यूटर मरम्मत"],
    exhaustedSeeds: ["टिकट इतिहास"],
  };
  const result = freshSeeds(context, {
    groups: [
      {
        subject: "उपकरण",
        searches: [
          "सॉफ्टवेयर सुधार",
          "नई सुविधाएँ",
          "टिकट इतिहास संभालना",
          "टिकट इतिहास",
          "site:bad.example",
          "new release tool",
          "notes from tickets release",
        ],
      },
      {
        subject: "खाते",
        searches: [
          "सुरक्षित खाते",
          "मरम्मत-कंप्यूटर",
          "सुधार सॉफ्टवेयर",
          "मरम्मत कंप्यूटर कैसे",
          "अ".repeat(81) + " काम",
        ],
      },
    ],
  });
  expect(result.seeds).toEqual([
    "सॉफ्टवेयर सुधार",
    "सुरक्षित खाते",
    "नई सुविधाएँ",
    "टिकट इतिहास संभालना",
  ]);
  expect(freshSeeds(context, { groups: [] })).toEqual({
    seeds: [],
    seedGroups: {},
  });
  const many = Array.from({ length: 90 }, (_, index) => "खोज " + index);
  expect(
    freshSeeds(context, { groups: [{ subject: "तैयारी", searches: many }] })
      .seeds,
  ).toHaveLength(30);
});

test("discovery receipt identity stays fixed on retries and changes only on a new cycle", () => {
  const fingerprint = (cycle: string | undefined) =>
    intelligenceFingerprint("topic_evaluation", "{}", cycle);
  expect(fingerprint("one")).toEqual(fingerprint("one"));
  expect(fingerprint("one")).not.toEqual(fingerprint("two"));
  expect(fingerprint(undefined)).toEqual(
    requestFingerprints("topic_evaluation\n", "{}"),
  );
});

test("a measurement round reuses only decisions with the same site, profile and search evidence", () => {
  const context = {
    topics: [topic],
    language: "en",
    country: "US" as const,
    company: "Product",
    pages: [source],
  };
  const { siteHash } = evaluationPlan(context, {}, null);
  const choices = groundedChoices([topic], pages, { decisions: [review] });
  const previous = {
    siteHash,
    choices,
    language: "en",
    country: "US",
    ...freshSeeds(context, {
      groups: [
        {
          subject: "Release-Automation",
          searches: ["publish patch notes", "publish release highlights"],
        },
        {
          subject: "Technical writing",
          searches: ["document api changes", "Publish patch notes"],
        },
      ],
    }),
    assessedAt: new Date().toISOString(),
  };
  const newTopic = { ...topic, id: "new", title: "Changes for developers" };
  const plan = evaluationPlan(
    { ...context, topics: [newTopic, topic] },
    {},
    previous,
  );
  expect(plan.choices).toEqual(choices);
  const [added] = groundedChoices([newTopic], pages, { decisions: [review] });
  const reordered = evaluationPlan(
    { ...context, topics: [newTopic, topic] },
    {},
    { ...previous, choices: [...choices, added!] },
  );
  expect(reordered.choices.map((c) => c.id)).toEqual([topic.id, newTopic.id]);
  expect(reordered.ordered.topics).toEqual([topic, newTopic]);
  expect(plan.proposals).toEqual({
    seeds: [
      "publish patch notes",
      "document api changes",
      "publish release highlights",
    ],
    seedGroups: {
      "publish patch notes": "release automation",
      "document api changes": "technical writing",
      "publish release highlights": "release automation",
    },
  });
  expect(
    evaluationPlan({ ...context, pages: [] }, {}, previous).proposals.seeds,
  ).toEqual([]);
  expect(plan.choices[0]?.pitch).toBe(review.competitorPitch);
  const batch = evaluationBatch(plan.ordered, {}, plan.choices);
  expect(batch.topics).toEqual([newTopic]);
  expect(batch.request.input.considered).toEqual([topic.title]);
  expect(
    evaluationPlan(
      { ...context, topics: [{ ...topic, peopleAlsoAsk: ["New question"] }] },
      {},
      previous,
    ).choices,
  ).toHaveLength(0);
  expect(
    evaluationPlan({ ...context, pages: [] }, {}, previous).choices,
  ).toHaveLength(0);
  expect(
    evaluationPlan(context, { positioning: "New" }, previous).choices,
  ).toHaveLength(0);
});

test("specific buyer needs survive a large research history while equivalents and existing articles stay excluded", () => {
  const context = {
    country: "US" as const,
    language: "en",
    company: "Photographer",
    pages: [
      {
        ...source,
        purpose: "article" as const,
        title: "Product Photos White Background: Shoot, Edit or Hire",
      },
    ],
    topics: [
      {
        ...topic,
        title: "Listing image",
        keywords: [
          {
            keyword: "clean listing images",
            volume: null,
            difficulty: null,
            intent: null,
            position: null,
            checkedAt: null,
          },
        ],
      },
    ],
    measuredSeeds: [
      "professional headshots",
      "headshot retouching cost",
      ...Array.from({ length: 180 }, (_, i) => "photo setting " + i),
    ],
    exhaustedSeeds: ["editing"],
  };
  const request = expansionRequest(context, {}, []);
  expect(request.input.investigated).toHaveLength(182);
  const result = freshSeeds(context, {
    groups: [
      {
        subject: "Business portraits",
        searches: [
          "professional headshot price",
          "headshot retouching costs",
          "retouching cost headshot",
          "headshot professional",
          "clean listing images",
          "editing pet photos",
          "white background product photos",
          "price professional headshot",
          "how to edit a professional headshot on a phone",
        ],
      },
    ],
  });
  expect(result.seeds).toEqual([
    "professional headshot price",
    "clean listing images",
    "editing pet photos",
  ]);
});

test("progression limits evaluations by the current rung, available room and cumulative call budgets", () => {
  const screen: ResearchScreen = {
    stage: "suggestions",
    needed: 4,
    visible: 1,
    existing: [],
    destinations: [],
    direct: [],
    batches: 0,
    widerBatches: 0,
    refused: [],
    ceiling: 10,
    demand: {
      measured: 12,
      withDemand: 12,
      tooDifficult: 12,
      strictKept: 0,
      strictDifficult: 12,
    },
  };
  const eligible = (volume: number, difficulty: number) => ({
    ...topic,
    id: "topic-" + volume,
    keywords: [
      {
        keyword: "release history",
        volume,
        difficulty,
        position: null,
        checkedAt: null,
        intent: "informational",
      },
    ],
  });
  const strict = eligible(60, 3);
  const medium = eligible(20, 11);
  const low = eligible(15, 14);
  const candidates = [strict, medium, low];
  const selected = groundedChoices([strict], pages, { decisions: [review] });
  expect(nextReview(screen, candidates, [], 0, 0)).toEqual([strict]);
  expect(nextReview(screen, [medium, low], [], 1, 0)).toEqual([medium]);
  expect(nextReview(screen, [low], [], 2, 0)).toEqual([low]);
  expect(nextReview(screen, [medium, low], selected, 1, 0)).toEqual([]);
  expect(nextReview({ ...screen, needed: 0 }, candidates, [], 0, 0)).toEqual(
    [],
  );
  expect(nextReview({ ...screen, stage: "overview" }, [low], [], 0, 0)).toEqual(
    [],
  );
  expect(
    nextReview({ ...screen, stage: "overview" }, [strict], [], 3, 0),
  ).toEqual([]);
  expect(nextReview(screen, candidates, [], 6, 0)).toEqual([]);
  const wider = { ...screen, stage: "wider" as const };
  expect(nextReview(wider, candidates, [], 6, 0)).toEqual(candidates);
  expect(nextReview(wider, candidates, [], 7, 1)).toEqual([]);
  expect(
    nextReview({ ...wider, stage: "finish" }, candidates, [], 7, 1),
  ).toEqual(candidates);
  expect(
    nextReview({ ...wider, stage: "finish" }, candidates, [], 9, 3),
  ).toEqual([]);
  const request = expansionRequest(
    {
      screen,
      pages: [source],
      topics: [],
      language: "en",
      country: "US",
      company: "Releases",
      indexedCount: 5,
      purchaseStage: "suggestions",
    },
    {},
    [],
  );
  expect(request.input.demand).toMatchObject({
    tooDifficult: 12,
    withDemand: 12,
    measured: 12,
  });
  expect(request.instructions).toContain("Move one step earlier");
});

test("a page-one snapshot retains the exact assessed keyword, scope and customer evidence", () => {
  const metric = {
    keyword: "release notes",
    volume: 120,
    difficulty: 8,
    position: null,
    checkedAt: null,
    intent: "informational",
  };
  const candidate = {
    ...topic,
    keywords: [metric],
    pages: [{ title: source.title!, url: source.url, evidence: offer }],
  };
  const original = {
    topics: [candidate],
    language: "en",
    country: "US" as const,
    company: "Product",
    pages: [source],
  };
  const { siteHash } = evaluationPlan(original, {}, null);
  const choices = groundedChoices([candidate], pages, { decisions: [review] });
  const previous = {
    siteHash,
    choices,
    language: "en",
    country: "US",
    seeds: [],
    assessedAt: new Date().toISOString(),
  };
  const ranked = {
    ...candidate,
    pages: [],
    keywords: [
      { ...metric, position: 21, checkedAt: new Date().toISOString() },
    ],
    sources: [
      { url: "https://example.org/article", title: "Workflow", position: 5 },
    ],
    peopleAlsoAsk: ["How does this work?"],
  };
  const screen: ResearchScreen = {
    stage: "rank",
    needed: 2,
    visible: 1,
    existing: [],
    destinations: [],
    direct: [],
    batches: 2,
    widerBatches: 0,
    refused: [],
    ceiling: 10,
    demand: {
      measured: 1,
      withDemand: 1,
      tooDifficult: 0,
      strictKept: 1,
      strictDifficult: 0,
    },
  };
  const context = { ...original, topics: [ranked], screen };
  const refreshed = evaluationPlan(context, {}, previous);
  expect(refreshed.choices).toHaveLength(1);
  expect(refreshed.choices[0]?.quote).toEqual(offer);
  expect(refreshed.choices[0]?.evidence).not.toEqual(choices[0]?.evidence);
  expect(refreshed.choices[0]?.evidence).toBe(
    groundedChoices([ranked], pages, { decisions: [review] })[0]?.evidence,
  );
  expect(
    evaluationPlan(
      { ...context, pages: [{ ...source, fingerprint: "1".repeat(64) }] },
      {},
      previous,
    ).choices,
  ).toEqual([]);
  expect(
    evaluationPlan(
      {
        ...context,
        topics: [{ ...ranked, keywords: [{ ...metric, volume: 200 }] }],
      },
      {},
      previous,
    ).choices,
  ).toEqual([]);
  expect(
    evaluationPlan(
      {
        ...context,
        topics: [
          { ...ranked, keywords: [{ ...metric, keyword: "other topic" }] },
        ],
      },
      {},
      previous,
    ).choices,
  ).toEqual([]);
});

test("only ungrounded editorial passes receive one evidence repair without changing the judgment", () => {
  const input = [
    review,
    { ...review, quote: null },
    { ...review, outline: [] },
    { ...review, action: "defer" as const, quote: null },
    { ...review, fit: 0.1, quote: null },
  ];
  const choices = groundedChoices(
    input.map((_, i) => ({ ...topic, id: String(i) })),
    pages,
    { decisions: input.map((d, i) => ({ ...d, candidate: i + 1 })) },
  );
  const before = structuredClone(choices);
  expect(missingSupport(choices)).toEqual([2, 3]);
  completeSupport(
    choices,
    pages,
    [1, 2, 3, 4, 5].map((candidate) => ({
      candidate,
      quote: candidate === 3 ? "Made up capability" : offer,
      page: 1,
      outline: ["Trace the work", "Publish the notes"],
    })),
  );
  expect(missingSupport(choices)).toEqual([3]);
  expect(choices[1]).toEqual({
    ...before[1]!,
    url: pages[0]!.url,
    quote: offer,
    outline: ["Trace the work", "Publish the notes"],
  });
  expect(choices.filter((_, i) => i !== 1)).toEqual(
    before.filter((_, i) => i !== 1),
  );
});
