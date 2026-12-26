import { z } from "zod/mini";

export const healthPath = "/api/health/live";

export const apiHealth = z.object({
  service: z.literal("api"),
  status: z.literal("ok"),
  revision: z.string().check(z.minLength(1)),
});

export type ApiHealth = z.infer<typeof apiHealth>;

export const readyPath = "/api/health/ready";

export const apiReadiness = z.discriminatedUnion("status", [
  z.object({ service: z.literal("api"), status: z.literal("ready") }),
  z.object({
    service: z.literal("api"),
    status: z.literal("unavailable"),
    dependency: z.enum(["database", "assessments", "reports"]),
  }),
]);

export type ApiReadiness = z.infer<typeof apiReadiness>;

export const mePath = "/api/v1/me";

export const currentUser = z.object({
  operator: z.optional(z.literal(true)),
  id: z.string(),
  name: z.string(),
  email: z.string(),
});

export type CurrentUser = z.infer<typeof currentUser>;

export * from "./workspaces";
export * from "./operations";
export * from "./tasks";
export * from "./sites";
export * from "./site-events";
export * from "./library";
export * from "./questions";
export * from "./question-csv";
export * from "./providers";
export * from "./quote-cost";
export * from "./direct-request";
export * from "./checks";
export * from "./collection";
export * from "./schedules";
export * from "./mentions";
export * from "./sources";
export * from "./page-audit";
export * from "./analysis";
export * from "./reports";
export * from "./metrics";
export * from "./breakdowns";
export * from "./competitors";
export * from "./claim-rules";
export * from "./automatic-assessments";
export * from "./activity-search";
export * from "./source-report";
export * from "./source-investigation";
export * from "./google";
export * from "./insights";
export * from "./outcome-reading";
export * from "./actions";
export * from "./notifications";
export * from "./model-routing";
export * from "./automation";
export * from "./monitoring-endpoints";
export * from "./monitoring-receipt";
export * from "./response-output";
export * from "./receipt-values";
export * from "./workflows";
export * from "./crawl";
export * from "./website-profile";
export * from "./inventory";
export * from "./qualification";
export * from "./setup-github";
export * from "./setup";

export * from "./native";
export * from "./identity";
export * from "./inspection";
export * from "./search-intelligence";
export * from "./search-setup";
export * from "./search-monitor";
export * from "./keyword-provider";
export * from "./keywords";
export * from "./model-judgments";
export * from "./research";
export * from "./content";
export * from "./article-evidence";
export * from "./article-writer";
export * from "./articles";
export * from "./article-submission";
export * from "./editorial";
