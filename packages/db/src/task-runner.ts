import type { SiteRead } from "@repo/contracts";
import { sql } from "drizzle-orm";
import type { Database } from "./index";

const taskQueues = {
  summary: "analysis",
  site_read: "website",
  verification: "website",
} as const;

type SiteInput =
  | { kind: "site_read"; url: string }
  | {
      kind: "verification";
      hostname: string;
      method: "dns" | "file";
      value: string;
    };
type SiteResult = SiteRead | { proof: "valid" | "missing" | "unavailable" };

export function taskRunner({ db }: Database) {
  async function leaseDeliveries() {
    const { rows } = await db.execute<{
      taskId: string;
      version: number;
      kind: keyof typeof taskQueues;
    }>(
      sql`select task_id as "taskId", version, kind from pedicule.lease_jobs()`,
    );
    return rows.map(({ taskId, version, kind }) => ({
      taskId,
      version,
      queue: taskQueues[kind],
    }));
  }

  async function trackDelivery(id: string, version: number, sent: boolean) {
    await db.execute(
      sql`select pedicule.track_delivery(${id},${version},${sent})`,
    );
  }

  async function claim(
    id: string,
    queue: (typeof taskQueues)[keyof typeof taskQueues],
  ) {
    const { rows } = await db.execute<{ version: number | null }>(
      sql`select pedicule.claim_job(${id},${queue}) as version`,
    );
    return rows[0]?.version ?? null;
  }

  async function completeSummary(id: string, version: number) {
    const { rows } = await db.execute<{ saved: boolean }>(
      sql`select pedicule.finish_summary(${id},${version},false) as saved`,
    );
    return rows[0]?.saved === true;
  }

  async function siteInput(id: string, version: number) {
    const { rows } = await db.execute<{ input: SiteInput | null }>(
      sql`select pedicule.site_input(${id},${version}) as input`,
    );
    return rows[0]?.input ?? null;
  }

  async function completeSite(
    id: string,
    version: number,
    result: SiteResult | null,
  ) {
    const payload = result === null ? null : JSON.stringify(result);
    const { rows } = await db.execute<{ saved: boolean }>(
      sql`select pedicule.finish_site(${id},${version},${payload}::jsonb) as saved`,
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
    siteInput,
    completeSite,
    failAttempt,
  };
}
