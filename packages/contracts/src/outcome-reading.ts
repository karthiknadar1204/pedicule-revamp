import { z } from "zod/mini";

const count = z.int().check(z.nonnegative());
const instant = z.iso.datetime({ offset: true });
const points = z.nullable(z.number());
const period = z.object({
  from: instant,
  to: instant,
  mentions: count,
  answers: count,
  citationAnswers: count,
  siteCitations: count,
  pageCitations: z.nullable(count),
  controlMentions: count,
  controlAnswers: count,
  clicks: z.nullable(count),
  sessions: z.nullable(count),
});
export type OutcomePeriod = z.infer<typeof period>;

export const outcomeReading = z.object({
  observedAt: instant,
  status: z.enum([
    "improved",
    "declined",
    "no_clear_change",
    "insufficient",
    "invalid",
  ]),
  reasons: z.array(z.string()),
  before: period,
  after: period,
  matchedQuestions: count,
  changePoints: points,
  interval: z.nullable(z.tuple([z.number(), z.number()])),
  controlPoints: points,
  netPoints: points,
});
export type OutcomeReading = z.infer<typeof outcomeReading>;
