import type {
  CrawlPage,
  ArticleSubmission,
  EvidenceUnread,
  EvidenceRead,
  EvidenceSheet,
  ExecutionRole,
  KeywordResponse,
  ModelAttempt,
  ModelTask,
} from "@repo/contracts";
import type {
  ResearchHistory,
  ResearchProfile,
} from "./research-choices-history";
import type { Market } from "./keyword-rules";

export type ArticleInput = {
  runId: string;
  keyword: string;
  intent: string;
  selection?: {
    suggestedTitle: string;
    rationale: string | null;
    cluster: string | null;
  };
  profile: ResearchProfile;
  history: ResearchHistory;
  pages: CrawlPage[];
  market: Market;
  now: string;
  requireSources: boolean;
  minFacts: number;
  target: string | null;
  instructions: string;
  style: string;
  tone: string;
  ownerFacts: string[];
  internalLinks: boolean;
  colors: string[];
  prior: {
    keyword?: string;
    title: string;
    slug: string;
    headings: string[];
    archetype?: string;
    opening?: string;
    hue?: string;
  }[];
  crossSite: string[][];
  disabledBlocks: string[];
  disabledArchetypes: string[];
  latinSlugs: boolean;
  cachedSheet: EvidenceSheet | null;
  submission?: ArticleSubmission;
};
export type ArticleRuntime = {
  model(
    key: string,
    role: ExecutionRole,
    task: ModelTask,
  ): Promise<ModelAttempt>;
  read(key: string, url: string, language: string): Promise<EvidenceRead>;
  search(key: string, keyword: string): Promise<KeywordResponse>;
  wait(key: string, ms: number): Promise<void>;
};
export class ArticlePark extends Error {
  constructor(
    message: string,
    readonly details?: { unread: EvidenceUnread[]; unreadable: boolean },
  ) {
    super(message);
  }
}
export class ArticleModelError extends Error {}
export class ArticleWait extends Error {
  constructor(
    message?: string,
    readonly until?: Date,
  ) {
    super(message);
  }
}
export class ArticleUncertain extends Error {}
