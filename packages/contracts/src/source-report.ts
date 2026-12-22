import { z } from "zod/mini";
import { reportRecord, type ReportRecord } from "./reports";
import { canonicalPage, type AnswerSource } from "./sources";
import { publisher, type Publisher, type SourceFilters } from "./source-view";
import { resourceId } from "./workspaces";

export * from "./source-view";

const observedPage = z.object({
  page: z.string(),
  answerId: resourceId,
  market: z.string(),
  createdAt: z.iso.datetime(),
});
const sourceCitation = z.object({
  ...observedPage.shape,
  domain: z.string(),
  originalUrl: z.string(),
  title: z.nullable(z.string()),
  owned: z.boolean(),
  publisher,
  rating: z.nullable(z.number()),
  paidEvidence: z.nullable(z.string()),
  promptId: resourceId,
  observationId: resourceId,
  checkId: resourceId,
  question: z.string(),
  day: reportRecord.shape.day,
  assistant: z.string(),
  channel: reportRecord.shape.channel,
  brand: z.string(),
  mentioned: z.boolean(),
  rivals: z.array(z.string()),
  rivalDomains: z.array(z.string()),
  analysisRevision: z.int().check(z.positive()),
});
export const sourceReport = z.object({
  company: z.string(),
  citations: z.array(sourceCitation),
  ownedPages: z.array(observedPage),
});
export type SourceReport = z.infer<typeof sourceReport>;
export type SourceCitation = z.infer<typeof sourceCitation>;
export type SourceGroup = {
  key: string;
  page: string | null;
  domain: string;
  title: string | null;
  publisher: Publisher;
  owned: boolean;
  answers: number;
  questions: number;
  missed: number;
  mentioned: number;
  pages: number;
  markets: string[];
  assistants: string[];
  rivals: string[];
  lastSeen: string;
  citations: SourceCitation[];
};

export function sourceDomain(host: string) {
  return host
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
}

export function ownsSourcePage(
  page: string,
  domains: ReadonlySet<string>,
  exclusions: readonly string[],
) {
  const url = URL.parse(page);
  if (!url || !domains.has(sourceDomain(url.hostname))) return false;
  return !exclusions.some((entry) => {
    const excluded = URL.parse(entry, url.origin);
    if (
      !excluded ||
      sourceDomain(excluded.hostname) !== sourceDomain(url.hostname)
    )
      return false;
    const path = excluded.pathname.replace(/\/$/, "");
    return url.pathname === path || url.pathname.startsWith(path + "/");
  });
}

const publishers: [Publisher, string[]][] = [
  [
    "forum",
    [
      "reddit.com",
      "quora.com",
      "stackoverflow.com",
      "stackexchange.com",
      "news.ycombinator.com",
      "discussions.apple.com",
    ],
  ],
  [
    "directory",
    [
      "g2.com",
      "capterra.com",
      "getapp.com",
      "trustradius.com",
      "producthunt.com",
      "alternativeto.net",
      "softwareadvice.com",
      "trustpilot.com",
      "apps.apple.com",
      "play.google.com",
      "chromewebstore.google.com",
    ],
  ],
  [
    "publication",
    [
      "medium.com",
      "substack.com",
      "techcrunch.com",
      "theverge.com",
      "wired.com",
      "nytimes.com",
      "reuters.com",
      "bbc.com",
      "bbc.co.uk",
      "pcmag.com",
      "techradar.com",
      "forbes.com",
      "tomsguide.com",
      "digitaltrends.com",
    ],
  ],
  ["institution", ["who.int", "un.org", "europa.eu", "nih.gov", "w3.org"]],
];

export function classifyPublisher(domain: string, vendor: boolean): Publisher {
  const host = sourceDomain(domain);
  if (/(?:^|\.)(gov|edu)(\.[a-z]{2})?$|\.ac\.[a-z]{2}$/.test(host))
    return "institution";
  for (const [type, domains] of publishers)
    if (domains.some((key) => host === key || host.endsWith("." + key)))
      return type;
  return vendor ? "vendor" : "unknown";
}

type Observation = Pick<
  ReportRecord,
  | "answerId"
  | "analysisRevision"
  | "answered"
  | "citations"
  | "promptId"
  | "observationId"
  | "checkId"
  | "market"
  | "createdAt"
  | "question"
  | "day"
  | "assistant"
  | "channel"
  | "company"
  | "mentions"
>;

export function sourceEvidenceRows(
  row: Observation,
  sources: readonly AnswerSource[],
  owners: ReadonlySet<string>,
  exclusions: readonly string[],
  rivals: string[],
  rivalOwners: ReadonlyMap<string, string[]>,
): Pick<SourceReport, "citations" | "ownedPages"> {
  const citations: SourceCitation[] = [];
  const ownedPages: SourceReport["ownedPages"] = [];
  const { answerId, analysisRevision, market } = row;
  if (!row.answered || !answerId || !analysisRevision)
    return { citations, ownedPages };
  const createdAt = new Date(row.createdAt).toISOString();
  const seen = new Set<string>();
  for (const { page, originalUrl, title, role, firstCitation } of sources) {
    if (!page || !originalUrl || canonicalPage(originalUrl) !== page) continue;
    const domain = sourceDomain(new URL(page).hostname);
    const owned = ownsSourcePage(page, owners, exclusions);
    const observation = { page, answerId, createdAt, market };
    if (owned && !seen.has(page)) {
      ownedPages.push(observation);
      seen.add(page);
    }
    if (!row.citations || role !== "cited" || !firstCitation) continue;
    const rivalDomains = rivalOwners.get(domain) ?? [];
    citations.push({
      ...observation,
      analysisRevision,
      domain,
      originalUrl,
      title,
      owned,
      publisher: classifyPublisher(
        domain,
        owners.has(domain) || rivalDomains.length > 0,
      ),
      rating: null,
      paidEvidence: null,
      promptId: row.promptId,
      observationId: row.observationId,
      checkId: row.checkId,
      question: row.question,
      day: row.day,
      assistant: row.assistant,
      channel: row.channel,
      brand: row.company,
      mentioned: row.mentions > 0,
      rivals,
      rivalDomains,
    });
  }
  return { citations, ownedPages };
}

