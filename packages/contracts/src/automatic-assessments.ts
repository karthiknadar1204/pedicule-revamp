import { z } from "zod/mini";
import { assessmentQuote, judgment } from "./analysis";
import { funding } from "./providers";
import { resourceId } from "./workspaces";

const mode = z.enum(["future", "saved"]);
const count = z.int().check(z.nonnegative());
const quantity = z.int().check(z.gte(1), z.lte(1000));
const selection = z.string().check(z.regex(/^[a-f0-9]{64}$/));

export const assessmentApprovalInput = z
  .strictObject({
    proof: z.optional(z.string()),
    requestKey: resourceId,
    mode,
    funding: z._default(z.literal("customer"), "customer"),
    quantity,
    selection: z.nullable(selection),
  })
  .check(
    z.refine(
      (input) => (input.mode === "saved") === (input.selection !== null),
    ),
  );

export const assessmentOverview = z.object({
  options: z.array(
    z.object({
      funding,
      quote: assessmentQuote,
      selection,
      eligible: count,
    }),
  ),
  evidence: z.array(
    z.object({
      checkId: resourceId,
      revision: count,
      judgment,
    }),
  ),
  approvals: z.array(
    z.object({
      id: resourceId,
      mode,
      funding,
      quantity,
      actorName: z.string(),
      createdAt: z.iso.datetime({ offset: true }),
      stopped: z.boolean(),
      maximumMicros: count,
      completed: count,
      pending: count,
      skipped: count,
      unknown: count,
      spentMicros: count,
      errors: z.array(z.string()),
    }),
  ),
});
export type AssessmentApprovalInput = z.infer<typeof assessmentApprovalInput>;
export type AssessmentOverview = z.infer<typeof assessmentOverview>;
