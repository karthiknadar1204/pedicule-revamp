import { z } from "zod/mini";
import { resourceId } from "./workspaces";
import { item } from "./text";
import type { ArticleDraft } from "./article-writer";

export type EditorialIssue = {
  code: string;
  severity: "block" | "warning";
  message: string;
  passage?: string;
  factIds?: string[];
  confidence?: number;
};
export type EditorialClaim = {
  quote?: string;
  text: string;
  verdict: "supported" | "contradicted" | "weak" | "unjudged" | "reasoning";
  reason: string;
  confidence: number;
  factIds: string[];
};
export type EditorialState =
  "checking" | "blocked" | "ready" | "approved" | "discarded";
export type EditorialReport = {
  at: string;
  score: number;
  issues: EditorialIssue[];
  claims: EditorialClaim[];
  scores: Record<string, number>;
  fixes: string[];
};
export type EditorialRevision = {
  revision: number;
  at: string;
  slug?: string;
  origin: "writer" | "edit" | "repair" | "restore" | "verify";
  title: string;
  description: string;
  markdown: string;
  faq: ArticleDraft["faq"];
  report: EditorialReport | null;
};
export type EditorialHistory = {
  state: EditorialState;
  revisions: EditorialRevision[];
  decisions: {
    at: string;
    revision: number;
    action: "approve" | "discard" | "automatic";
  }[];
};

const identity = { id: resourceId, updatedAt: z.iso.datetime() };
const line = (max: number) => item(max).check(z.regex(/^[^\r\n]+$/));
export const editorialCommand = z.union([
  z.strictObject({
    ...identity,
    action: z.enum(["verify", "approve", "discard"]),
  }),
  z.strictObject({
    ...identity,
    action: z.literal("restore"),
    revision: z.int().check(z.positive()),
  }),
  z.strictObject({
    ...identity,
    action: z.literal("edit"),
    title: line(200),
    description: line(320),
    markdown: item(200000).check(z.minLength(100)),
    faq: z
      .array(z.strictObject({ question: line(500), answer: item(8000) }))
      .check(z.maxLength(30)),
  }),
]);
export type EditorialCommand = z.infer<typeof editorialCommand>;
