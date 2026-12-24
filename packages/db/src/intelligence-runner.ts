import {
  modelCost,
  defaultAutomationModel,
  type ModelPin,
  type ModelRole,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import type { Database } from "./index";
import { saveReceipt } from "./checkpoint";
import { openCredential, type EncryptedKey } from "./provider-credentials";
import type { AnalysisContext } from "./intelligence";

type Claim = {
  attempts: number;
  due_at: Date | null;
  id: string;
  lease: string;
  context: AnalysisContext;
  profile: object | null;
};
type Reservation = {
  id: string;
  cached: { text: string; urls: string[] } | null;
};
type Completion = {
  status: "complete" | "failed" | "uncertain" | "rejected";
  costMicros: number;
  receipt: object | null;
  output: Reservation["cached"];
};
export function intelligenceRunner({ db }: Database, vaultKey: string) {
  async function due() {
    const { rows } = await db.execute<{ id: string }>(
      sql`SELECT id FROM content_intelligence WHERE due_at<=now() ORDER BY due_at LIMIT 6`,
    );
    return rows.map((r) => r.id);
  }
  async function claim(id: string) {
    const { rows } = await db.execute<Claim>(sql`
   UPDATE content_intelligence SET attempts=attempts+1,lease=gen_random_uuid(),
    due_at=case when attempts<3 then now()+interval '10 minutes' end,
    error=case when attempts>=3 then 'Analysis was interrupted. Check the call history before restarting.' end
   WHERE id=${id} AND due_at<=now()
   RETURNING id,lease,context,profile,due_at,attempts`);
    const job = rows[0];
    return job?.due_at ? job : null;
  }
  async function resume(id: string, lease: string) {
    const { rows } = await db.execute<Claim & { previous: unknown }>(sql`
      SELECT id,lease,context,profile,due_at,attempts,
        CASE WHEN research->>'phase'='evaluating' THEN discovery END as previous FROM content_intelligence
      WHERE id=${id} AND lease=${lease} AND due_at>clock_timestamp()`);
    return rows[0] ?? null;
  }
  async function active(grant: string, briefId?: string) {
    return (
      await db.execute<{ id: string; profile: object; ready: boolean }>(sql`
    SELECT id,profile,discovery is not null as ready FROM content_intelligence WHERE grant_id=${grant} AND error IS NULL AND (research IS NULL OR (research->>'mode'='continuous' AND research->>'phase'='waiting')
      OR (research->>'mode'='once' AND research->>'phase'='evidence'
        AND research->>'preparePlan'='true' AND research->>'evidenceBrief'=${briefId ?? null}::text))`)
    ).rows[0];
  }
  async function retry(job: Claim) {
    const { rowCount } = await db.execute(sql`UPDATE content_intelligence
       SET due_at=now()+interval '15 seconds' * attempts,lease=null
       WHERE id=${job.id} AND lease=${job.lease} AND due_at>now() AND attempts<3`);
    return rowCount === 1;
  }
  async function profile(job: Claim, result: object) {
    const { rowCount } =
      await db.execute(sql`UPDATE content_intelligence SET profile=${JSON.stringify(result)}::jsonb
   WHERE id=${job.id} AND lease=${job.lease} AND due_at>now()`);
    return rowCount === 1;
  }
  async function finish(
    job: Claim,
    discovery: object | null,
    message: string | null,
  ) {
    const { rowCount } =
      await db.execute(sql`UPDATE content_intelligence SET discovery=${discovery && JSON.stringify(discovery)}::jsonb,
    due_at=null,lease=null,error=${message} WHERE id=${job.id} AND lease=${job.lease} AND due_at>now()`);
    return rowCount === 1;
  }
  async function reserve(
    id: string,
    stage: string,
    identity: string | { current: string; legacy: string },
    amount:
      number | { inputTokens: number; outputTokens: number; searches: number },
    selection?: { role: ModelRole; index: number; lease?: string },
  ): Promise<
    Reservation & { key: string | null; route?: ModelPin; fallback?: boolean }
  > {
    const { current: fingerprint, legacy } =
      typeof identity === "string"
        ? { current: identity, legacy: identity }
        : identity;
    return db.transaction(async (tx) => {
      if (selection?.lease) {
        const active =
          await tx.execute(sql`update content_intelligence set due_at=now()+interval '10 minutes'
          where id=${id} and lease=${selection.lease} and due_at>clock_timestamp()`);
        if (active.rowCount !== 1) throw new Error("Discovery lease expired.");
      }
      const role = selection?.role ?? "discovery";
      const index = selection?.index ?? 0;
      const run = (
        await tx.execute<{
          credential: (EncryptedKey & { models: string[] }) | null;
          routes: ModelPin[] | null;
        }>(sql`
     SELECT CASE WHEN context ? 'modelRoutes' THEN pedicule.analysis_route(id,${role},${index})
     ELSE pedicule.analysis_credential(id) END as credential,context->'modelRoutes'->${role}::text as routes
     FROM content_intelligence WHERE id=${id} FOR UPDATE`)
      ).rows[0];
      if (!run) throw new Error("Analysis is no longer authorized.");
      const credential = run.credential;
      if (!credential) throw new Error("Project model connection unavailable.");
      const route = run.routes?.[index] ?? {
        ...defaultAutomationModel,
        connectionId: credential.id,
        version: credential.version,
      };
      if (
        credential.supplier !== route.supplier ||
        credential.version !== route.version ||
        credential.id !== route.connectionId ||
        !credential.models.includes(route.model)
      )
        throw new Error("Project model connection unavailable.");
      const previous = (
        await tx.execute<Reservation & { status: string; model: string }>(sql`
     SELECT id,result as cached,status,receipt->>'model' as model FROM intelligence_calls WHERE analysis_id=${id} AND fingerprint IN (${fingerprint},${legacy}) AND status<>'rejected'
     ORDER BY (status='complete'),created_at DESC LIMIT 1`)
      ).rows[0];
      if (previous?.cached && previous.status === "complete")
        return {
          ...previous,
          key: null,
          route: run.routes?.find((r) => r.model === previous.model) ?? route,
        };
      if (previous)
        throw new Error(
          "A request for this step is incomplete. Check the receipt before retrying.",
        );
      const key = openCredential(credential, vaultKey);
      const reserveMicros =
        typeof amount === "number"
          ? amount
          : modelCost(route, { ...amount, cachedTokens: 0 }, false);
      const { rows } = await tx.execute<{
        id: string;
      }>(sql`INSERT INTO intelligence_calls(analysis_id,stage,fingerprint,reserved_micros)
      VALUES(${id},${stage},${fingerprint},${reserveMicros}) RETURNING id`);
      return {
        id: rows[0]!.id,
        cached: null,
        key,
        route,
        fallback: !!run.routes?.[1],
      };
    });
  }
  async function settle(
    id: string,
    { status, costMicros, receipt, output }: Completion,
  ) {
    const { rows } = await saveReceipt(() =>
      db.execute<{ ok: boolean }>(sql`
   SELECT pedicule.save_analysis_call(${id},${status},${costMicros},${receipt && JSON.stringify(receipt)}::jsonb,${output && JSON.stringify(output)}::jsonb) ok`),
    );
    if (!rows[0]?.ok)
      throw new Error("Analysis receipt could not be recorded.");
  }
  return {
    due,
    claim,
    resume,
    retry,
    active,
    profile,
    finish,
    reserve,
    settle,
  };
}
