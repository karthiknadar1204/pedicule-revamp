import { z } from "zod/mini";
import {
  dataForSeoTaskId,
  keywordCountry,
  keywordOperation,
  type KeywordCountry,
  type KeywordMetric,
  type KeywordResponse,
  type KeywordInput,
  type DomainStrength,
} from "./keyword-provider";
import { resourceId } from "./workspaces";

const market = {
  country: keywordCountry,
  language: z.string().check(z.minLength(2), z.maxLength(8)),
};
const terms = z
  .array(z.string().check(z.maxLength(512)))
  .check(z.maxLength(1000));
export const keywordMarket = z.strictObject(market);
export const keywordRequest = z.strictObject({
  ...market,
  operation: keywordOperation,
  keywords: terms,
  limit: z.int().check(z.minimum(1), z.maximum(1000)),
  depth: z.union([z.literal(10), z.literal(20), z.literal(30), z.literal(100)]),
  fresh: z.boolean(),
});
export type KeywordRequest = z.infer<typeof keywordRequest>;
export const keywordQuote = z.strictObject({
  id: resourceId,
  receiptIds: z.array(resourceId),
  request: keywordRequest,
  expiresAt: z.string(),
  costMicros: z.int(),
  cached: z.boolean(),
  count: z.int(),
  signature: z.string(),
});
export type KeywordQuote = z.infer<typeof keywordQuote>;
export const keywordTrack = z.strictObject({
  ...market,
  keywords: terms,
  tracked: z.boolean(),
});
export const keywordSchedule = z.strictObject({
  ...market,
  enabled: z.boolean(),
  competitors: z
    .array(z.string().check(z.maxLength(253)))
    .check(z.maxLength(20)),
});
export const keywordResolve = z.strictObject({
  id: resourceId,
  providerId: z.nullable(z.string().check(z.regex(dataForSeoTaskId))),
});
export const keywordSuggest = z.strictObject({
  seed: z.string().check(z.minLength(1), z.maxLength(80)),
  language: market.language,
  modifiers: z.array(z.string().check(z.maxLength(48))).check(z.maxLength(8)),
});
export type KeywordHistory = {
  checkedAt: string;
  position: number | null;
  url: string | null;
  depth: number;
  competitors: {
    domain: string;
    position: number | null;
    url: string | null;
  }[];
  aiOverview: boolean | null;
  aiReferences: NonNullable<KeywordResponse["aiReferences"]>;
};
export type ReportedKeyword = {
  source: "agent";
  recordedAt: string;
  volume?: number;
  kd?: number;
  cpc?: number;
  intent?: string;
};
export type TrackedKeyword = {
  reported?: ReportedKeyword;
  id: string;
  keyword: string;
  createdAt: string;
  position: number | null;
  checkedAt: string | null;
  url: string | null;
  change7: number | null;
  change30: number | null;
  pending: boolean;
  history: KeywordHistory[];
};
export type KeywordReceipt = {
  id: string;
  input: KeywordInput;
  createdAt: string;
  postedAt: string | null;
  status:
    | "queued"
    | "running"
    | "pending"
    | "uncertain"
    | "complete"
    | "failed"
    | "expired"
    | "closed";
  response: KeywordResponse | null;
  reason: string | null;
  source: "manual" | "research" | "daily" | "sweep" | "confirm" | "refresh";
};
export type KeywordDashboard = {
  country: KeywordCountry;
  language: string;
  domain: string | null;
  canManage: boolean;
  readiness:
    "ready" | "unverified" | "connection" | "balance" | "unavailable" | "site";
  balance: number | null;
  balanceCheckedAt: string | null;
  schedule: { enabled: boolean; competitors: string[] };
  queries: string[];
  tracked: TrackedKeyword[];
  metrics: KeywordMetric[];
  strength: (DomainStrength & { checkedAt: string })[];
  firstReferringAt: string | null;
  receipts: KeywordReceipt[];
  projectCostMicros: number;
  costMicros: number;
};
