import { randomUUID } from "node:crypto";
import { test, expect } from "bun:test";
import {
  automationModels,
  defaultAutomationModel,
  modelTask,
  type ModelPin,
} from "@repo/contracts";
import {
  batchFingerprint,
  batchPayload,
  batchReceipt,
  batchSupported,
  resumeBatch,
  type ArticleBatch,
} from "../src/article-batch";
import { ArticleModelError, ArticleUncertain } from "../src/article-runtime";

const task = modelTask.parse({
  kind: "generate",
  format: "json",
  state: { a: "subject", b: [2, 3] },
  instructions: "Give the article title.",
  search: false,
  maxOutputTokens: 400,
});
const openai: ModelPin = {
  ...defaultAutomationModel,
  connectionId: randomUUID(),
  version: 1,
};
const anthropic: ModelPin = {
  supplier: "anthropic",
  model: automationModels.find((m) => m.supplier === "anthropic")!.model,
  connectionId: randomUUID(),
  version: 1,
};
const batch: ArticleBatch = {
  route: openai,
  key: randomUUID(),
  id: "batch_test",
  effort: "low",
  status: "pending",
  fingerprint: batchFingerprint(task, "writer"),
  startedAt: new Date().toISOString(),
  attempts: [],
};
const claude: ArticleBatch = {
  ...batch,
  id: "msgbatch_test",
  route: anthropic,
};
const answer = '{"title":"Scale drawings"}';
const output = {
  custom_id: batch.key,
  response: {
    status_code: 200,
    body: {
      id: "resp_one",
      model: openai.model,
      object: "response",
      status: "completed",
      output: [
        {
          type: "message",
          role: "assistant",
          status: "completed",
          content: [{ type: "output_text", text: answer, annotations: [] }],
        },
      ],
      usage: {
        input_tokens: 1000,
        output_tokens: 1000,
        total_tokens: 2000,
        input_tokens_details: { cached_tokens: 0 },
      },
    },
  },
};

test("Only supported generation routes enter discounted processing", () => {
  expect(batchSupported(anthropic, task, "planner")).toBe(true);
  expect(batchSupported(anthropic, task, "extractor")).toBe(true);
  expect(batchSupported(anthropic, task, "illustrator")).toBe(true);
  expect(batchSupported(anthropic, task, "judge")).toBe(false);
  expect(batchSupported(openai, task, "planner")).toBe(false);
  expect(batchSupported(openai, task, "writer")).toBe(true);
  const gemini = automationModels.find((m) => m.supplier === "google")!;
  expect(
    batchSupported(
      { ...openai, model: gemini.model, supplier: gemini.supplier },
      task,
      "writer",
    ),
  ).toBe(false);
});

test("One Responses request per expiring file, one Messages request per batch", async () => {
  const file = batchPayload(batch, task);
  if (typeof file === "string") throw new Error("Expected a file upload.");
  expect(file.get("purpose")).toBe("batch");
  expect(file.get("expires_after[seconds]")).toBe("172800");
  const blob = file.get("file");
  if (!(blob instanceof Blob)) throw new Error("Missing input.");
  const line = await blob.text();
  expect(line.trim().split("\n")).toHaveLength(1);
  expect(JSON.parse(line)).toMatchObject({
    method: "POST",
    custom_id: batch.key,
    url: "/v1/responses",
    body: { model: openai.model, store: false, max_output_tokens: 400 },
  });
  const request = batchPayload(claude, task);
  if (typeof request !== "string")
    throw new Error("Expected a Messages batch.");
  expect(JSON.parse(request)).toMatchObject({
    requests: [
      {
        custom_id: batch.key,
        params: {
          model: anthropic.model,
          max_tokens: 400,
          messages: [{ role: "user", content: JSON.stringify(task.state) }],
        },
      },
    ],
  });
});

test("Verified receipts use discounted prices and preserve model and usage validation", () => {
  const row = batchReceipt(batch, task, JSON.stringify(output));
  expect(row.failure).toBeNull();
  expect(row.usage?.costMicros).toBe(2625);
  const result = {
    type: "succeeded",
    message: {
      type: "message",
      role: "assistant",
      id: "msg_one",
      model: anthropic.model,
      stop_reason: "end_turn",
      content: [{ type: "text", text: answer }],
      usage: { input_tokens: 1000, output_tokens: 1000 },
    },
  };
  const raw = JSON.stringify({ custom_id: batch.key, result });
  const message = batchReceipt(claude, task, raw);
  expect(message.text).toBe(answer);
  expect(message.usage?.costMicros).toBe(3000);
  expect(() => batchReceipt(claude, task, raw + "\n" + raw)).toThrow(
    ArticleUncertain,
  );
  expect(() =>
    batchReceipt(
      batch,
      task,
      JSON.stringify({ ...output, custom_id: randomUUID() }),
    ),
  ).toThrow(ArticleUncertain);
  expect(() =>
    batchReceipt(batch, task, JSON.stringify(output).replace("2000", "2001")),
  ).toThrow(ArticleUncertain);
});

test("Resume keeps task identity through JSONB ordering and refuses duplicate or mismatched submissions", () => {
  const reordered = batchFingerprint(
    { ...task, state: { b: [2, 3], a: "subject" } },
    "writer",
  );
  expect(reordered).toBe(batch.fingerprint);
  expect(resumeBatch(batch, batch.key, reordered)).toBeNull();
  expect(() =>
    resumeBatch({ ...batch, status: "submitting" }, batch.key, reordered),
  ).toThrow(ArticleUncertain);
  expect(() =>
    resumeBatch({ ...batch, status: "cancelled" }, batch.key, reordered),
  ).toThrow(ArticleModelError);
  expect(() =>
    resumeBatch(batch, batch.key, batchFingerprint(task, "planner")),
  ).toThrow(ArticleUncertain);
  const receipt = batchReceipt(batch, task, JSON.stringify(output));
  const result = resumeBatch(
    { ...batch, status: "completed", attempts: [receipt] },
    batch.key,
    reordered,
  );
  expect(result?.responseId).toBe("resp_one");
});

test("Distinguish unbilled expiration from a billed truncated result", () => {
  const expired = batchReceipt(
    batch,
    task,
    JSON.stringify({ custom_id: batch.key, error: { code: "batch_expired" } }),
  );
  expect(expired.failure).toBe("rejected");
  expect(expired.usage).toBeNull();
  const result = {
    type: "succeeded",
    message: {
      id: "msg_one",
      role: "assistant",
      type: "message",
      model: anthropic.model,
      stop_reason: "max_tokens",
      content: [],
      usage: { input_tokens: 1000, output_tokens: 400 },
    },
  };
  const truncated = batchReceipt(
    claude,
    task,
    JSON.stringify({ custom_id: batch.key, result }),
  );
  expect(truncated.failure).toBe("truncated");
  expect(truncated.usage?.costMicros).toBeGreaterThan(0);
});
