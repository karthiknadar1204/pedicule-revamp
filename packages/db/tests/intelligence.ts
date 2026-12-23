import { expect } from "bun:test";
import type { CurrentUser } from "@repo/contracts";
import { analysisService, intelligenceRunner, type Database } from "../src";
import { required } from "../src/tenant";
export async function verifyAnalysis(
  api: Database,
  worker: Database,
  owner: CurrentUser,
  admin: CurrentUser,
  w: string,
  p: string,
  grantId: string,
) {
  const project = analysisService(api, owner, w, p, true);
  const requestId = crypto.randomUUID();
  const input = {
    op: "start",
    requestId,
    grantId,
    limitMicros: 200000,
  } as const;
  await expect(
    analysisService(api, admin, w, p, true).update(input),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    project.update({ ...input, limitMicros: 25000000 }),
  ).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });
  expect((await project.update(input)).status).toBe("queued");
  expect((await project.update(input)).id).toBe(requestId);
  const runner = intelligenceRunner(worker);
  expect(await runner.due()).toContain(requestId);
  const interrupted = required(await runner.claim(requestId));
  expect(await runner.retry(interrupted)).toBe(true);
  expect(await runner.retry(interrupted)).toBe(false);
  expect(await runner.finish(interrupted, null, "late")).toBe(false);
  expect(await runner.due()).not.toContain(requestId);
  await worker.db.$client.query(
    "update content_intelligence set due_at=now() where id=$1",
    [requestId],
  );
  const job = required(await runner.claim(requestId));
  expect(job.attempts).toBe(2);
  expect(await runner.claim(requestId)).toBeNull();
  expect(job.context.site).toBe("https://studio.example.org/");
  const calls = await Promise.allSettled([
    runner.reserve(requestId, "profile", "same", 150000),
    runner.reserve(requestId, "profile", "same", 150000),
  ]);
  expect(calls.filter((c) => c.status === "fulfilled")).toHaveLength(1);
  const reserved = required(calls.find((c) => c.status === "fulfilled")).value;
  await expect(
    runner.reserve(requestId, "judgment", "different", 51000),
  ).rejects.toThrow("budget");
  const output = { text: "{}", urls: [] };
  await runner.settle(reserved.id, {
    status: "complete",
    costMicros: 25,
    receipt: { costMicros: 25 },
    output,
  });
  expect(
    (
      await intelligenceRunner(worker).reserve(
        requestId,
        "profile",
        "same",
        150000,
      )
    ).cached,
  ).toEqual(output);
  const other = await runner.reserve(requestId, "judgment", "other", 12000);
  await runner.settle(other.id, {
    status: "uncertain",
    costMicros: 0,
    receipt: null,
    output: null,
  });
  await expect(
    runner.reserve(requestId, "judgment", "other", 12000),
  ).rejects.toThrow("incomplete");
  expect((await project.get()).calls).toHaveLength(2);
  expect(await runner.finish(job, null, "No confirmed results.")).toBe(true);
  expect(await runner.active(grantId)).toBeUndefined();
  expect((await project.get()).status).toBe("blocked");
  await project.update({ op: "stop", requestId });
  expect(await runner.active(grantId)).toBeUndefined();
  await expect(
    runner.reserve(requestId, "profile", "third", 5000),
  ).rejects.toThrow("authorized");
}
