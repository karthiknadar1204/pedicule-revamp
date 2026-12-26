import { test, expect } from "bun:test";
import {
  modelTask,
  type ArticlePlan,
  type ArticleDraft,
  type EditorialIssue,
} from "@repo/contracts";
import {
  reviewableClaims,
  claimEvidence,
  claimQuestions,
  resolveClaim,
  citationEdit,
} from "../src/editorial-judge-claims";
import {
  repairTargets,
  applyRepair,
  removeUnresolved,
} from "../src/editorial-judge-repair";
import { sectionBlocks, syncFaq } from "../src/editorial-judge-sections";
import { rubricTask, rubricResult } from "../src/editorial-judge";

const title = "Storage capacity for a team";
const plan: ArticlePlan = {
  title,
  slug: "team-storage",
  description: "Estimate storage per user.",
  archetype: "reference",
  mode: "new",
  targetUrl: null,
  introduction: "Estimate storage",
  reader: "IT leads",
  intent: ["Capacity"],
  gain: { type: "worked_example", backedBy: ["f1"], where: "Calculate" },
  angle: "Shared access",
  sections: [],
  faq: [],
  layout: { faq: false, summary: false, table: false },
  targetWords: 1000,
  reviews: [],
};
const site = {
  url: "https://storage.org/",
  name: "Storage",
  about: "Shared storage",
  tone: "",
  ownerFacts: [],
  queries: [],
  alreadyRanks: null,
  rivals: ["storage.net"],
  pages: [
    {
      n: 1,
      url: "https://storage.org/pricing",
      why: "Offers",
      title: "Plan costs",
      snippet: "Current limits",
      says: ["$39 each month buys 120 GB."],
    },
  ],
};
const evidence = {
  site,
  facts: [
    {
      id: "f1",
      url: "https://docs.org/capacity",
      date: null,
      claim: "The guide specifies 120 GB.",
      quote: "Each group receives 120 GB.",
      kind: "spec",
      support: 1,
    },
  ],
  coverage: [],
  sources: [],
};
const input = {
  market: { language: "en", country: "US" } as const,
  keyword: "storage capacity",
  intent: "comparison",
  latinSlugs: true,
};
const claim =
  "Each group receives 120 GB ([wrong.org](https://wrong.org/sizes)).";
const draft: ArticleDraft = {
  markdown: [
    "# " + title,
    "Choose the size.",
    "## Calculate",
    claim,
    "## Check",
    "Keep this intact.",
  ].join("\n\n"),
  faqHeading: null,
  faq: [],
  citations: [],
  cover: null,
  figures: [],
  warnings: [],
};
const ctx = { plan, draft, input, evidence, round: 0 };
const issue: EditorialIssue = {
  code: "unsupported_number",
  severity: "block",
  passage: claim,
  message: "Incorrect number.",
};

test("ranks cited figures first, skips fenced and inline code, and reports claims outside the limit", () => {
  const body = [
    ...Array.from({ length: 65 }, (_, i) => `Size is ${i + 100} GB.`),
    "~~~",
    "Example 999 GB.",
    "~~~",
    "Use `999` here.",
    claim,
  ].join("\n");
  const { units, overflow } = reviewableClaims(body, "en");
  expect(units[0]!.raw).toEqual(claim);
  expect(units.length).toEqual(60);
  expect(overflow).toEqual(6);
});

test("retains header, list context and precise offsets for evidence selection", () => {
  const md = [
    "| Service | Cost |",
    "| --- | --- |",
    "| Team | $39 |",
    "",
    "Plans ([storage.org](https://storage.org/pricing)):",
    "",
    "- Team storage",
    "- Shared access",
  ].join("\n");
  const { units } = reviewableClaims(md, "en");
  expect(
    units.some((u) => u.text.includes("Service") && u.text.includes("$39")),
  ).toBe(true);
  expect(
    units.some(
      (u) => u.text.includes("Plans") && u.text.includes("Shared access"),
    ),
  ).toBe(true);
  for (const u of units)
    expect(md.slice(u.start, u.start + u.raw.length)).toEqual(u.raw);
});

test("retrieves the relevant alternative source and repairs only the attribution", () => {
  const unit = reviewableClaims(draft.markdown, "en").units[0]!;
  const options = claimEvidence(unit, evidence, "en");
  const best = options.find((x) => x.id === "f1")!;
  expect(best.quote).toEqual(evidence.facts[0]!.quote);
  expect(citationEdit(unit, "supported", best, true, null)).toEqual(
    "Each group receives 120 GB ([docs.org](https://docs.org/capacity)).",
  );
  expect(citationEdit(unit, "supported", best, true, best.url)).toEqual(claim);
  expect(citationEdit(unit, "reasoning", undefined, true, null)).toEqual(
    "Each group receives 120 GB.",
  );
});

