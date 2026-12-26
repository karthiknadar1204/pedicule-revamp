import type { GoogleInspection } from "@repo/contracts";
import {
  inspectionPlan,
  inspectionResults,
  zeroCandidates,
  inspectionContext,
  recordInspections,
  type GoogleJob,
  type googleRunner,
} from "@repo/db";
import { confirmZeroImpressions, inspectPage } from "@repo/google";

export async function inspectSearch(
  token: string,
  job: GoogleJob,
  runner: ReturnType<typeof googleRunner>,
) {
  try {
    const ctx = await inspectionContext(runner, job);
    if (!ctx) return;
    const property = job.request.property;
    const { next, prior } = inspectionPlan(ctx, property);
    const batch: GoogleInspection[] = [];
    const pages = next.values();
    async function inspect() {
      for (const page of pages)
        batch.push(await inspectPage(token, property, page));
    }
    await Promise.all(
      Array.from({ length: Math.min(4, next.length) }, inspect),
    );
    const result = inspectionResults(prior, batch);
    const candidates = zeroCandidates(ctx, result.pages, Date.now());
    const confirmed = result.issue
      ? []
      : await confirmZeroImpressions(token, property, candidates);
    await recordInspections(runner, job, {
      ...result,
      confirmed,
      checkedAt: new Date().toISOString(),
    });
  } catch {
    console.warn(
      JSON.stringify({
        event: "search_inspections_unavailable",
        linkId: job.linkId,
      }),
    );
  }
}
