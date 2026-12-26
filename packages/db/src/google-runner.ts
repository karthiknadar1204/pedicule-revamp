import type {
  GoogleBatch,
  GoogleFailure,
  GoogleRefresh,
  GoogleProperty,
  GoogleRequest,
  GoogleTokens,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import type { Database } from "./index";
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
  async function complete({ linkId, lease }: GoogleJob, batch: GoogleBatch) {
    const { rows } = await db.execute<{ ok: boolean }>(
      sql`select pedicule.complete_google(${linkId},${lease},${JSON.stringify(batch)}::jsonb) as ok`,
    );
    return rows[0]?.ok === true;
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

  async function repair(
    { linkId, lease }: GoogleJob,
    property: GoogleProperty,
  ) {
    const { rows } = await db.execute<{ ok: boolean }>(
      sql`select pedicule.repair_google(${linkId},${lease},${JSON.stringify(property)}::jsonb) as ok`,
    );
    return rows[0]?.ok === true;
  }

  return { db, due, claim, complete, fail, refresh, repair };
}
