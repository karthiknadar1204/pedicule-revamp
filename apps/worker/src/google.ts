import type { readGoogleConfig } from "@repo/config";
import { chooseSearchProperty } from "@repo/contracts";
import { inspectSearch } from "./search-inspections";
import type { GoogleJob, googleRunner } from "@repo/db";
import {
  googleBatch,
  GoogleError,
  googleProperties,
  withGoogleAccess,
} from "@repo/google";

export type GoogleImport = {
  runner: ReturnType<typeof googleRunner>;
  credentials: NonNullable<ReturnType<typeof readGoogleConfig>>;
};

async function repairSelection(
  token: string,
  job: GoogleJob,
  runner: GoogleImport["runner"],
) {
  const { siteUrl, property, firstSync } = job.request;
  if (!firstSync || !siteUrl) return false;
  const available = await googleProperties(token, "search");
  if (
    new URL(siteUrl).pathname === "/" &&
    available.some((p) => p.id === property.id)
  )
    return false;
  const selected = chooseSearchProperty(siteUrl, available, property.id);
  if (!selected) throw new GoogleError("forbidden");
  if (selected.id === property.id) return false;
  await runner.repair(job, selected);
  return true;
}

export async function importGoogle(
  { runner, credentials }: GoogleImport,
  linkId: string,
) {
  const job = await runner.claim(linkId);
  if (!job) return;
  try {
    const { request, tokens } = job;
    if (
      !tokens.refreshToken ||
      !tokens.services.includes(request.property.service)
    )
      throw new GoogleError("reconnect");
    const batch = await withGoogleAccess(
      credentials,
      tokens,
      false,
      (updated) => runner.refresh(job, updated),
      async (token) => {
        const totals = request.report === "totals" && request.offset === 0;
        if (totals && (await repairSelection(token, job, runner))) return null;
        const batch = await googleBatch(token, request);
        if (totals && request.fresh) await inspectSearch(token, job, runner);
        return batch;
      },
    );
    if (batch) await runner.complete(job, batch);
  } catch (error) {
    await runner.fail(job, error instanceof GoogleError ? error.kind : "retry");
    if (!(error instanceof GoogleError))
      throw new Error("Google import failed", { cause: error });
  }
}
