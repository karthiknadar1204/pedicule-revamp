export type EvidenceFact = {
  id: string;
  claim: string;
  quote: string;
  url: string;
  kind: string;
  support: number;
  date: string | null;
};
export type EvidenceSource = {
  n: number;
  url: string;
  host: string;
  title: string | null;
  date: string | null;
  wordCount: number;
  type: string;
  headings: string[];
  shingles: number[];
};
export type EvidenceSite = {
  name: string;
  url: string;
  about: string;
  tone: string;
  ownerFacts: string[];
  rivals: string[];
  pages: {
    n: number;
    url: string;
    title: string;
    why: string;
    snippet: string;
    says: string[];
  }[];
  queries: { query: string; impressions: number; position: number }[];
  alreadyRanks: { url: string; position: number } | null;
};
export type EvidenceUnread = {
  url: string;
  reason:
    | "invalid-url"
    | "private"
    | "timeout"
    | "network"
    | "redirect"
    | "blocked-status"
    | "not-html"
    | "too-short"
    | "extraction-failed";
  why: string;
};
export type EvidencePage = {
  url: string;
  title: string | null;
  publishedAt: string | null;
  text: string;
  headings: string[];
  wordCount: number;
};
export type EvidenceRead =
  { ok: true; page: EvidencePage } | { ok: false; unread: EvidenceUnread };
export type EvidenceSheet = {
  keyword: string;
  intent: string;
  facts: EvidenceFact[];
  sources: EvidenceSource[];
  peopleAlsoAsk: string[];
  relatedSearches: string[];
  coverage: { topic: string; sources: number }[];
  medianWords: number;
  grounding: "serp";
  site: EvidenceSite;
  unread: EvidenceUnread[];
  retrievedAt: string;
  organic: { position: number; title: string; url: string; domain: string }[];
};
