import type { KeywordCountry } from "@repo/contracts";
import { sql } from "drizzle-orm";
import type { Database } from "./index";
import type { KeywordStep } from "./keyword-schema";
import { confirmDrops, rankMicros } from "./rank-tracking";
import { openCredential, type EncryptedKey } from "./provider-credentials";

type Claim = {
  id: string;
  lease: string;
  domain: string;
  country: KeywordCountry;
  createdAt: string;
  steps: KeywordStep[];
  key: EncryptedKey;
};
export type KeywordJob = Omit<Claim, "key"> & { credential: string };
type Stop = "uncertain" | "partial";

function checkpoint(
  steps: KeywordStep[],
  domain: string,
  stop: Stop | undefined,
) {
  if (!stop) confirmDrops(steps, domain);
  const checks = stop
    ? 0
    : steps.reduce((n, s) => n + (s.verifyDrop?.length ?? 0), 0);
  const receipts = steps.flatMap((step) => step.receipts);
  const unpaid = steps.filter((s) => !s.receipts.length);
  const pending = receipts.some((r) => r.status === "pending");
  const held =
    stop === "partial"
      ? []
      : stop === "uncertain"
        ? unpaid.slice(0, 1)
        : unpaid;
  const status =
    stop ??
    (unpaid.length || pending
      ? "running"
      : receipts.some((r) => r.status === "failed")
        ? "partial"
        : "complete");
  return {
    steps,
    status,
    reservedMicros: held.reduce(
      (sum, s) => sum + s.estimate,
      checks * rankMicros(100),
    ),
    reservedUnits: held.reduce(
      (sum, s) => sum + (s.operation === "rank" ? s.keywords.length : 1),
      checks,
    ),
    spentMicros: receipts.reduce((sum, r) => sum + r.costMicros, 0),
    spentUnits: receipts.length,
    delay: pending ? 30 : 0,
  };
}

export function keywordRunner({ db }: Database, vaultKey: string) {
  async function due() {
    const { rows } = await db.execute<{ id: string }>(
      sql`select pedicule.due_keywords() as id`,
    );
    return rows.map((row) => row.id);
  }
  async function save(
    {
      id,
      lease,
      steps,
      domain,
    }: Pick<Claim, "id" | "lease" | "steps" | "domain">,
    stop?: Stop,
  ) {
    const state = checkpoint(steps, domain, stop);
    const { rows } = await db.execute<{ ok: boolean }>(
      sql`select pedicule.save_keywords(${id},${lease},${JSON.stringify(state)}::jsonb) as ok`,
    );
    return rows[0]?.ok === true;
  }
  async function claim(id: string): Promise<KeywordJob | null> {
    const { rows } = await db.execute<{ job: Claim | null }>(
      sql`select pedicule.claim_keywords(${id}) as job`,
    );
    const job = rows[0]?.job;
    if (!job) return null;
    const { key, ...payload } = job;
    try {
      return { ...payload, credential: openCredential(key, vaultKey) };
    } catch {
      await save(payload, "partial");
      return null;
    }
  }
  return { due, claim, save };
}
