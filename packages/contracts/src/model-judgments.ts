import { z } from "zod/mini";
import { object } from "./receipt-values";
import { item } from "./text";
import { resourceId } from "./workspaces";
import { supplier } from "./providers";
import { modelEfforts } from "./automation";

const label = item(2400);
const id = z.string().check(
  z.regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/),
  z.refine((value) => !Object.hasOwn(Object.prototype, value)),
);
const between = (n: number, max: number) => n >= 2 && n <= max;
const question = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("noul"),
    instructions: label,
    criteria: z.optional(z.strictObject({ true: label, false: label })),
  }),
  z.strictObject({
    type: z.literal("choice"),
    instructions: label,
    criteria: z
      .record(id, label)
      .check(z.refine((v) => between(Object.keys(v).length, 32))),
  }),
  z.strictObject({
    type: z.literal("score"),
    instructions: label,
    criteria: z.array(label).check(z.minLength(2), z.maxLength(32)),
  }),
]);
export const judgmentQuestions = z
  .record(id, question)
  .check(
    z.refine((v) => Object.keys(v).length > 0 && Object.keys(v).length <= 40),
  );
export type JudgmentQuestions = z.infer<typeof judgmentQuestions>;
const probability = z.number().check(z.gte(0), z.lte(1));
const distribution = {
  confidence: probability,
  probabilities: z.record(id, probability),
};
const answer = z.discriminatedUnion("type", [
  z.object({ type: z.literal("noul"), noul: probability }),
  z.object({ type: z.literal("choice"), choice: id, ...distribution }),
  z.object({
    type: z.literal("score"),
    score: z.number().check(z.nonnegative()),
    ...distribution,
  }),
]);
export type JudgmentAnswer = z.infer<typeof answer>;
const answers = z.record(id, answer);
export type JudgmentAnswers = z.infer<typeof answers>;

function probabilities(values: unknown, options: string[]) {
  const entries = options.flatMap((key) => {
    const n = object(values) ? values[key] : null;
    return typeof n === "number" && Number.isFinite(n)
      ? [[key, Math.min(1, Math.max(0, n))] as const]
      : [];
  });
  const sum = entries.reduce((n, [, value]) => n + value, 0);
  return Object.fromEntries(
    entries.map(([key, value]) => [key, sum > 0 ? value / sum : value]),
  );
}

function judged(
  q: JudgmentQuestions[string],
  value: unknown,
): JudgmentAnswer | null {
  if (!object(value) || (value.type !== undefined && value.type !== q.type))
    return null;
  if (q.type === "noul") {
    if (typeof value.noul !== "number" || !Number.isFinite(value.noul))
      return null;
    return { type: q.type, noul: Math.min(1, Math.max(0, value.noul)) };
  }
  if (q.type === "choice") {
    const choice = value.choice;
    if (typeof choice !== "string" || !Object.hasOwn(q.criteria, choice))
      return null;
    const weights = probabilities(value.probabilities, Object.keys(q.criteria));
    const confidence = weights[choice];
    return {
      type: q.type,
      choice,
      confidence: confidence ?? 1,
      probabilities: confidence === undefined ? { [choice]: 1 } : weights,
    };
  }
  if (typeof value.score !== "number" || !Number.isFinite(value.score))
    return null;
  const weights = probabilities(
    value.probabilities,
    q.criteria.map((_, i) => String(i)),
  );
  const values = Object.values(weights);
  return {
    type: q.type,
    score: Math.min(q.criteria.length - 1, Math.max(0, value.score)),
    confidence: values.length ? Math.max(...values) : 0.5,
    probabilities: weights,
  };
}
export function judgeAnswers(questions: JudgmentQuestions, raw: unknown) {
  const results: JudgmentAnswers = {};
  for (const [key, q] of Object.entries(questions)) {
    if (!object(raw) || !Object.hasOwn(raw, key))
      return { error: "missing_answer", question: key } as const;
    const result = judged(q, raw[key]);
    if (!result) return { error: "invalid_answer", question: key } as const;
    results[key] = result;
  }
  return { answers: results } as const;
}

export const modelTask = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("judge"),
    state: z.json(),
    questions: judgmentQuestions,
  }),
  z.strictObject({
    kind: z.literal("generate"),
    instructions: item(16000),
    images: z.optional(
      z
        .array(
          z
            .string()
            .check(z.maxLength(1200000), z.regex(/^[a-zA-Z0-9+/]+={0,2}$/)),
        )
        .check(z.minLength(1), z.maxLength(5)),
    ),
    state: z.json(),
    format: z.enum(["json", "text", "svg"]),
    search: z.boolean(),
    maxOutputTokens: z.int().check(z.gte(1), z.lte(16000)),
  }),
]);
export type ModelTask = z.infer<typeof modelTask>;

