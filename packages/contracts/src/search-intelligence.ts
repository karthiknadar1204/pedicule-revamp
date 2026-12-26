import { z } from "zod/mini";
import { googleLink } from "./google";

export const searchPeriodLimit = 800;
const date = z.iso.date();
export const searchFilters = z
  .strictObject({
    from: z.optional(date),
    to: z.optional(date),
    country: z.optional(z.string().check(z.regex(/^[a-z]{3}$/))),
    device: z.optional(z.enum(["DESKTOP", "MOBILE", "TABLET"])),
  })
  .check(
    z.refine(
      ({ from, to }) =>
        !from ||
        !to ||
        Math.abs(Date.parse(to) - Date.parse(from)) <
          searchPeriodLimit * 86400000,
    ),
  );
export type SearchFilters = z.infer<typeof searchFilters>;

const counts = {
  clicks: z.number(),
  impressions: z.number(),
  position: z.nullable(z.number()),
};
export const searchDay = z.object({ date, ...counts });
export type SearchDay = z.infer<typeof searchDay>;
const metrics = z.object({
  ...counts,
  ctr: z.nullable(z.number()),
  days: z.number(),
});
export type SearchMetrics = z.infer<typeof metrics>;
const comparison = {
  current: metrics,
  previous: z.nullable(metrics),
  history: z.array(searchDay),
};
const article = z.object({
  page: z.string(),
  title: z.nullable(z.string()),
  keyword: z.nullable(z.string()),
  publishedAt: z.nullable(z.string()),
  indexedAt: z.nullable(z.string()),
});
export type SearchArticle = z.infer<typeof article>;
export type SearchUpdate = {
  page: string;
  keyword?: string | null;
  status:
    | "pending"
    | "active"
    | "approved"
    | "in_progress"
    | "rejected"
    | "completed";
  updatedAt: string;
};

const opportunity = z.object({
  kind: z.enum([
    "near",
    "no_clicks",
    "low_ctr",
    "new_query",
    "declining_page",
    "growing",
    "declining_query",
    "expand",
    "competing",
    "other_host",
  ]),
  query: z.nullable(z.string()),
  page: z.nullable(z.string()),
  otherPage: z.nullable(z.string()),
  evidence: z.string(),
  action: z.string(),
});
export type SearchOpportunity = z.infer<typeof opportunity>;

const win = z.object({
  kind: z.enum([
    "milestone",
    "striking",
    "climber",
    "trending",
    "new_query",
    "ctr_gap",
    "zero_click",
    "indexed",
    "shipped",
  ]),
  query: z.nullable(z.string()),
  headline: z.string(),
  detail: z.string(),
});
export type SearchWin = z.infer<typeof win>;

const refresh = z.object({
  page: z.string(),
  title: z.nullable(z.string()),
  query: z.string(),
  impressions: z.number(),
  position: z.number(),
  days: z.number(),
});
export type SearchRefresh = z.infer<typeof refresh>;

const rank = z.object({
  query: z.string(),
  current: z.nullable(z.number()),
  previous: z.nullable(z.number()),
  change: z.nullable(z.number()),
  change30: z.nullable(z.number()),
  lastSeen: z.nullable(date),
  history: z.array(z.object({ date, position: z.number() })),
});
export type SearchRank = z.infer<typeof rank>;

const road = z.object({
  title: z.string(),
  detail: z.string(),
  current: z.number(),
  steps: z.array(
    z.object({
      key: z.enum(["connected", "live", "found", "seen", "visitor"]),
      label: z.string(),
      done: z.boolean(),
      at: z.nullable(z.string()),
    }),
  ),
});
export type SearchRoad = z.infer<typeof road>;
export const searchIntelligence = z.object({
  link: z.nullable(googleLink),
  from: date,
  to: date,
  previousFrom: date,
  previousTo: date,
  days: z.number(),
  reportedDays: z.number(),
  previousDays: z.number(),
  historyDays: z.number(),
  partial: z.boolean(),
  comparable: z.boolean(),
  truncated: z.boolean(),
  segmented: z.boolean(),
  provisionalFrom: z.nullable(date),
  countries: z.array(z.string()),
  devices: z.array(z.string()),
  metrics,
  previous: z.nullable(metrics),
  daily: z.array(
    z.object({
      date,
      ...counts,
      reported: z.boolean(),
      provisional: z.boolean(),
    }),
  ),
  dayRank: z.nullable(z.object({ rank: z.number(), of: z.number() })),
  unattributed: z.number(),
  pairs: z.array(
    z.object({ query: z.string(), page: z.string(), ...comparison }),
  ),
  queries: z.array(z.object({ query: z.string(), ...comparison })),
  pages: z.array(z.object({ page: z.string(), ...comparison })),
  releases: z.array(article),
  ranks: z.array(rank),
  wins: z.array(win),
  refresh: z.array(refresh),
  road: z.nullable(road),
  opportunities: z.array(opportunity),
});
export type SearchIntelligence = z.infer<typeof searchIntelligence>;