test("blocks mismatched offer combinations even when individual numbers are present", () => {
  const unit = reviewableClaims("The $39 plan comes with 220 GB.", "en")
    .units[0]!;
  const evidenceRows = claimEvidence(unit, evidence, "en");
  expect(evidenceRows[0]?.quote).toContain("$39");
  const result = resolveClaim(unit, evidenceRows, [
    {
      support: {
        type: "choice",
        choice: "p0",
        confidence: 0.99,
        probabilities: { p0: 0.99 },
      },
      offer: { type: "noul", noul: 0.7 },
    },
  ]);
  expect(result.issues[0]).toMatchObject({
    code: "own_offer",
    severity: "block",
    passage: unit.raw,
  });
});
test("patches only blocking sections and rejects unknown sections or script markup atomically", () => {
  const targets = repairTargets(ctx, [
    issue,
    { ...issue, severity: "warning", passage: "Check" },
  ]);
  expect(targets.map((t) => t.id)).toEqual(["section_1"]);
  const output = "@@section_1\nUse the group's total.";
  expect(applyRepair(ctx, targets, output).draft.markdown).toEqual(
    draft.markdown.replace(claim, "Use the group's total."),
  );
  for (const malformed of [
    output + "\n@@section_2\nAnother change.",
    output + "\n<script>",
    output + "\n## Extra heading",
    output + "\n[link](javascript:alert)",
  ])
    expect(applyRepair(ctx, targets, malformed).draft.markdown).toEqual(
      draft.markdown,
    );
  expect(repairTargets(ctx, [{ ...issue, code: "word_count" }])).toHaveLength(
    3,
  );
});
test("fallback confines deletions to affected passages and dependent rows, preserving code examples", () => {
  const wrong = "The $39 plan includes these sizes:";
  const untouched = "~~~\n" + wrong + "\n~~~\n";
  const body =
    untouched + wrong + "\n\n- 90 GB\n- 20 GB\n\nKeep this guidance.";
  const result = removeUnresolved(
    { ...draft, markdown: body },
    [{ ...issue, passage: wrong, code: "own_offer" }],
    "en",
  );
  expect(result.draft.markdown).toEqual(untouched + "\nKeep this guidance.");
  const row = "| Premium | $39 |";
  const table = "| Plan | Price |\n| --- | --- |\n";
  expect(
    removeUnresolved(
      { ...draft, markdown: table + row + "\n| Free | Included |" },
      [{ ...issue, passage: row }],
      "en",
    ).draft.markdown,
  ).toEqual(table + "| Free | Included |");
});
test("one failed FAQ is removed from the manuscript and structured data together", () => {
  const faq = [
    { question: "What size?", answer: claim },
    { question: "What else?", answer: "Look at retention." },
  ];
  const markdown =
    draft.markdown +
    "\n\n## Help\n\n" +
    faq.map((i) => "**" + i.question + "**\n\n" + i.answer).join("\n\n");
  const populated = syncFaq({ ...draft, faqHeading: "Help", faq }, markdown);
  expect(populated.faq).toEqual(faq);
  const result = removeUnresolved(populated, [issue], "en");
  expect(result.draft.faq).toEqual(faq.slice(1));
  expect(result.draft.markdown).not.toContain("What size?");
  expect(result.draft.markdown).toContain("Look at retention.");
});
test("required rubric identifies material rival promotion and records missing coverage", () => {
  const task = modelTask.parse(rubricTask(ctx));
  expect(task.kind).toBe("judge");
  if (task.kind !== "judge") return;
  expect(task.questions.originality).toBeUndefined();
  expect(task.questions.section_1).toBeDefined();
  expect(task.questions.neutral_1).toBeDefined();
  const questions = {
    neutral_1: task.questions.neutral_1!,
    answer_first: task.questions.answer_first!,
  };
  const answers = {
    neutral_1: { type: "noul" as const, noul: 0.8 },
    answer_first: {
      type: "score" as const,
      score: 1.19,
      confidence: 0.8,
      probabilities: { "1": 1 },
    },
  };
  const first = rubricResult(ctx, questions, answers);
  expect(first.issues.map((i) => i.code)).toEqual([
    "rival",
    "answer_first",
    "coverage_gap",
  ]);
  expect(first.issues[0]?.severity).toEqual("block");
  expect(
    rubricResult({ ...ctx, round: 2 }, questions, answers).issues[0]?.severity,
  ).toEqual("warning");
  expect(() => rubricResult(ctx, questions, {})).toThrow();
  expect(sectionBlocks(draft.markdown + "\n~~~\n## Hidden\n~~~")).toHaveLength(
    3,
  );
});
test("restoring a removed localized FAQ rebuilds its heading and answers from the saved Markdown", () => {
  const faq = [
    { question: "¿Cuál es el límite?", answer: "Depende del plan." },
  ];
  const saved =
    draft.markdown +
    "\n\n## Preguntas frecuentes\n\n**¿Cuál es el límite?**\n\nDepende del plan.";
  const restored = syncFaq({ ...draft, faq }, saved);
  expect(restored.faqHeading).toBe("Preguntas frecuentes");
  expect(restored.faq).toEqual(faq);
  const edited = syncFaq(
    { ...restored, faq: [] },
    saved.replace("Depende del plan.", "Consulte su plan."),
  );
  expect(edited.faq[0]?.answer).toBe("Consulte su plan.");
  const deleted = syncFaq(restored, draft.markdown);
  expect(deleted.faq).toEqual([]);
  expect(deleted.faqHeading).toBeNull();
  const other = syncFaq(
    { ...draft, faq },
    draft.markdown + "\n\n**Another subsection**\n\nBody.",
  );
  expect(other.faq).toEqual([]);
});
const selected = (choice: string) => ({
  type: "choice" as const,
  choice,
  confidence: 0.97,
  probabilities: { [choice]: 0.97, other: 0.03 },
});
test("conflict evidence resolves to the precise passage and source in a second question page", () => {
  const unit = reviewableClaims(
    "Each group is promised 290 GB ([docs.org](https://docs.org/capacity)).",
    "en",
  ).units[0]!;
  const facts = Array.from({ length: 32 }, (_, index) => ({
    id: "f" + (index + 1),
    url: "https://docs.org/capacity",
    quote:
      index === 31
        ? "The maximum capacity per group is 120 GB."
        : "Section " + index + " concerns membership.",
    own: false,
  }));
  const task = modelTask.parse(claimQuestions(facts.slice(0, 31), unit));
  if (task.kind !== "judge") throw new Error("Claim task must be a judgment");
  expect(task.questions.support?.type).toBe("choice");
  expect(task.questions.conflict?.type).toBe("choice");
  const result = resolveClaim(unit, facts, [
    {
      support: selected("none"),
      conflict: selected("none"),
      contradiction: { type: "noul", noul: 0.02 },
    },
    {
      support: selected("none"),
      conflict: selected("p0"),
      contradiction: { type: "noul", noul: 0.96 },
    },
  ]);
  expect(result.claim).toMatchObject({
    verdict: "contradicted",
    confidence: 0.96,
    factIds: ["f32"],
    quote: facts[31]!.quote,
  });
  expect(result.claim.reason).toContain(facts[31]!.quote);
  expect(result.issues[0]).toMatchObject({
    code: "contradiction",
    severity: "block",
    passage: unit.raw,
    factIds: ["f32"],
  });
});
test("the conflicting owner quote controls over a competing supporting offer", () => {
  const unit = reviewableClaims(
    "The $39 plan includes 220 GB ([storage.org](https://storage.org/pricing)).",
    "en",
  ).units[0]!;
  const competitor = {
    id: "f3",
    url: "https://storage.net/pricing",
    quote: "220 GB for $39.",
    own: false,
  };
  const owner = {
    id: "S1",
    url: "https://storage.org/pricing",
    quote: "$39 per month includes 120 GB.",
    own: true,
  };
  const proof = [competitor, owner];
  const conflicting = resolveClaim(unit, proof, [
    {
      support: selected("p0"),
      conflict: selected("p1"),
      offer: { type: "noul", noul: 0.94 },
    },
  ]);
  expect(conflicting.claim.factIds).toEqual(["S1"]);
  expect(conflicting.claim.quote).toBe(owner.quote);
  expect(conflicting.claim.reason).toContain(owner.quote);
  expect(conflicting.claim.reason).not.toContain(competitor.quote);
  expect(conflicting.issues[0]).toMatchObject({
    code: "own_offer",
    factIds: ["S1"],
  });
  const unavailable = resolveClaim(unit, proof, [
    {
      support: selected("none"),
      conflict: selected("p0"),
      offer: { type: "noul", noul: 0.94 },
    },
  ]);
  expect(unavailable.claim.factIds).toEqual([]);
  expect(unavailable.claim.quote).toBeUndefined();
  expect(unavailable.claim.reason).not.toContain(competitor.quote);
});
test("a repaired compound sentence can cite two separate claims without changing the introduction", () => {
  const item = { ...issue, code: "unsupported_claim" };
  const targets = repairTargets(ctx, [item]);
  const replacement =
    "Groups receive 120 GB ([docs.org](https://docs.org/capacity)). A single plan costs $39 ([storage.org](https://storage.org/pricing)).";
  const { draft: edited } = applyRepair(
    ctx,
    targets,
    "@@section_1\n" + replacement,
  );
  expect(edited.markdown).toEqual(
    draft.markdown.replace(claim, () => replacement),
  );
  const reviewed = reviewableClaims(edited.markdown, "en");
  expect(reviewed.units.map((unit) => unit.links)).toEqual([
    ["https://docs.org/capacity"],
    ["https://storage.org/pricing"],
  ]);
});