export type KeywordCandidate = {
  keyword: string;
  volume: number | null;
  kd: number | null;
};
export function candidateTask(
  site: {
    name: string;
    url: string;
    about: string;
    details: string;
    categories: string[];
    market: string;
    language: string;
  },
  batch: KeywordCandidate[],
): Extract<ModelTask, { kind: "judge" }> {
  const questions: JudgmentQuestions = {};
  for (const [i, { keyword }] of batch.entries()) {
    const subject = "Search " + i + " (" + JSON.stringify(keyword) + ")";
    questions["fit_" + i] = {
      type: "noul",
      instructions:
        subject +
        " — Would a likely customer search for this, and could the site credibly teach them about it?",
      criteria: {
        true: "The site's audience has this need and the subject fits the site's expertise.",
        false:
          "The topic is tangential, outside the site's expertise, or for a different audience.",
      },
    };
    questions["intent_" + i] = {
      type: "choice",
      instructions: subject + " — Identify the searcher's main goal.",
      criteria: {
        informational: "Understand a subject or solve a problem",
        commercial: "Evaluate alternatives before choosing",
        transactional:
          "Take an immediate action such as purchasing or downloading",
        navigational: "Reach a particular website or page",
      },
    };
    questions["evergreen_" + i] = {
      type: "noul",
      instructions:
        subject +
        " — Will meaningful demand continue over the coming year beyond specific releases, dates or news?",
    };
    questions["pitch_" + i] = {
      type: "noul",
      instructions:
        subject +
        " — Does the query call for a competitive pitch, provider comparison or vendor roundup?",
      criteria: {
        true: "The answer ranks or promotes competing products or vendors.",
        false:
          "The answer focuses on the reader's problem without a sales comparison.",
      },
    };
  }
  return {
    kind: "judge",
    questions: judgmentQuestions.parse(questions),
    state: {
      site,
      candidates: batch.map(({ keyword, volume, kd }, index) => ({
        id: index,
        keyword,
        monthly_searches: volume,
        difficulty: kd,
      })),
    },
  };
}
const count = z.int().check(z.nonnegative());
const pin = z.strictObject({
  supplier,
  model: item(160),
  connectionId: resourceId,
  version: z.int().check(z.positive()),
});
const plan = z.strictObject({
  primary: pin,
  fallback: z.nullable(pin),
  effort: z.enum(modelEfforts),
});
export type ModelPlan = z.infer<typeof plan>;
const usage = z.strictObject({
  inputTokens: count,
  outputTokens: count,
  cachedTokens: count,
  searchCalls: count,
  costMicros: count,
});
const attempt = z.strictObject({
  route: pin,
  actualModel: z.nullable(item(160)),
  responseId: z.nullable(item(256)),
  usage: z.nullable(usage),
  durationMs: count,
  status: z.nullable(z.int()),
  failure: z.nullable(
    z.enum([
      "uncertain",
      "rejected",
      "refused",
      "invalid_json",
      "missing_answer",
      "invalid_answer",
      "truncated",
      "unavailable",
      "invalid_output",
    ]),
  ),
  question: z.nullable(id),
  answers: z.nullable(answers),
  text: z.nullable(z.string()),
  sources: z.array(z.string()),
});
export type ModelAttempt = z.infer<typeof attempt>;
export const runJudgment = z.strictObject({
  requestKey: resourceId,
  proof: z.string().check(z.regex(/^[a-f0-9]{64}$/)),
});
export type RunJudgment = z.infer<typeof runJudgment>;
const sample = {
  keywords: z.array(z.string()),
  measurements: z.array(
    z.object({
      keyword: z.string(),
      volume: z.nullable(count),
      kd: z.nullable(z.number()),
    }),
  ),
};
export const judgmentHistory = z.object({
  preview: z.nullable(z.object({ ...sample, plan, proof: z.string() })),
  runs: z.array(
    z.object({
      requestKey: resourceId,
      createdAt: z.string(),
      status: z.enum(["running", "completed", "failed", "uncertain"]),
      ...sample,
      inputHash: z.string(),
      questions: judgmentQuestions,
      attempts: z.array(attempt),
    }),
  ),
});
export type JudgmentHistory = z.infer<typeof judgmentHistory>;

export function judgmentDecision(answer: JudgmentAnswer) {
  if (answer.type === "choice") return answer.choice;
  if (answer.type === "score") return String(answer.score);
  return answer.noul >= 0.7 ? "yes" : answer.noul <= 0.3 ? "no" : "uncertain";
}

export function independentJudgments(runs: JudgmentHistory["runs"]) {
  const completed = runs.flatMap((run) => {
    const result = run.attempts.at(-1);
    if (
      run.status !== "completed" ||
      !result?.answers ||
      result.failure ||
      Object.keys(run.questions).some((key) => !result.answers?.[key])
    )
      return [];
    return [{ run, result, answers: result.answers }];
  });
  for (const left of completed) {
    const right = completed.find(
      ({ run, result }) =>
        run.requestKey !== left.run.requestKey &&
        run.inputHash === left.run.inputHash &&
        (result.route.supplier !== left.result.route.supplier ||
          result.route.model !== left.result.route.model) &&
        (!result.responseId || result.responseId !== left.result.responseId),
    );
    if (!right) continue;
    const questions = Object.keys(left.run.questions).map((key) => {
      const first = left.answers[key]!,
        second = right.answers[key]!;
      return {
        key,
        instruction: left.run.questions[key]!.instructions,
        first,
        second,
        agree: judgmentDecision(first) === judgmentDecision(second),
      };
    });
    return {
      first: left.result.route,
      second: right.result.route,
      questions,
      agreed: questions.filter((q) => q.agree).length,
    };
  }
  return null;
}
