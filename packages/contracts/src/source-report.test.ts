import { expect, test } from "bun:test";
import { extractSources } from "./sources";
import {
  classifyPublisher,
  encodeSourceCsv,
  sourceCsv,
  sourceEvidenceRows,
  sourceGroups,
  sourceReport,
} from "./source-report";

const promptId = crypto.randomUUID();
const first = "https://www.techradar.com/accounting";
const original = first + "?utm_source=chatgpt#best";
const second = "https://techradar.com/invoicing";
const unquoted = "https://www.techradar.com/other";

function observation() {
  return {
    promptId,
    answerId: crypto.randomUUID(),
    checkId: crypto.randomUUID(),
    observationId: crypto.randomUUID(),
    question: "What accounting tools work for freelancers?",
    company: "Acme",
    market: "India",
    day: "2026-01-02",
    createdAt: "2026-01-02T15:54:00.345678+05:30",
    channel: "api" as const,
    assistant: "ChatGPT",
    answered: true,
    analysisRevision: 3,
    mentions: 0,
    citations: true,
  };
}

function evidence(
  row: ReturnType<typeof observation>,
  citations: string[],
  search: string[],
) {
  const { sources } = extractSources(
    {
      text: "Orbit is popular with freelancers.",
      searchCalls: 1,
      searches: [{ type: "search", queries: ["accounting"], urls: search }],
      citations: citations.map((url) => ({
        url,
        title: '=1, "sponsored"',
        start: 0,
        end: 5,
      })),
      bodyLinks: search,
    },
    null,
  );
  return sourceReport.parse({
    company: row.company,
    ...sourceEvidenceRows(
      row,
      sources,
      new Set(["acme.example"]),
      ["/private"],
      ["Orbit"],
      new Map([["orbit.example", ["Orbit"]]]),
    ),
  });
}

test("16A counts one publisher and two distinct articles in one answer, excluding the uncited search result", () => {
  const row = observation();
  const { citations } = evidence(
    row,
    [original, second, first],
    [unquoted, first],
  );
  expect(citations.map((c) => c.page)).toEqual([first, second]);
  expect(citations[0]).toMatchObject({
    originalUrl: original,
    createdAt: "2026-01-02T10:24:00.345Z",
    domain: "techradar.com",
    answerId: row.answerId,
    observationId: row.observationId,
    checkId: row.checkId,
    analysisRevision: 3,
    publisher: "publication",
    paidEvidence: null,
    rating: null,
  });
  const domains = sourceGroups(citations, {});
  expect(domains).toHaveLength(1);
  expect(domains[0]).toMatchObject({
    answers: 1,
    questions: 1,
    pages: 2,
    missed: 1,
    mentioned: 0,
  });
  expect(sourceGroups(citations, { view: "pages" })).toHaveLength(2);
  expect(sourceCsv(domains)).not.toContain(unquoted);
});

test("inventory includes observed owned pages even when citation capture is incomplete", () => {
  const page = "https://www.acme.example/private-guide";
  const search = "https://acme.example/pricing";
  const row = { ...observation(), citations: false };
  const { citations, ownedPages } = evidence(
    row,
    [page, first],
    [
      page,
      search,
      "https://acme.example/private/one",
      "https://acme.example.other/pricing",
      "https://acme.example/private",
    ],
  );
  expect(citations).toEqual([]);
  expect(ownedPages.map((p) => p.page).sort()).toEqual([search, page]);
  expect(
    evidence({ ...row, answered: false }, [page], [search]).ownedPages,
  ).toEqual([]);
});

test("filters roll up only matching answers and distinguish rivals mentioned from sites cited", () => {
  const owned = "https://acme.example/guide";
  const vendor = "https://orbit.example/features";
  const row = observation();
  const later = {
    ...observation(),
    mentions: 2,
    day: "2026-02-03",
    market: "Canada",
    assistant: "Gemini",
  };
  const citations = [
    ...evidence(row, [first, second, owned, vendor], []).citations,
    ...evidence(later, [first], []).citations,
  ];
  expect(
    sourceGroups(citations, { domain: "WWW.Techradar.com." })[0],
  ).toMatchObject({
    answers: 2,
    questions: 1,
    markets: ["Canada", "India"],
    assistants: ["ChatGPT", "Gemini"],
    mentioned: 1,
    missed: 1,
    lastSeen: later.day,
    rivals: ["Orbit"],
  });
  expect(sourceGroups(citations, { view: "owned" }).map((g) => g.key)).toEqual([
    owned,
  ]);
  expect(
    sourceGroups(citations, {
      view: "opportunities",
      publisher: "vendor",
      rival: "Orbit",
    })[0]?.citations[0],
  ).toMatchObject({ page: vendor, rivalDomains: ["Orbit"] });
  expect(
    sourceGroups(citations, { presence: "mentioned", q: "canaDA" })[0]?.answers,
  ).toBe(1);
  expect(
    sourceGroups(citations, {
      ownership: "external",
      q: "acme",
      presence: "missed",
    }),
  ).toEqual([]);
  expect(sourceGroups(citations, { rival: "Untracked" })).toEqual([]);
  expect(classifyPublisher("news.reddit.com", false)).toBe("forum");
  expect(classifyPublisher("g2.com", false)).toBe("directory");
  expect(classifyPublisher("college.ac.uk", false)).toBe("institution");
  expect(classifyPublisher("notreddit.com", false)).toBe("unknown");
});

test("CSV quotes untrusted titles and protects spreadsheet formulas", () => {
  const { citations } = evidence(observation(), [original], []);
  const csv = sourceCsv(sourceGroups(citations, { view: "pages" }));
  expect(csv).toContain(original);
  expect(csv).toContain('"\u0027=1, ""sponsored"""');
  expect(csv).toContain(citations[0]!.answerId);
  expect(encodeSourceCsv([["x\ny", "  =3", "+1", "＠a", "-1", null]])).toEqual(
    "\"x\ny\",'  =3,'+1,'＠a,'-1,\r\n",
  );
});
