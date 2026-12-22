import type { ClaimReviewInput, Rival } from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { answers } from "./check-schema";
import { products } from "./site-schema";

const scope = () => ({
  workspaceId: uuid("workspace_id").notNull(),
  projectId: uuid("project_id").notNull(),
});
const id = () => uuid("id").defaultRandom().notNull();
const attribution = () => ({
  actorId: text("actor_id").notNull(),
  actorName: text("actor_name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .default(sql`clock_timestamp()`),
});
const subject = () => ({
  company: text("company").notNull(),
  productId: uuid("product_id").notNull(),
  market: text("market").notNull(),
  plan: text("plan").notNull(),
  attribute: text("attribute").notNull(),
  value: text("value").notNull(),
});
const answerKey = {
  foreignColumns: [answers.workspaceId, answers.projectId, answers.id] as [
    typeof answers.workspaceId,
    typeof answers.projectId,
    typeof answers.id,
  ],
};
export const competitorCandidates = pgTable(
  "competitor_candidates",
  {
    ...scope(),
    id: id(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    domain: text("domain"),
    answerId: uuid("answer_id").notNull(),
    excerpt: text("excerpt").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.projectId, t.id] }),
    unique("candidate_key").on(t.workspaceId, t.projectId, t.key),
    foreignKey({
      name: "candidate_answer",
      columns: [t.workspaceId, t.projectId, t.answerId],
      ...answerKey,
    }).onDelete("cascade"),
  ],
).enableRLS();

export const competitorReviews = pgTable(
  "competitor_reviews",
  {
    ...scope(),
    id: id().primaryKey(),
    candidateId: uuid("candidate_id").notNull(),
    ...attribution(),
    action: text("action")
      .$type<"accept" | "merge" | "exclude" | "undo" | "removeAlias">()
      .notNull(),
    before: jsonb("before").$type<Rival>(),
    after: jsonb("after").$type<Rival>(),
  },
  (t) => [
    index("candidate_history").on(
      t.workspaceId,
      t.projectId,
      t.candidateId,
      t.createdAt,
    ),
    foreignKey({
      name: "review_candidate",
      columns: [t.workspaceId, t.projectId, t.candidateId],
      foreignColumns: [
        competitorCandidates.workspaceId,
        competitorCandidates.projectId,
        competitorCandidates.id,
      ],
    }).onDelete("cascade"),
  ],
).enableRLS();

export const claims = pgTable(
  "claims",
  {
    ...scope(),
    id: id(),
    key: text("key").notNull(),
    ...subject(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.projectId, t.id] }),
    unique("claim_key").on(t.workspaceId, t.projectId, t.key),
    foreignKey({
      name: "claim_product",
      columns: [t.workspaceId, t.projectId, t.productId],
      foreignColumns: [products.workspaceId, products.projectId, products.id],
    }).onDelete("cascade"),
  ],
).enableRLS();

export const claimEvidence = pgTable(
  "claim_evidence",
  {
    ...scope(),
    claimId: uuid("claim_id").notNull(),
    answerId: uuid("answer_id").notNull(),
    start: integer("start").notNull(),
    end: integer("end").notNull(),
    excerpt: text("excerpt").notNull(),
    manual: boolean("manual").notNull(),
    observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.workspaceId, t.projectId, t.claimId, t.answerId],
    }),
    index("claim_answer").on(t.workspaceId, t.projectId, t.answerId),
    check(
      "evidence_span",
      sql`${t.start}>=0 and ${t.end}>${t.start} and length(${t.excerpt})>0`,
    ),
    foreignKey({
      name: "evidence_claim",
      columns: [t.workspaceId, t.projectId, t.claimId],
      foreignColumns: [claims.workspaceId, claims.projectId, claims.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "evidence_answer",
      columns: [t.workspaceId, t.projectId, t.answerId],
      ...answerKey,
    }).onDelete("cascade"),
  ],
).enableRLS();

export const claimReviews = pgTable(
  "claim_reviews",
  {
    ...scope(),
    id: id().primaryKey(),
    claimId: uuid("claim_id").notNull(),
    ...attribution(),
    action: text("action").$type<ClaimReviewInput["action"]>().notNull(),
    reason: text("reason").notNull(),
  },
  (t) => [
    index("claim_history").on(
      t.workspaceId,
      t.projectId,
      t.claimId,
      t.createdAt,
    ),
    foreignKey({
      name: "review_claim",
      columns: [t.workspaceId, t.projectId, t.claimId],
      foreignColumns: [claims.workspaceId, claims.projectId, claims.id],
    }).onDelete("cascade"),
  ],
).enableRLS();

export const approvedFacts = pgTable(
  "approved_facts",
  {
    ...scope(),
    id: id(),
    ...subject(),
    ...attribution(),
    source: text("source").notNull(),
    independent: boolean("independent").notNull(),
    validFrom: date("valid_from").notNull(),
    validTo: date("valid_to"),
    insteadOf: uuid("instead_of"),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.projectId, t.id] }),
    unique("fact_successor").on(t.workspaceId, t.projectId, t.insteadOf),
    check(
      "valid_fact_period",
      sql`${t.validTo} is null or ${t.validFrom}<=${t.validTo}`,
    ),
    foreignKey({
      name: "fact_product",
      columns: [t.workspaceId, t.projectId, t.productId],
      foreignColumns: [products.workspaceId, products.projectId, products.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "fact_predecessor",
      columns: [t.workspaceId, t.projectId, t.insteadOf],
      foreignColumns: [t.workspaceId, t.projectId, t.id],
    }).onDelete("cascade"),
  ],
).enableRLS();
