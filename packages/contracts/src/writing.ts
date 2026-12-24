import { z } from "zod/mini";
import { articleStrategy } from "./research";
import { contentBrief } from "./content-queue";
import { resourceId } from "./workspaces";
import { routeSupplier } from "./providers";
import {
  defaultAutomationModel,
  modelCost,
  type ModelRoute,
} from "./model-routing";

export const articleModel = defaultAutomationModel.model;
export const writingLimits = { inputTokens: 40_000, outputTokens: 4_000 };

export function writingCost(route: ModelRoute, batch: boolean) {
  const cost = modelCost(
    route,
    { ...writingLimits, cachedTokens: 0, searches: 0 },
    batch,
  );
  const increment = batch ? 2_500 : 5_000;
  return Math.ceil(cost / increment) * increment;
}

const when = z.iso.datetime({ offset: true });
const amount = z.int().check(z.nonnegative());
const method = z.enum(["managed", "batch"]);
const channel = z.enum(["managed", "batch", "agent", "manual", "repair"]);
const copy = (min: number, max: number) =>
  z.string().check(
    z.trim(),
    z.minLength(min),
    z.maxLength(max),
    z.refine((text) => !/[<>{}\p{Cc}]|https?:|www\.|\]\s*\(/iu.test(text)),
  );
const references = (min: number, max: number) =>
  z.array(z.int().check(z.positive())).check(
    z.minLength(min),
    z.maxLength(max),
    z.refine((ids) => new Set(ids).size === ids.length),
  );
export const articleBody = z
  .strictObject({
    title: copy(8, 120),
    description: copy(30, 200),
    slug: z
      .string()
      .check(z.maxLength(100), z.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)),
    introduction: copy(40, 1200),
    sections: z
      .array(
        z.strictObject({
          heading: copy(4, 140),
          paragraphs: z
            .array(copy(20, 1500))
            .check(z.minLength(1), z.maxLength(5)),
          factIds: references(1, 8),
          linkIds: references(0, 3),
        }),
      )
      .check(z.minLength(2), z.maxLength(8)),
  })
  .check(
    z.refine(
      (body) =>
        [body.introduction, ...body.sections.flatMap((s) => s.paragraphs)]
          .join(" ")
          .split(/\s+/).length >= 120,
    ),
  );
