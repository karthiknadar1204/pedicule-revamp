import { sql } from "drizzle-orm";
import type { Database } from "./index";
import { saveReceipt } from "./checkpoint";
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
export function intelligenceRunner({ db }: Database) {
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
  async function active(grant: string) {
    return (
      await db.execute<{ id: string; profile: object; ready: boolean }>(sql`
    SELECT id,profile,discovery is not null as ready FROM content_intelligence WHERE grant_id=${grant} AND error IS NULL`)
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
    fingerprint: string,
    amount: number,
  ): Promise<Reservation> {
    return db.transaction(async (tx) => {
      const run = (
        await tx.execute<{ limit: number; units: number }>(sql`
     SELECT limit_micros as "limit",limit_units as units FROM content_intelligence WHERE id=${id} FOR UPDATE`)
      ).rows[0];
      if (!run) throw new Error("Analysis is no longer authorized.");
      const previous = (
        await tx.execute<Reservation & { status: string }>(sql`
     SELECT id,result as cached,status FROM intelligence_calls WHERE analysis_id=${id} AND fingerprint=${fingerprint} AND status<>'rejected'`)
      ).rows[0];
      if (previous?.cached && previous.status === "complete") return previous;
      if (previous)
        throw new Error(
          "A request for this step is incomplete. Check the receipt before retrying.",
        );
      const totals = (
        await tx.execute<{ amount: number; units: number }>(sql`
      SELECT coalesce(sum(reserved_micros+spent_micros),0)::int amount,count(*)::int units FROM intelligence_calls WHERE analysis_id=${id} AND status<>'rejected'`)
      ).rows[0]!;
      if (totals.amount + amount > run.limit || totals.units >= run.units)
        throw new Error("Analysis budget reached.");
      const { rows } = await tx.execute<{
        id: string;
      }>(sql`INSERT INTO intelligence_calls(analysis_id,stage,fingerprint,reserved_micros)
      VALUES(${id},${stage},${fingerprint},${amount}) RETURNING id`);
      return { id: rows[0]!.id, cached: null };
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
  return { due, claim, retry, active, profile, finish, reserve, settle };
}
