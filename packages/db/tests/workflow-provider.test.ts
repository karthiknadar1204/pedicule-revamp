import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { automationModels, defaultUtilityModel } from "@repo/contracts";
import {
  verificationPayload,
  workflowProvider,
  workflowReceipt,
  type ProviderCall,
} from "../src/workflow-provider";

function call(supplier: "openai" | "anthropic" | "google"): ProviderCall {
  const model = automationModels.find(
    (m) =>
      m.supplier === supplier &&
      (supplier !== "openai" || m.model === defaultUtilityModel.model),
  )!;
  return {
    operationId: randomUUID(),
    key: randomUUID(),
    supplier,
    model: model.model,
    proof: randomUUID(),
    price: {
      id: randomUUID(),
      currency: "USD",
      input: model.input * 1000,
      output: model.output * 1000,
      observation: 0,
      search: 0,
      judgment: 0,
      rendering: 0,
    },
  };
}

function response({ operationId, proof, model }: ProviderCall) {
  return {
    object: "response",
    id: "resp_" + randomUUID(),
    status: "completed",
    model,
    metadata: { operationId, proof },
    output: [
      {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: "OK" }],
      },
    ],
    usage: {
      input_tokens: 100,
      output_tokens: 2,
      input_tokens_details: { cached_tokens: 50 },
    },
  };
}

test("OpenAI stores the verification prompt and binds the receipt to the original operation", () => {
  const original = call("openai");
  const data = response(original);
  const payload = verificationPayload(original);
  expect(payload).toMatchObject({
    background: true,
    store: true,
    model: original.model,
    metadata: data.metadata,
  });
  expect(JSON.stringify(payload)).not.toContain(original.key);
  const accepted = workflowReceipt(original, null, 200, data);
  expect(accepted).toEqual({
    status: "accepted",
    valid: true,
    responseId: data.id,
    usage: {
      inputTokens: 100,
      outputTokens: 2,
      cachedTokens: 50,
      searchCalls: 0,
      costMicros: 14,
    },
  });
  expect(workflowReceipt(original, data.id, 200, data)).toEqual(accepted);
  for (const change of [
    { id: "resp_" + randomUUID() },
    { metadata: undefined },
    { metadata: { ...data.metadata, operationId: randomUUID() } },
    { metadata: { ...data.metadata, proof: randomUUID() } },
    { model: "other" },
    { usage: null },
  ]) {
    expect(
      workflowReceipt(original, data.id, 200, { ...data, ...change }),
    ).toEqual({ status: "uncertain" });
  }
  for (const status of ["queued", "in_progress"]) {
    expect(
      workflowReceipt(original, null, 200, { ...data, status, usage: null }),
    ).toEqual({
      status: "pending",
      responseId: data.id,
    });
  }
});

test("unusable model output preserves a verified receipt while invalid accounting stays uncertain", () => {
  const original = call("openai");
  const data = response(original);
  for (const change of [
    { status: "incomplete" },
    { output: [] },
    { output: [{ type: "message", role: "assistant", content: null }] },
    { tool_usage: { web_search: { num_requests: 1 } } },
  ]) {
    expect(
      workflowReceipt(original, data.id, 200, { ...data, ...change }),
    ).toMatchObject({
      status: "accepted",
      responseId: data.id,
      valid: false,
      usage: { inputTokens: 100 },
    });
  }
  for (const change of [
    { usage: { ...data.usage, input_tokens: 20 } },
    { output: null },
    { usage: { ...data.usage, output_tokens: -1 } },
    { id: "resp_" + original.key },
  ]) {
    expect(
      workflowReceipt(original, null, 200, { ...data, ...change }),
    ).toEqual({ status: "uncertain" });
  }
});

test("only an explicit pre-acceptance rate limit allows resubmission", () => {
  const original = call("openai");
  const data = response(original);
  const limited = { error: { code: "rate_limit_exceeded" } };
  expect(workflowReceipt(original, null, 429, { error: {} })).toEqual({
    status: "uncertain",
  });
  expect(
    workflowReceipt(call("anthropic"), null, 429, {
      error: { type: "rate_limit_error" },
    }),
  ).toEqual({ status: "retry" });
  expect(
    workflowReceipt(call("google"), null, 429, {
      error: { status: "RESOURCE_EXHAUSTED" },
    }),
  ).toEqual({ status: "retry" });
  expect(workflowReceipt(original, null, 429, limited)).toEqual({
    status: "retry",
  });
  expect(
    workflowReceipt(original, null, 429, {
      error: { code: "insufficient_quota" },
    }),
  ).toEqual({ status: "rejected" });
  expect(workflowReceipt(original, null, 403, limited)).toEqual({
    status: "rejected",
  });
  for (const status of [401, 403, 404, 408, 429, 500, 503]) {
    expect(workflowReceipt(original, data.id, status, limited)).toEqual({
      status: "uncertain",
    });
    expect(
      workflowReceipt(original, null, status, { ...limited, id: data.id }),
    ).toEqual({ status: "uncertain" });
    expect(workflowReceipt(original, null, status, null)).toEqual({
      status: "uncertain",
    });
  }
  expect(workflowReceipt(original, null, 500, limited)).toEqual({
    status: "uncertain",
  });
});

test("direct Gemini and Anthropic receipts use their own response shapes and never trigger an OpenAI lookup", async () => {
  const google = call("google");
  const anthropic = call("anthropic");
  const googleReply = {
    responseId: randomUUID(),
    modelVersion: google.model + "-001",
    candidates: [
      { finishReason: "STOP", content: { parts: [{ text: "OK" }] } },
    ],
    usageMetadata: { promptTokenCount: 100, totalTokenCount: 102 },
  };
  const claudeReply = {
    id: randomUUID(),
    type: "message",
    role: "assistant",
    model: anthropic.model,
    stop_reason: "end_turn",
    content: [{ type: "text", text: "OK" }],
    usage: { input_tokens: 100, output_tokens: 2 },
  };
  for (const [original, data] of [
    [google, googleReply],
    [anthropic, claudeReply],
  ] as const) {
    expect(workflowReceipt(original, null, 200, data)).toMatchObject({
      status: "accepted",
      valid: true,
      usage: { inputTokens: 100, outputTokens: 2 },
    });
    expect(verificationPayload(original)).not.toHaveProperty("metadata");
    expect(
      await workflowProvider.recover(original, "resp_" + randomUUID()),
    ).toEqual({ status: "uncertain" });
  }
});

test("invalid recovery IDs and unsupported model routes stop locally", async () => {
  const original = call("openai");
  expect(await workflowProvider.recover(original, "resp_invalid/url")).toEqual({
    status: "uncertain",
  });
  const unsupported = { ...original, model: "unsupported" };
  expect(await workflowProvider.probe(unsupported)).toBe("rejected");
  expect(await workflowProvider.submit(unsupported)).toEqual({
    status: "rejected",
  });
});
