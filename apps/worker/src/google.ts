import type { readGoogleConfig } from "@repo/config";
import type { googleRunner } from "@repo/db";
import {
  googleBatch,
  GoogleError,
  inspectPage,
  withGoogleAccess,
} from "@repo/google";

export type GoogleImport = {
  runner: ReturnType<typeof googleRunner>;
  credentials: NonNullable<ReturnType<typeof readGoogleConfig>>;
};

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
        const result = await googleBatch(token, request);
        if (request.report === "pairs" && request.inspectionPages?.length) {
          result.inspections = await Promise.all(
            request.inspectionPages.map((page) =>
              inspectPage(token, request.property, page),
            ),
          );
        }
        return result;
      },
    );
    await runner.complete(job, batch);
  } catch (error) {
    await runner.fail(job, error instanceof GoogleError ? error.kind : "retry");
    if (!(error instanceof GoogleError))
      throw new Error("Google import failed", { cause: error });
  }
}