export const articleSubmission = z.strictObject({
  id: resourceId,
  baseRevision: amount,
  researchAt: when,
  article: articleBody,
});
export const writingUpdate = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("policy"), requireApproval: z.boolean() }),
  z.strictObject({
    op: z.enum(["approve", "recheck"]),
    revisionId: resourceId,
  }),
  z.strictObject({
    op: z.literal("edit"),
    revisionId: resourceId,
    researchAt: when,
    article: articleBody,
  }),
  z.strictObject({ op: z.enum(["stop", "agent"]), grantId: resourceId }),
  z.strictObject({
    op: z.enum(["once", "monthly"]),
    grantId: resourceId,
    requestId: resourceId,
    method,
  }),
]);
export const writingPlan = z.object({
  strategy: z.optional(articleStrategy),
  intent: z.string(),
  format: z.string(),
  sections: z.array(z.string()),
  contribution: z.string(),
});
export const writingTask = z.object({
  brief: contentBrief,
  plan: writingPlan,
  baseRevision: amount,
  company: z.string(),
  description: z.string(),
  language: z.string(),
});
export const articleReceipt = z.object({
  supplier: z.optional(z.string()),
  connectionId: z.optional(resourceId),
  version: z.optional(z.int()),
  model: z.string(),
  responseId: z.string(),
  inputTokens: amount,
  cachedTokens: amount,
  outputTokens: amount,
  costMicros: amount,
});
const page = z.object({ url: z.httpUrl(), title: z.string() });
export const editorialEvidence = z.object({
  model: z.string(),
  summary: z.string(),
  claims: z.array(
    z.object({
      location: z.string(),
      statement: z.string(),
      verdict: z.enum([
        "supported",
        "advice",
        "unsupported",
        "contradicted",
        "uncertain",
      ]),
      reason: z.string(),
      confidence: z.number(),
      sources: z.array(z.object({ url: z.httpUrl(), quote: z.string() })),
    }),
  ),
  findings: z.array(z.string()),
});
export type EditorialEvidence = z.infer<typeof editorialEvidence>;
export const editorialReview = z.object({
  evidence: z.optional(editorialEvidence),
  status: z.enum(["checking", "blocked", "ready", "approval", "approved"]),
  canonical: z.string(),
  checkedAt: z.nullable(when),
  passes: z.array(z.array(z.string())),
});
export const articleRevision = z.object({
  id: resourceId,
  briefId: resourceId,
  revision: z.int().check(z.positive()),
  createdAt: when,
  method: channel,
  plan: writingPlan,
  article: articleBody,
  sources: z.array(z.extend(page, { quote: z.optional(z.string()) })),
  review: z._default(z.nullable(editorialReview), null),
  links: z.array(page),
  checks: z.array(z.string()),
  researchAt: when,
  receipt: z.nullable(articleReceipt),
});
export const writingRun = z.object({
  id: resourceId,
  briefId: resourceId,
  status: z.enum([
    "planned",
    "sending",
    "batch",
    "failed",
    "uncertain",
    "completed",
    "stopped",
  ]),
  method,
  error: z.nullable(z.string()),
  receipt: z.nullable(articleReceipt),
  createdAt: when,
});
const writingEstimate = z.object({
  model: z.string(),
  supplier: routeSupplier,
  managed: amount,
  batch: z.optional(amount),
});
export const writingReport = z.object({
  pace: z.optional(
    z.object({
      quota: z.int().check(z.gte(0), z.lte(7)),
      count: amount,
      reviews: amount,
      awaitingReview: z.boolean(),
      reason: z.nullable(z.string()),
      available: z.boolean(),
      nextAt: z.nullable(when),
    }),
  ),
  estimate: z.optional(writingEstimate),
  activeEstimate: z.optional(writingEstimate),
  model: z.optional(z.string()),
  batchAvailable: z.optional(z.boolean()),
  manage: z.boolean(),
  requireApproval: z.boolean(),
  available: z.boolean(),
  mode: z.enum(["off", "once", "monthly", "agent"]),
  method: z.nullable(method),
  spentMicros: amount,
  reservedMicros: amount,
  nextId: z.nullable(resourceId),
  runs: z.array(writingRun),
  revisions: z.array(articleRevision),
});
export type WritingPlan = z.infer<typeof writingPlan>;
export type WritingTask = z.infer<typeof writingTask>;
export type WritingUpdate = z.infer<typeof writingUpdate>;
export type ArticleBody = z.infer<typeof articleBody>;
export type ArticleSubmission = z.infer<typeof articleSubmission>;
export type ArticleRevision = z.infer<typeof articleRevision>;
export type ArticleReceipt = z.infer<typeof articleReceipt>;
export type WritingRun = z.infer<typeof writingRun>;
export type WritingReport = z.infer<typeof writingReport>;

type Row = { location: string; statement: string; facts: number[] };
export function editorialStatements(article: ArticleBody, language: string) {
  let locale: string | undefined;
  try {
    locale = Intl.getCanonicalLocales(language)[0];
  } catch {
    locale = undefined;
  }
  const segmenter = new Intl.Segmenter(locale, { granularity: "sentence" });
  const rows: Row[] = [];
  function add(location: string, text: string, facts: number[]) {
    for (const part of segmenter.segment(text))
      if (part.segment.trim())
        rows.push({ location, statement: part.segment.trim(), facts });
  }
  const facts = [...new Set(article.sections.flatMap((s) => s.factIds))];
  add("Title", article.title, facts);
  add("Description", article.description, facts);
  add("Introduction", article.introduction, facts);
  article.sections.forEach((s, i) => {
    add("Heading " + (i + 1), s.heading, s.factIds);
    s.paragraphs.forEach((p, j) =>
      add("Section " + (i + 1) + ", paragraph " + (j + 1), p, s.factIds),
    );
  });
  return rows;
}
