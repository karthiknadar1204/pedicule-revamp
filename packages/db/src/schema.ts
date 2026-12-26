import { pgTable, timestamp, varchar } from "drizzle-orm/pg-core";

export const apiBuilds = pgTable("api_builds", {
  revision: varchar("revision", { length: 128 }).primaryKey(),
  registeredAt: timestamp("registered_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  observedAt: timestamp("observed_at", { withTimezone: true }),
  workflowObservedAt: timestamp("workflow_observed_at", { withTimezone: true }),
});

export * from "./auth-schema";
export * from "./workspace-schema";
export * from "./task-schema";
export * from "./site-schema";
export * from "./library-schema";
export * from "./provider-schema";
export * from "./check-schema";
export * from "./schedule-schema";
export * from "./analysis-schema";
export * from "./report-schema";
export * from "./competitor-schema";
export * from "./assessment-schema";
export * from "./page-schema";
export * from "./google-schema";
export * from "./site-event-schema";
export * from "./insight-schema";
export * from "./action-schema";
export * from "./slack-schema";
export * from "./notification-schema";
export * from "./agent-schema";
export * from "./verification-schema";
export * from "./workflow-schema";
export * from "./inventory-schema";
export * from "./model-schema";
export * from "./keyword-schema";
export * from "./research-schema";
export * from "./content-schema";
export * from "./article-schema";
