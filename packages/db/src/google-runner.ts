import type {
  GoogleBatch,
  GoogleFailure,
  GoogleRefresh,
  GoogleRequest,
  GoogleTokens,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import type { Database } from "./index";
import {
  articleProbes,
  checkImportedHealth,
  type Confirmation,
} from "./research-health";
import {
  credentials,
  saveTokens,
  type GrantCredential,
  type GrantIdentity,
} from "./google-vault";

export type GoogleJob = {
  linkId: string;
  lease: string;
  request: GoogleRequest;
  grant: GrantIdentity;
  tokens: GoogleTokens;
};
type Claim = Omit<GoogleJob, "tokens" | "grant"> & { grant: GrantCredential };

export function googleRunner({ db }: Database, vaultKey: string | undefined) {
  async function due(limit: number) {
    const { rows } = await db.execute<{ id: string }>(
      sql`select pedicule.due_google(${limit}) as id`,
    );
    return rows.map((item) => item.id);
  }

  async function claim(linkId: string): Promise<GoogleJob | null> {
    const { rows } = await db.execute<{ claim: Claim | null }>(
      sql`select pedicule.claim_google(${linkId}) as claim`,
    );
    const result = rows[0]?.claim;
    if (!result) return null;
    const { id, workspaceId, ownerId, subject, revision } = result.grant;
    try {
      if (result.request.report === "pairs" && result.request.offset === 0) {
        const { rows: due } = await db.execute<{ page: string }>(
          sql`select pedicule.article_inspections(${linkId},${result.lease}) as page`,
        );
        const pages = [
          ...due.map((d) => d.page),
          ...(result.request.inspectionPages ?? []),
        ];
        result.request.inspectionPages = [...new Set(pages)].slice(0, 8);
      }
      return {
        linkId: result.linkId,
        lease: result.lease,
        request: result.request,
        grant: { id, workspaceId, ownerId, subject, revision },
        tokens: credentials(result.grant, vaultKey),
      };
    } catch (error) {
      await fail(result, "retry");
      throw error;
    }
  }
  function probes({ linkId, lease }: GoogleJob) {
    return articleProbes(db, linkId, lease);
  }

  async function complete(
    { linkId, lease, request }: GoogleJob,
    batch: GoogleBatch,
    confirmed?: Confirmation[],
  ) {
    const statement = sql`select pedicule.complete_google(${linkId},${lease},${JSON.stringify(batch)}::jsonb) as ok`;
    if (request.report !== "pairs" || batch.next !== null) {
      const { rows } = await db.execute<{ ok: boolean }>(statement);
      return rows[0]?.ok === true;
    }
    return db.transaction(async (tx) => {
      const { rows } = await tx.execute<{ ok: boolean }>(statement);
      if (!rows[0]?.ok) return false;
      await checkImportedHealth(tx, linkId, confirmed ?? []);
      return true;
    });
  }

  async function fail(
    { linkId, lease }: Pick<GoogleJob, "linkId" | "lease">,
    reason: GoogleFailure,
  ) {
    const { rows } = await db.execute<{ ok: boolean }>(
      sql`select pedicule.fail_google(${linkId},${lease},${reason}) as ok`,
    );
    return rows[0]?.ok === true;
  }

  async function refresh(
    { linkId, lease, grant, tokens }: GoogleJob,
    updated: GoogleRefresh,
  ) {
    const { sealed, expiresAt } = saveTokens(
      grant,
      updated,
      tokens.refreshToken,
      vaultKey,
    );
    const { rows } = await db.execute<{ ok: boolean }>(
      sql`select pedicule.refresh_google(${linkId},${lease},${grant.revision},${sealed},${expiresAt.toISOString()}) as ok`,
    );
    return rows[0]?.ok === true;
  }

  return { due, claim, complete, fail, refresh, probes };
}
