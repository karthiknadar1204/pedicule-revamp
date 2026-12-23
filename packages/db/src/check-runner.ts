import {
  extractMentions,
  extractSources,
  MENTION_RULE,
  nextDates,
  timing,
} from "@repo/contracts";
import type {
  Answer,
  Capture,
  Judgment,
  MentionEntity,
  MentionReview,
  Outcome,
  Proposals,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import { saveReceipt } from "./checkpoint";
import type { Database } from "./index";
import { processDetection } from "./insights";
import { openCredential, type EncryptedKey } from "./provider-credentials";
import type { FrozenInput } from "./check-schema";

type Claim = {
  lease: string;
  input: FrozenInput;
  receiptId: string | null;
  raw: string | null;
  receivedAt: string | null;
  credential: EncryptedKey | null;
};
type Submission =
  | { state: "pending" | "final"; id: string; raw: string }
  | { state: "rejected" | "unknown"; error: string };
type Completion = {
  outcome: Outcome;
  capture: Capture | null;
  costMicros: number | null;
  answer: (Omit<Answer, "id"> & { judgments?: Judgment[] }) | null;
  proposals: Proposals | null;
  error: string | null;
};

export function checkRunner({ db }: Database) {
  async function dueDetections() {
    const { rows } = await db.execute<{ id: string }>(
      sql`select pedicule.due_detections() as id`,
    );
    return rows.map((r) => r.id);
  }
  async function dueAnalyses() {
    const { rows } = await db.execute<{ id: string }>(
      sql`select pedicule.due_analyses() as id`,
    );
    return rows.map((r) => r.id);
  }
  async function analyze(id: string) {
    type Job = {
      answer: Omit<Answer, "id">;
      capture: Capture | null;
      entities: MentionEntity[];
      reviews: MentionReview[];
    };
    const { rows } = await db.execute<{ job: Job | null }>(
      sql`select pedicule.analysis_input(${id}) as job`,
    );
    const job = rows[0]?.job;
    if (!job) return false;
    let result: string | null;
    try {
      const mentions = extractMentions(
        job.answer.text,
        job.entities,
        job.reviews,
      );
      result = JSON.stringify({
        mentions,
        ...extractSources(job.answer, job.capture),
      });
    } catch {
      result = null;
    }
    const saved = await db.execute<{ saved: boolean }>(
      sql`select pedicule.save_analysis(${id},${result}::jsonb,${MENTION_RULE}) as saved`,
    );
    return saved.rows[0]?.saved === true;
  }
  async function scanSchedules() {
    const { rows } = await db.execute<{ id: string; due: Date; rule: unknown }>(
      sql`select * from pedicule.due_schedules()`,
    );
    let claimed = 0;
    for (const { id, due, rule } of rows) {
      const next = nextDates(timing.parse(rule), new Date(due), 1)[0]!;
      const result = await db.execute<{ taken: boolean }>(
        sql`select pedicule.take_window(${id},${new Date(due).toISOString()},${next}) as taken`,
      );
      if (result.rows[0]?.taken) claimed++;
    }
    return claimed;
  }
  async function due() {
    const { rows } = await db.execute<{ id: string }>(
      sql`select pedicule.due_checks() as id`,
    );
    return rows.map((row) => row.id);
  }
  async function claim(id: string) {
    const { rows } = await db.execute<{ job: Claim | null }>(
      sql`select pedicule.claim_check(${id}) as job`,
    );
    return rows[0]?.job ?? null;
  }
  function key(
    credential: EncryptedKey | null,
    platformKey: string | undefined,
    vaultKey: string | undefined,
  ) {
    if (!credential) return platformKey || null;
    try {
      return openCredential(credential, vaultKey);
    } catch {
      return null;
    }
  }
  async function record(id: string, lease: string, result: Submission) {
    const receipt = "id" in result ? result.id : null;
    const raw = result.state === "final" ? result.raw : null;
    const failure = "error" in result ? result.error : null;
    const { rows } = await saveReceipt(() =>
      db.execute<{ saved: boolean }>(
        sql`select pedicule.record_response(${id},${lease},${result.state},${receipt},${raw},${failure}) as saved`,
      ),
    );
    return rows[0]?.saved === true;
  }
  async function complete(id: string, lease: string, result: Completion) {
    const { rows } = await db.execute<{ saved: boolean }>(
      sql`select pedicule.complete_check(${id},${lease},${result.costMicros},${result.answer ? JSON.stringify(result.answer) : null}::jsonb,${result.proposals ? JSON.stringify(result.proposals) : null}::jsonb,${result.error},${result.outcome},${result.capture ? JSON.stringify(result.capture) : null}::jsonb) as saved`,
    );
    return rows[0]?.saved === true;
  }
  return {
    dueDetections,
    detect: (id: string) => processDetection(db, id),
    dueAnalyses,
    analyze,
    scanSchedules,
    due,
    claim,
    key,
    record,
    complete,
  };
}

export async function recordCallback(
  { db }: Database,
  eventId: string,
  externalId: string,
  kind: string,
  digest: string,
) {
  const { rows } = await db.execute<{ state: string }>(
    sql`select pedicule.openai_callback(${eventId},${externalId},${kind},${digest}) as state`,
  );
  return rows[0]?.state;
}
