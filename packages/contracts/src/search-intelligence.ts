import { z } from "zod/mini";
import { googleInspection, googleLink } from "./google";

export const searchFilters = z.strictObject({
  country: z.optional(z.string().check(z.regex(/^[a-z]{3}$/))),
  device: z.optional(z.enum(["DESKTOP", "MOBILE", "TABLET"])),
});
export type SearchFilters = z.infer<typeof searchFilters>;

const date = z.iso.date();
const daily = {
  clicks: z.number(),
  impressions: z.number(),
  position: z.nullable(z.number()),
};
const metrics = z.object({
  ...daily,
  ctr: z.nullable(z.number()),
  days: z.number(),
});
export type SearchMetrics = z.infer<typeof metrics>;

const comparison = { current: metrics, previous: z.nullable(metrics) };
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
export const searchIntelligence = z.object({
  link: z.nullable(googleLink),
  from: date,
  to: date,
  previousFrom: date,
  previousTo: date,
  historyDays: z.number(),
  partial: z.boolean(),
  comparable: z.boolean(),
  truncated: z.boolean(),
  countries: z.array(z.string()),
  devices: z.array(z.string()),
  metrics,
  previous: z.nullable(metrics),
  pairs: z.array(
    z.object({
      query: z.string(),
      page: z.string(),
      ...comparison,
      history: z.array(z.object({ date, ...daily })),
    }),
  ),
  queries: z.array(z.object({ query: z.string(), ...comparison })),
  pages: z.array(z.object({ page: z.string(), ...comparison })),
  inspections: z.array(googleInspection),
  opportunities: z.array(opportunity),
});
export type SearchIntelligence = z.infer<typeof searchIntelligence>;
