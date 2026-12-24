import { projectCredential } from "./project-credential";
import { randomBytes } from "node:crypto";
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
  } as const;
  await expect(
    analysisService(api, admin, w, p, true).update(input),
  ).rejects.toMatchObject({ status: 403 });
  await expect(project.update(input)).rejects.toMatchObject({
    code: "CONNECTION_UNAVAILABLE",
  });
  const vault = randomBytes(32).toString("base64");
  const credential = await projectCredential(api, owner, w, p, "openai", vault);
  expect((await project.update(input)).status).toBe("queued");
  expect((await project.update(input)).id).toBe(requestId);
  const runner = intelligenceRunner(worker, vault);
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
  const profile = {
    positioning: job.context.description,
    audiences: ["Photographers"],
    products: ["Portfolio builder"],
    language: job.context.language,
    voice: "Direct",
    topics: ["Portfolio design"],
    facts: [],
  };
  expect(await runner.profile(job, profile)).toBe(true);
  expect(
    await intelligenceRunner(worker, vault).resume(requestId, job.lease),
  ).toMatchObject({ profile, attempts: 2 });
  expect(await runner.resume(requestId, interrupted.lease)).toBeNull();
  const calls = await Promise.allSettled([
    runner.reserve(requestId, "profile", "same", 150000),
    runner.reserve(requestId, "profile", "same", 150000),
  ]);
  expect(calls.filter((c) => c.status === "fulfilled")).toHaveLength(1);
  const reserved = required(calls.find((c) => c.status === "fulfilled")).value;
  expect(reserved.key).toBe(credential.key);
  const large = await runner.reserve(
    requestId,
    "judgment",
    "different",
    2_000_001,
  );
  await runner.settle(large.id, {
    status: "failed",
    costMicros: 1_000_001,
    receipt: { costMicros: 1_000_001 },
    output: null,
  });
  const output = { text: "{}", urls: [] };
  await runner.settle(reserved.id, {
    status: "complete",
    costMicros: 25,
    receipt: { costMicros: 25 },
    output,
  });
  expect(
    (
      await intelligenceRunner(worker, vault).reserve(
        requestId,
        "profile",
        "same",
        150000,
      )
    ).cached,
  ).toEqual(output);
  expect(
    (
      await runner.reserve(
        requestId,
        "profile",
        { current: "new-profile", legacy: "same" },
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
  await expect(
    runner.reserve(
      requestId,
      "judgment",
      { current: "new-judgment", legacy: "other" },
      12000,
    ),
  ).rejects.toThrow("incomplete");
  expect((await project.get()).calls).toHaveLength(3);
  expect((await credential.service.get()).usage.spentMicros).toBe(1_000_026);
  expect(await runner.finish(job, null, "No confirmed results.")).toBe(true);
  expect(await runner.resume(requestId, job.lease)).toBeNull();
  expect(await runner.active(grantId)).toBeUndefined();
  expect((await project.get()).status).toBe("blocked");
  await project.update({ op: "stop", requestId });
  expect(await runner.active(grantId)).toBeUndefined();
  const started = await project.update({
    ...input,
    requestId: crypto.randomUUID(),
  });
  const current = required(await runner.claim(required(started.id)));
  await expect(
    credential.service.credentials.rotate(credential.id, {
      version: credential.version,
      key: crypto.randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  expect((await project.get()).active).toBe(true);
  await credential.service.credentials.revoke(credential.id, {
    version: credential.version,
  });
  expect((await project.get()).active).toBe(false);
  expect(await runner.claim(started.id!)).toBeNull();
  expect(await runner.resume(current.id, current.lease)).toBeNull();
  await expect(
    runner.reserve(requestId, "profile", "third", 5000),
  ).rejects.toThrow("authorized");
}
