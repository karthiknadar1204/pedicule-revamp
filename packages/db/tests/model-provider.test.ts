import { randomUUID } from "node:crypto";
import { expect, test } from "bun:test";
import {
  candidateTask,
  defaultAutomationModel,
  jevModel,
  judgeAnswers,
  independentJudgments,
  judgmentHistory,
  judgmentQuestions,
  type ModelPlan,
  type ModelTask,
  type ModelPin,
} from "@repo/contracts";
import {
  modelPayload,
  nextAttempt,
  readModelAttempt,
} from "../src/model-provider";

const jev: ModelPin = {
  model: jevModel.model,
  supplier: jevModel.supplier,
  connectionId: randomUUID(),
  version: 1,
};
const mini: ModelPin = {
  ...defaultAutomationModel,
  connectionId: randomUUID(),
  version: 2,
};
const plan: ModelPlan = { primary: jev, fallback: mini, effort: "low" };
const questions = judgmentQuestions.parse({
  fit: { type: "noul", instructions: "Does this help a customer?" },
  action: {
    type: "choice",
    instructions: "Select a destination.",
    criteria: { add: "Create a page", edit: "Revise a page" },
  },
  importance: {
    type: "score",
    instructions: "Rate urgency.",
    criteria: ["Low", "Moderate", "High"],
  },
});
const task: ModelTask = {
  kind: "judge",
  questions,
  state: { subject: "Scheduling software" },
};
const answers = {
  fit: { noul: 1.1 },
  action: {
    choice: "edit",
    confidence: 0,
    probabilities: { add: 0.25, edit: 0.25, other: 0.5 },
  },
  importance: { score: 3, probabilities: { 0: -2, 1: 0.25, 2: 0.75 } },
};
const normal = {
  fit: { type: "noul", noul: 1 },
  action: {
    type: "choice",
    choice: "edit",
    confidence: 0.5,
    probabilities: { add: 0.5, edit: 0.5 },
  },
  importance: {
    type: "score",
    score: 2,
    confidence: 0.75,
    probabilities: { 0: 0, 1: 0.25, 2: 0.75 },
  },
};
const native = {
  model: "jev-1.16.0",
  answers,
  usage: { input_tokens: 1000, output_tokens: 0 },
};
function receipt(text: string) {
  return {
    id: "resp_1",
    model: mini.model,
    object: "response",
    status: "completed",
    output: [
      {
        type: "message",
        role: "assistant",
        status: "completed",
        content: [{ type: "output_text", text, annotations: [] }],
      },
    ],
    usage: {
      input_tokens: 1000,
      output_tokens: 100,
      total_tokens: 1100,
      input_tokens_details: { cached_tokens: 0 },
    },
  };
}

test("Jev and GPT preserve the same IDs and derive the same bounded judgments", () => {
  expect(modelPayload(jev, task, "low", false)).toEqual({
    model: jev.model,
    state: task.state,
    questions,
  });
  const openai = modelPayload(mini, task, "low", false);
  expect(openai).toMatchObject({
    input: JSON.stringify({ state: task.state, questions }),
    store: false,
    text: {
      format: {
        type: "json_schema",
        strict: true,
        schema: {
          properties: { answers: { required: Object.keys(questions) } },
        },
      },
    },
  });
  const result = readModelAttempt(jev, task, 200, native, 12);
  expect(result).toMatchObject({
    actualModel: native.model,
    answers: normal,
    failure: null,
    usage: { inputTokens: 1000 },
  });
  expect(result.usage!.costMicros).toBeGreaterThan(0);
  const generated = readModelAttempt(
    mini,
    task,
    200,
    receipt(JSON.stringify({ answers })),
    4,
  );
  expect(generated).toMatchObject({
    responseId: "resp_1",
    answers: normal,
    failure: null,
    usage: { costMicros: 1200 },
  });
  expect(nextAttempt(task, plan, [result], 90000)).toBeNull();
  expect(
    judgeAnswers(questions, {
      ...answers,
      action: { choice: "add" },
      importance: { score: 0.5 },
    }),
  ).toMatchObject({
    answers: {
      action: { probabilities: { add: 1 }, confidence: 1 },
      importance: { score: 0.5, confidence: 0.5 },
    },
  });
});

test("missing or invalid answers invalidate the entire batch and identify the question for fallback", () => {
  for (const [payload, question, failure] of [
    [{ fit: answers.fit }, "action", "missing_answer"],
    [
      { ...answers, action: { choice: "constructor" } },
      "action",
      "invalid_answer",
    ],
    [{ ...answers, fit: { noul: Number.NaN } }, "fit", "invalid_answer"],
    [
      { ...answers, importance: { score: "1" } },
      "importance",
      "invalid_answer",
    ],
    [{ ...answers, fit: { type: "choice", noul: 1 } }, "fit", "invalid_answer"],
  ] as const) {
    const attempt = readModelAttempt(
      jev,
      task,
      200,
      { ...native, answers: payload },
      12,
    );
    expect(attempt).toMatchObject({
      failure,
      question,
      answers: null,
      usage: { inputTokens: 1000 },
    });
    expect(nextAttempt(task, plan, [attempt], 60_000)).toEqual({
      route: mini,
      retry: false,
    });
    expect(nextAttempt(task, plan, [attempt], 59_999)).toBeNull();
    const incomplete = readModelAttempt(
      mini,
      task,
      200,
      receipt('{"answers":{}}'),
      10,
    );
    expect(incomplete).toMatchObject({
      failure: "missing_answer",
      question: "fit",
    });
    expect(nextAttempt(task, plan, [attempt, incomplete], 80_000)).toBeNull();
  }
});

