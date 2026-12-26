import { z } from "zod/mini";
import { searchDay, searchIntelligence } from "./search-intelligence";

const optionalText = z.nullable(z.string());
const inspection = z.object({
  page: z.string(),
  checkedAt: z.string(),
  error: optionalText,
  verdict: optionalText,
  coverage: optionalText,
  lastCrawledAt: optionalText,
});
export type GoogleInspection = z.infer<typeof inspection>;
const indexState = z.object({
  pages: z.array(z.object({ ...inspection.shape, indexedAt: optionalText })),
  issue: z.nullable(z.enum(["initial", "lost"])),
  confirmed: z.array(z.object({ page: z.string(), from: z.iso.date() })),
  checkedAt: z.string(),
});
export type SearchIndex = z.infer<typeof indexState>;
const counts = { clicks: z.number(), impressions: z.number() };
const window = z.object({ ...counts, hours: z.number() });
export const searchRolling = z.object({
  current: window,
  previous: window,
  asOf: z.string(),
});
export type SearchRolling = z.infer<typeof searchRolling>;
export const searchDashboard = z.object({
  report: searchIntelligence,
  manage: z.boolean(),
  rolling: z.nullable(searchRolling),
  hours: z.array(
    z.object({ at: z.string(), ...counts, provisional: z.boolean() }),
  ),
  indexing: z.nullable(indexState),
  requests: z.array(z.object({ page: z.string(), inspect: z.string() })),
  requested: z.record(z.string(), z.string()),
  articles: z.array(
    z.object({
      page: z.string(),
      title: optionalText,
      publishedAt: optionalText,
    }),
  ),
});
export type SearchDashboard = z.infer<typeof searchDashboard>;
export const searchArticleReport = z.object({
  page: z.string(),
  from: z.iso.date(),
  to: z.iso.date(),
  checkedAt: z.string(),
  ...counts,
  position: z.nullable(z.number()),
  ctr: z.nullable(z.number()),
  days: z.array(searchDay),
  queries: z.array(
    z.object({
      query: z.string(),
      ...counts,
      position: z.nullable(z.number()),
      ctr: z.nullable(z.number()),
    }),
  ),
  queryCount: z.number(),
  unattributed: z.number(),
});
export type SearchArticleReport = z.infer<typeof searchArticleReport>;
export const noteIndexRequest = z.strictObject({
  linkId: z.uuid(),
  page: z.url().check(z.maxLength(2048)),
});
