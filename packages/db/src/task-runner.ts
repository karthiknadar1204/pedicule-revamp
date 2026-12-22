import { sql } from "drizzle-orm";
import type { Database } from "./index";

export function taskRunner({ db }: Database) {
  async function leaseDeliveries() {
    const { rows } = await db.execute<{ taskId: string; version: number }>(
      sql`select task_id as "taskId", version from pedicule.lease_deliveries()`,
    );
    return rows;
  }

  async function trackDelivery(id: string, version: number, sent: boolean) {
    await db.execute(
      sql`select pedicule.track_delivery(${id},${version},${sent})`,
    );
  }

  async function claim(id: string) {
    const { rows } = await db.execute<{ version: number | null }>(
      sql`select pedicule.claim_task(${id}) as version`,
    );
    return rows[0]?.version ?? null;
  }

  async function completeSummary(id: string, version: number) {
    const { rows } = await db.execute<{ saved: boolean }>(
      sql`select pedicule.finish_summary(${id},${version},false) as saved`,
    );
    return rows[0]?.saved === true;
  }

  async function failAttempt(id: string, version: number) {
    await db.execute(
      sql`select pedicule.finish_summary(${id},${version},true)`,
    );
  }

  return {
    leaseDeliveries,
    trackDelivery,
    claim,
    completeSummary,
    failAttempt,
  };
}