test("known retryable rejections can switch providers, ambiguous receipts and access errors stop", () => {
  for (const status of [402, 404, 429]) {
    const attempt = readModelAttempt(
      jev,
      task,
      status,
      { detail: "declined" },
      100,
    );
    expect(attempt).toMatchObject({ status, failure: "rejected" });
    expect(nextAttempt(task, plan, [attempt], 90000)?.route).toEqual(mini);
  }
  for (const attempt of [
    readModelAttempt(jev, task, 401, { error: "invalid key" }, 15),
    readModelAttempt(jev, task, 200, { answers }, 15),
    readModelAttempt(jev, task, 500, { error: "timeout" }, 15),
    readModelAttempt(
      jev,
      task,
      429,
      { error: "over quota", usage: native.usage },
      15,
    ),
    readModelAttempt(
      mini,
      task,
      200,
      { ...receipt("{}"), model: "unexpected" },
      15,
    ),
    readModelAttempt(
      mini,
      task,
      200,
      { ...receipt("{}"), usage: { total_tokens: 3 } },
      15,
    ),
  ]) {
    expect(attempt.answers).toBeNull();
    expect(nextAttempt(task, plan, [attempt], 120000)).toBeNull();
  }
});

test("invalid generated JSON gets one bounded retry and never resubmits a successful request", () => {
  const generation: ModelTask = {
    kind: "generate",
    instructions: "Find claims",
    state: "Product",
    format: "json",
    search: false,
    maxOutputTokens: 1024,
  };
  const direct: ModelPlan = { primary: mini, fallback: null, effort: "low" };
  for (const retry of [false, true]) {
    expect(modelPayload(mini, generation, "low", retry)).toMatchObject({
      input: expect.stringMatching(/json.*\n"Product"/i),
      text: { format: { type: "json_object" } },
    });
  }
  const bad = readModelAttempt(
    mini,
    generation,
    200,
    receipt('{"incomplete":'),
    10,
  );
  expect(bad.failure).toBe("invalid_json");
  expect(nextAttempt(generation, direct, [bad], 61000)).toEqual({
    route: mini,
    retry: true,
  });
  expect(nextAttempt(generation, direct, [bad, bad], 61000)).toBeNull();
  const ok = readModelAttempt(
    mini,
    generation,
    200,
    receipt('{"claims":[]}'),
    10,
  );
  expect(ok.text).toBe('{"claims":[]}');
  expect(nextAttempt(generation, direct, [bad, ok], 65000)).toBeNull();
  expect(() => modelPayload(jev, generation, "low", false)).toThrow();
});

test("each candidate gets independent fit, intent, evergreen and pitch questions with unknown metrics retained", () => {
  const site = {
    name: "Studio",
    url: "https://studio.example.org",
    about: "Illustration",
    details: "Drawing",
    categories: ["Art"],
    market: "US",
    language: "en",
  };
  const terms = [
    { keyword: "Hire a designer", volume: null, kd: 0 },
    { keyword: "Draw a portrait", volume: 50, kd: null },
  ];
  const batch = candidateTask(site, terms);
  expect(Object.keys(batch.questions)).toEqual([
    "fit_0",
    "intent_0",
    "evergreen_0",
    "pitch_0",
    "fit_1",
    "intent_1",
    "evergreen_1",
    "pitch_1",
  ]);
  expect(batch.state).toMatchObject({
    candidates: [
      { monthly_searches: null, difficulty: 0 },
      { monthly_searches: 50, difficulty: null },
    ],
  });
  expect(() => candidateTask(site, [])).toThrow();
  expect(() =>
    candidateTask(
      site,
      Array.from({ length: 11 }, () => terms[0]!),
    ),
  ).toThrow();
});

test("independent judgment history compares equivalent evidence without counting replays, failures or repeated models", () => {
  const nativeAttempt = readModelAttempt(jev, task, 200, native, 1);
  const openaiAttempt = readModelAttempt(
    mini,
    task,
    200,
    receipt(JSON.stringify({ answers: { ...answers, fit: { noul: 0.25 } } })),
    1,
  );
  const history = judgmentHistory.parse({
    preview: null,
    runs: [nativeAttempt, openaiAttempt].map((attempt) => ({
      requestKey: randomUUID(),
      inputHash: "same inputs",
      status: "completed",
      createdAt: new Date().toISOString(),
      attempts: [attempt],
      keywords: [],
      measurements: [],
      questions,
    })),
  }).runs;
  const [a, b] = history;
  expect(independentJudgments(history)).toMatchObject({ agreed: 2 });
  expect(
    independentJudgments(history)?.questions.find((q) => q.key === "fit")
      ?.agree,
  ).toBe(false);
  expect(
    independentJudgments([a!, { ...b!, inputHash: "different" }]),
  ).toBeNull();
  expect(
    independentJudgments([a!, { ...b!, requestKey: a!.requestKey }]),
  ).toBeNull();
  expect(independentJudgments([a!, { ...b!, status: "failed" }])).toBeNull();
  expect(
    independentJudgments([a!, { ...b!, attempts: [nativeAttempt] }]),
  ).toBeNull();
});
