import { z } from "zod/mini";
import { item } from "./text";
import { resourceId } from "./workspaces";
import type { ResearchSignal } from "./research";

const weekdays = z.array(z.int().check(z.minimum(0), z.maximum(6))).check(
  z.maxLength(6),
  z.refine((days) => new Set(days).size === days.length),
);
export const contentKeyword = item(120).check(z.minLength(3));
export const contentCommand = z.union([
  z.strictObject({
    action: z.literal("suggest"),
    id: resourceId,
    keyword: contentKeyword,
  }),
  z.strictObject({
    action: z.enum([
      "approve",
      "park",
      "dismiss",
      "restore",
      "front",
      "retry",
      "release",
    ]),
    id: resourceId,
  }),
  z.strictObject({
    action: z.literal("order"),
    ids: z.array(resourceId).check(
      z.minLength(1),
      z.maxLength(500),
      z.refine((ids) => new Set(ids).size === ids.length),
    ),
  }),
  z.strictObject({ action: z.enum(["pause", "resume", "check"]) }),
  z.strictObject({
    action: z.literal("settings"),
    enabled: z.boolean(),
    refill: z.boolean(),
    articlesPerWeek: z.int().check(z.minimum(1), z.maximum(7)),
    quietDays: weekdays,
  }),
]);
export type ContentCommand = z.infer<typeof contentCommand>;
export type ContentSuggestion = {
  title: string;
  rationale: string | null;
  volume: number | null;
  difficulty: number | null;
};
export const contentStatus = z.enum([
  "checking",
  "failed",
  "approved",
  "pending",
  "scheduled",
  "parked",
  "rejected",
  "review",
  "published",
]);
export type ContentStatus = z.infer<typeof contentStatus>;
export type ContentItem = {
  id: string;
  title: string;
  keyword: string;
  source: "owner" | "agent" | "search" | "discovery";
  status: ContentStatus;
  reason: string | null;
  rationale: string | null;
  volume: number | null;
  difficulty: number | null;
  score: number;
  fit: number | null;
  intent: string | null;
  cluster: string | null;
  position: number | null;
  rank: number | null;
  runId: string | null;
  signals: ResearchSignal[];
  createdAt: string;
  expectedAt: string | null;
  startedAt: string | null;
  blocked: string | null;
};
export type ContentDashboard = {
  canManage: boolean;
  items: ContentItem[];
  nextId: string | null;
  counts: {
    approved: number;
    monthlySearches: number;
    measured: number;
    available: number;
    pending: number;
    target: number;
    total: number;
    backlog: number;
  };
  schedule: {
    enabled: boolean;
    refill: boolean;
    articlesPerWeek: number;
    quietDays: number[];
    timeZone: string;
    paused: boolean;
    pauseReason: string | null;
    pausedAt: string | null;
    resumedAt: string | null;
    nextCheck: string | null;
    researchAt: string | null;
    stage: string;
    quota: number;
    usedThisWeek: number;
    reason: string | null;
    nextAt: string | null;
    open: string[];
    blockers: string[];
    busy: boolean;
  };
  activity: { at: string; text: string; ideaId: string | null }[];
};
