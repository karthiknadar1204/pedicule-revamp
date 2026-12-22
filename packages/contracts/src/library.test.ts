import { expect, test } from "bun:test";
import {
  aliases,
  classifyQuestion,
  duplicateKey,
  libraryState,
  previewQuestions,
  questionEdit,
  questionImport,
  questionInput,
  questionTemplate,
  questionVariant,
  reviewInput,
  rivalInput,
  viewInput,
  type QuestionInput,
} from "./index";

const productId = crypto.randomUUID();
const buyerId = crypto.randomUUID();
const topicId = crypto.randomUUID();
const id = crypto.randomUUID();
const defaults: QuestionInput = {
  text: "Which tools support monthly reports?",
  language: "en-IN",
  market: "India",
  productId,
  buyerId,
  topicId,
  journey: "consideration",
  intent: "Evaluate options",
  constraints: "",
  targetUrl: "https://example.org/ledger?region=in",
  source: "manual",
  track: "monitoring",
  evidence: "Sales call",
};
const names = { aliases: [], exclusions: [], evidence: "" };
const context = libraryState.parse({
  company: "Acme",
  hostname: "example.org",
  url: "https://example.org",
  language: "en-IN",
  market: "India",
  products: [
    {
      id: productId,
      name: "Acme Ledger",
      ...names,
      aliases: ["Beacon"],
      exclusions: ["Beacon Hill"],
    },
    { id: crypto.randomUUID(), name: "Sheets", ...names },
  ],
  buyers: [{ id: buyerId, name: "Finance teams", evidence: "" }],
  topics: [{ id: topicId, name: "Reporting", evidence: "" }],
  competitors: [
    {
      id: crypto.randomUUID(),
      name: "North",
      ...names,
      aliases: ["Harbor"],
      exclusions: ["North Pole"],
      domains: ["north.example"],
      confirmed: true,
    },
    {
      id: crypto.randomUUID(),
      name: "South",
      ...names,
      domains: [],
      confirmed: false,
    },
  ],
  prompts: [
    { ...defaults, id, revision: 1, status: "approved", kind: "discovery" },
  ],
  sets: [],
  views: [],
});

test("question inputs preserve wording, enforce valid metadata and keep assistant searches out of drafts", () => {
  expect(questionInput.parse(defaults)).toEqual(defaults);
  for (const fields of [
    { language: "bad code" },
    { text: "   " },
    { text: "a".repeat(1001) },
    { targetUrl: "https://person:pwd@example.org" },
    { targetUrl: "example.org" },
    { targetUrl: "javascript:alert(1)" },
    { constraints: "a\0b" },
    { kind: "discovery" },
    { status: "approved" },
    { searches: ["reports"] },
    { source: "provider" },
    { track: "other" },
    { specificity: "unknown" },
    { productId: "unscoped" },
    { buyerId: null },
    { topicId: "" },
  ])
    expect(questionInput.safeParse({ ...defaults, ...fields }).success).toBe(
      false,
    );
  expect(questionEdit.safeParse({ ...defaults, revision: 0 }).success).toBe(
    false,
  );
  expect(
    questionImport.safeParse({ questions: Array(101).fill(defaults) }).success,
  ).toBe(false);
});

test("review items are unique and saved views restrict filter keys", () => {
  const item = { id, revision: 1 };
  expect(
    reviewInput.safeParse({ items: [item], status: "approved" }).success,
  ).toBe(true);
  expect(
    reviewInput.safeParse({
      items: [item, { ...item, revision: 2 }],
      status: "paused",
    }).success,
  ).toBe(false);
  const view = {
    name: "India",
    filters: { market: "India", buyerId, track: "experiment" as const },
  };
  expect(viewInput.parse(view)).toEqual(view);
  expect(
    viewInput.safeParse({ ...view, filters: { userId: id } }).success,
  ).toBe(false);
});

test("positive aliases, excluded phrases and domains must be distinct and well formed", () => {
  expect(
    aliases.safeParse({ ...names, aliases: ["A"], exclusions: [" a "] })
      .success,
  ).toBe(false);
  const rival = { ...names, name: "North", confirmed: false };
  for (const domains of [
    ["north.example", "NORTH.EXAMPLE"],
    ["https://north.example"],
    ["north.example/team"],
  ]) {
    expect(rivalInput.safeParse({ ...rival, domains }).success).toBe(false);
  }
});

