import type { WriterTask } from "@repo/contracts";
import { and, eq } from "drizzle-orm";
import { executionPlan } from "./automation";
import { unconfirmed } from "./model-provider";
import { articleRuns as runs, type ArticleRun } from "./article-schema";
import { type Tx, required } from "./tenant";
import { matches, type ProviderScope } from "./provider-targets";
import { executionRoles } from "@repo/contracts";

export async function articleTaskAnswer(
  tx: Tx,
  scope: ProviderScope,
  row: ArticleRun,
  pending: WriterTask,
  answer: string,
) {
  const task = pending.task;
  if (task.kind !== "generate") throw new Error("Unexpected review task");
  const text = answer
    .trim()
    .replace(/^```(?:json|markdown|svg|xml)?\s*\n([\s\S]*?)\n```$/i, "$1")
    .trim();
  const where = and(matches(scope, runs), eq(runs.id, row.id));
  let valid = !!text;
  if (task.format === "json") {
    try {
      valid = typeof JSON.parse(text) === "object" && text !== "null";
    } catch {
      valid = false;
    }
  }
  if (task.format === "svg") valid = /^<svg[\s>]/i.test(text);
  if (!valid) {
    const failed = !!pending.error;
    const message = "Return a valid " + task.format + " response.";
    await tx
      .update(runs)
      .set({
        updatedAt: new Date(),
        task: { ...pending, error: message },
        ...(failed
          ? { status: "failed" as const, reason: message, nextAt: null }
          : {}),
      })
      .where(where);
    return {
      status: failed ? ("failed" as const) : ("retry" as const),
      message,
    };
  }
  const role = required(executionRoles.find((r) => r === pending.role));
  const plan = required(await executionPlan(tx, scope, role));
  const memo = row.memo;
  memo[pending.step] = {
    answer: {
      ...unconfirmed(plan.primary, 0, null),
      failure: null,
      actualModel: "agent",
      responseId: pending.id,
      text,
    },
    receipts: [
      {
        step: pending.step,
        provider: "agent",
        id: pending.id,
        costMicros: 0,
        status: "complete",
      },
    ],
  };
  await tx
    .update(runs)
    .set({
      updatedAt: new Date(),
      nextAt: new Date(),
      memo,
      task: null,
      status: "queued",
      reason: null,
    })
    .where(where);
  return {
    status: "submitted" as const,
    message: "Article queued for continuation.",
  };
}
