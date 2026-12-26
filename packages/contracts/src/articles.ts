import type { NativePreview } from "./native";
import {
  editorialCommand,
  type EditorialState,
  type EditorialHistory,
} from "./editorial";
import { z } from "zod/mini";
import { resourceId } from "./workspaces";
import { item } from "./text";
import type { EvidenceSheet, EvidenceUnread } from "./article-evidence";
import type { ArticlePlan, ArticleDraft } from "./article-writer";
import type { ModelTask } from "./model-judgments";

export const writerSettings = z.strictObject({
  requireSources: z.boolean(),
  internalLinks: z.boolean(),
  latinSlugs: z.boolean(),
  mode: z.enum(["immediate", "batch", "agent"]),
  delegate: z
    .array(z.enum(["researcher", "planner", "writer", "illustrator"]))
    .check(z.maxLength(4)),
});
export type WriterSettings = z.infer<typeof writerSettings>;
export const articleCommand = z.union([
  z.strictObject({
    action: z.literal("implement"),
    id: resourceId,
    updatedAt: z.iso.datetime(),
  }),
  editorialCommand,
  z.strictObject({ action: z.literal("settings"), settings: writerSettings }),
  z.strictObject({
    action: z.literal("start"),
    ideaId: resourceId,
    target: z.nullable(item(2048)),
  }),
  z.strictObject({ action: z.enum(["resume", "cancel"]), id: resourceId }),
]);
export const writerAnswer = z.strictObject({
  id: resourceId,
  text: item(150000),
});
export type ArticleCommand = z.infer<typeof articleCommand>;
export type WriterAnswer = z.infer<typeof writerAnswer>;
export type WriterTask = {
  id: string;
  role: string;
  step: string;
  task: ModelTask;
  expiresAt: string;
  error: string | null;
};
export type ArticleStatus =
  | "queued"
  | "running"
  | "waiting"
  | "paused"
  | "failed"
  | "uncertain"
  | "parked"
  | "cancelled"
  | "completed";
export type ArticleSummary = {
  id: string;
  ideaId: string;
  keyword: string;
  title: string | null;
  target: string | null;
  status: ArticleStatus;
  stage: "research" | "plan" | "write" | "verify";
  superseded?: boolean;
  review?: EditorialState | null;
  revision?: number | null;
  score?: number | null;
  step: string;
  reason: string | null;
  mode: WriterSettings["mode"];
  createdAt: string;
  updatedAt: string;
  nextAt: string | null;
  facts: number;
  sources: number;
  costMicros: number;
  taskId: string | null;
};
export type ArticleDetail = ArticleSummary & {
  implementation?: NativePreview | null;
  preview?: {
    url: string;
    excerpt: string;
    author: { name: string; url?: string };
    words: number;
    minutes: number;
    published: string;
    modified: string;
    schema: Record<string, unknown>;
  } | null;
  editorial?: EditorialHistory | null;
  evidence: EvidenceSheet | null;
  plan: ArticlePlan | null;
  draft: ArticleDraft | null;
  unread: EvidenceUnread[];
  receipts: {
    step: string;
    provider: string;
    id: string;
    costMicros: number | null;
    status: string;
  }[];
};
export type ArticleDashboard = {
  settings: WriterSettings;
  articles: ArticleSummary[];
  pages: { title: string; url: string }[];
  editable: boolean;
};