test("brand classification respects phrase boundaries, exclusions and rival confirmation", () => {
  const kind = (text: string) => classifyQuestion(text, context);
  for (const text of [
    defaults.text,
    "Compare products for South",
    "Is Beacon Hill in the North Pole?",
    "Which spreadsheets work?",
  ]) {
    expect(kind(text)).toBe("discovery");
  }
  for (const text of [
    "Is Acme Ledger worth buying?",
    "Does Acme Sheets support multiple currencies?",
    "Does beacon work?",
    "Is NORTH.EXAMPLE supported?",
    "Is North better for me?",
    "What is Harbor?",
  ]) {
    expect(kind(text)).toBe("branded");
  }
  for (const text of [
    "Alternatives to Acme?",
    "Beacon vs. others?",
    "North or Sheets?",
    "Should we choose Acme Ledger or Sheets?",
    "How does Beacon compare with Harbor?",
    "Is Acme Ledger better than the other tools?",
  ]) {
    expect(kind(text)).toBe("comparison");
  }
});

test("deterministic suggestions leave persona and variant metadata separate from question wording", () => {
  for (const style of ["discovery", "branded", "comparison"] as const) {
    const text = questionTemplate(
      style,
      "Acme Ledger",
      "Finance teams",
      "Reporting",
      "North",
    );
    expect(classifyQuestion(text, context)).toBe(style);
    expect(questionVariant(text, "  Under $50 a month  ")).toBe(
      text + "\nUnder $50 a month",
    );
    expect(questionVariant(text, "")).toBe(text);
  }
});

test("CSV preview reads quoted fields, checks named references and skips duplicates per market and language", () => {
  const rows = previewQuestions(
    [
      "\ufeffText,product,buyer,topic,market,language,evidence",
      '"Beacon, Harbor or ""Sheets""?",sheets,Finance Teams,reporting,Canada,en-CA,"Email\r\nfrom sales"',
      "Which tools SUPPORT   monthly reports!,,,,,,",
      "Which tools support monthly reports?,,,,Canada,,",
      "Which tools support monthly reports?,,,,canada,EN-in,",
      "Which tools support monthly reports?,,,,Canada,fr-CA,",
    ].join("\r\n"),
    context,
    defaults,
  );
  expect(rows[0]).toEqual({
    row: 2,
    question: {
      ...defaults,
      source: "csv",
      text: 'Beacon, Harbor or "Sheets"?',
      productId: context.products[1]!.id,
      market: "Canada",
      language: "en-CA",
      evidence: "Email\r\nfrom sales",
    },
    error: null,
    kind: "comparison",
    duplicate: false,
  });
  expect(rows.map((row) => row.duplicate)).toEqual([
    false,
    true,
    false,
    true,
    false,
  ]);
  expect(duplicateKey(rows[1]!.question!)).toBe(duplicateKey(defaults));
});

test("preview reports invalid rows independently and rejects invalid files", () => {
  const rows = previewQuestions(
    "text,product,targetUrl\nQuestion,Unknown,\nQuestion,,ftp://example.org\n,,\nQuestion\nQuestion,,",
    context,
    defaults,
  );
  expect(rows.map((row) => row.question?.text)).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
    "Question",
  ]);
  expect(rows.slice(0, -1).every((row) => row.error && !row.duplicate)).toBe(
    true,
  );
  expect(rows.at(-1)!.duplicate).toBe(false);
  for (const csv of [
    "",
    "text",
    "market\nIndia",
    "text,TEXT\na,b",
    "text,unknown\na,b",
    'text\n"missing quote',
    "text" + "\na".repeat(101),
    "text\n" + "a".repeat(1024 * 1024),
  ]) {
    expect(() => previewQuestions(csv, context, defaults)).toThrow();
  }
  expect(
    previewQuestions("text" + "\na".repeat(100), context, defaults),
  ).toHaveLength(100);
});

test("CSV specificity is optional and only accepts the three reporting labels", () => {
  const rows = previewQuestions(
    "text,specificity\nWhich app is best?,general\nWhich app is best for founders?,mid\nWhich app works offline for a team of 5?,niche\nDoes this work?,\nWhat else?,unknown",
    context,
    defaults,
  );
  expect(rows.map((row) => row.question?.specificity)).toEqual([
    "general",
    "mid",
    "niche",
    undefined,
    undefined,
  ]);
  expect(rows[3]!.error).toBeNull();
  expect(rows[4]!.error).toContain("specificity");
});