function matches(row: SourceCitation, filters: SourceFilters, term: string) {
  if (filters.view === "owned" && !row.owned) return false;
  if (filters.view === "opportunities" && (row.owned || row.mentioned))
    return false;
  if (filters.ownership && (filters.ownership === "owned") !== row.owned)
    return false;
  if (filters.publisher && row.publisher !== filters.publisher) return false;
  if (filters.domain && sourceDomain(filters.domain) !== row.domain)
    return false;
  if (filters.presence && (filters.presence === "mentioned") !== row.mentioned)
    return false;
  if (filters.rival && !row.rivals.includes(filters.rival)) return false;
  if (!term) return true;
  return [
    row.domain,
    row.page,
    row.title,
    row.question,
    row.market,
    row.assistant,
    row.day,
    row.mentioned ? row.brand : null,
    ...row.rivals,
    ...row.rivalDomains,
  ].some((value) => value?.toLowerCase().includes(term));
}

function unique(values: string[]) {
  return [...new Set(values)].sort();
}

export function sourceGroups(
  citations: readonly SourceCitation[],
  filters: SourceFilters,
): SourceGroup[] {
  const domains = !filters.view || filters.view === "domains";
  const term = filters.q?.toLowerCase().trim() ?? "";
  const groups = new Map<string, SourceCitation[]>();
  for (const row of citations) {
    if (!matches(row, filters, term)) continue;
    const key = domains ? row.domain : row.page;
    const bucket = groups.get(key);
    if (bucket) bucket.push(row);
    else groups.set(key, [row]);
  }
  const rows: SourceGroup[] = [];
  for (const [key, bucket] of groups) {
    bucket.sort(
      (a, b) =>
        b.day.localeCompare(a.day) || b.createdAt.localeCompare(a.createdAt),
    );
    const first = bucket[0]!;
    const answers = new Set(bucket.map((c) => c.answerId)).size;
    const mentioned = new Set(
      bucket.filter((c) => c.mentioned).map((c) => c.answerId),
    ).size;
    rows.push({
      key,
      page: domains ? null : first.page,
      domain: first.domain,
      title: domains ? null : (bucket.find((c) => c.title)?.title ?? null),
      publisher: first.publisher,
      owned: bucket.every((c) => c.owned),
      answers,
      questions: new Set(bucket.map((c) => c.promptId)).size,
      missed: answers - mentioned,
      mentioned,
      pages: new Set(bucket.map((c) => c.page)).size,
      markets: unique(bucket.map((c) => c.market)),
      assistants: unique(bucket.map((c) => c.assistant)),
      rivals: unique(bucket.flatMap((c) => c.rivals)),
      lastSeen: first.day,
      citations: bucket,
    });
  }
  return rows.sort(
    (a, b) =>
      b.answers - a.answers ||
      b.missed - a.missed ||
      b.questions - a.questions ||
      a.key.localeCompare(b.key),
  );
}

function csvCell(value: string | number | null) {
  const text = String(value ?? "");
  const safe = /^[\s\uFEFF]*[=+\-@＝＋－＠]|^[\r\n\t]/u.test(text)
    ? "'" + text
    : text;
  return /[,"\r\n]/.test(safe) ? '"' + safe.replaceAll('"', '""') + '"' : safe;
}
export function encodeSourceCsv(
  rows: readonly (readonly (string | number | null)[])[],
) {
  return rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
export function sourceCsv(groups: readonly SourceGroup[]) {
  return encodeSourceCsv([
    [
      "Domain",
      "Page",
      "Title",
      "Ownership",
      "Publisher",
      "Answers",
      "Questions",
      "Mentioned",
      "Missed",
      "Pages",
      "Markets",
      "Assistants",
      "Rivals",
      "Last seen",
      "Original URLs",
      "Question text",
      "Answer IDs",
    ],
    ...groups.map((g) => [
      g.domain,
      g.page,
      g.title,
      g.owned ? "owned" : "external",
      g.publisher,
      g.answers,
      g.questions,
      g.mentioned,
      g.missed,
      g.pages,
      g.markets.join(" | "),
      g.assistants.join(" | "),
      g.rivals.join(" | "),
      g.lastSeen,
      unique(g.citations.map((c) => c.originalUrl)).join(" | "),
      unique(g.citations.map((c) => c.question)).join(" | "),
      unique(g.citations.map((c) => c.answerId)).join(" | "),
    ]),
  ]);
}
