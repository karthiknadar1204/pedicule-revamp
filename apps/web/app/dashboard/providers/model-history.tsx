"use client";

import { useState } from "react";
import { ListChecks } from "lucide-react";
import {
  independentJudgments,
  judgmentHistory,
  judgmentDecision,
  type JudgmentAnswer,
  type JudgmentHistory,
  type ModelAttempt,
  type ModelPin,
  type RunJudgment,
} from "@repo/contracts";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DetailBody,
  DetailContent,
  DetailHeader,
  DetailSheet,
} from "@/components/ui/detail-sheet";
import { SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { suppliers, time, usd } from "./format";

const percentage = new Intl.NumberFormat("en", {
  style: "percent",
  maximumFractionDigits: 1,
});
const failures = {
  uncertain:
    "The provider did not return a complete receipt. Check your provider account before starting another run.",
  rejected: "Provider declined the request.",
  refused: "The model refused the request.",
  invalid_json: "The response was not valid JSON.",
  missing_answer: "The model skipped a question.",
  invalid_answer: "The model returned an invalid answer.",
  truncated: "The answer exceeded the output limit.",
  unavailable: "The selected credential changed or is unavailable.",
  invalid_output: "The output could not be validated.",
} satisfies Record<NonNullable<ModelAttempt["failure"]>, string>;

function model(pin: ModelPin) {
  return suppliers[pin.supplier] + " · " + pin.model + " · key v" + pin.version;
}
function answerText(a: JudgmentAnswer) {
  if (a.type === "noul")
    return (
      judgmentDecision(a) +
      " · " +
      percentage.format(a.noul) +
      " probability of yes"
    );
  if (a.type === "choice")
    return a.choice + " · " + percentage.format(a.confidence);
  return (
    a.score.toFixed(2) + " · " + percentage.format(a.confidence) + " confidence"
  );
}

type Run = JudgmentHistory["runs"][number];

function Measurements({
  keywords,
  measurements,
}: Pick<Run, "keywords" | "measurements">) {
  return keywords.map((keyword) => {
    const data = measurements.find((row) => row.keyword === keyword);
    return (
      <div key={keyword} className="grid gap-1 text-sm wrap-anywhere">
        <span className="font-medium">{keyword}</span>
        {data && (
          <span className="text-xs text-muted-foreground">
            {data.volume?.toLocaleString("en-US") ?? "—"} monthly searches ·
            Difficulty {data.kd ?? "—"}
          </span>
        )}
      </div>
    );
  });
}

function Comparison({ runs }: { runs: Run[] }) {
  const pair = independentJudgments(runs);
  if (!pair) return null;
  return (
    <details className="mt-3 rounded-lg border p-3">
      <summary className="cursor-pointer font-medium">
        Independent runs agreed on {pair.agreed} of {pair.questions.length}{" "}
        decisions
      </summary>
      <p className="my-2 text-xs text-muted-foreground">
        Same project evidence and questions. Yes starts at 70%, no at 30% or
        below.
      </p>
      {pair.questions.map(({ key, instruction, first, second, agree }) => (
        <div className="grid gap-1 border-t py-2 text-xs" key={key}>
          <strong>
            {key} · {agree ? "Agreed" : "Disagreed"}
          </strong>
          <span className="text-muted-foreground">{instruction}</span>
          <span>
            {pair.first.model} · {answerText(first)}
          </span>
          <span>
            {pair.second.model} · {answerText(second)}
          </span>
        </div>
      ))}
    </details>
  );
}

function Evidence({ run, attempt }: { run: Run; attempt: ModelAttempt }) {
  const { answers, usage, route, failure } = attempt;
  const groups = run.keywords.map((keyword, i) => ({
    keyword,
    questions: Object.entries(run.questions).filter(([key]) =>
      key.endsWith("_" + i),
    ),
  }));
  const remaining = Object.entries(run.questions).filter(
    ([key]) => !groups.some((g) => g.questions.some(([id]) => id === key)),
  );
  if (remaining.length)
    groups.push({ keyword: "Other questions", questions: remaining });
  return (
    <div className="grid gap-2 border-t pt-3">
      <strong className="text-sm font-medium">{model(route)}</strong>
      <div className="text-xs text-muted-foreground">
        {attempt.status !== null && "HTTP " + attempt.status + " · "}
        {usage
          ? usd(usage.costMicros) +
            " · " +
            usage.inputTokens +
            " input · " +
            usage.cachedTokens +
            " cached · " +
            usage.outputTokens +
            " output"
          : "No usage receipt"}
        {" · "}
        {(attempt.durationMs / 1000).toFixed(1)} s
        {attempt.responseId && (
          <span className="block break-all">{attempt.responseId}</span>
        )}
      </div>
      {failure && (
        <p className="text-sm">
          {failures[failure]} {attempt.question}
        </p>
      )}
      {answers && (
        <div className="grid gap-3">
          {groups.map(({ keyword, questions }, i) => (
            <div key={i} className="grid gap-1.5 rounded-lg bg-muted/40 p-3">
              <strong className="font-medium">{keyword}</strong>
              {questions.map(([key, q]) => {
                const answer = answers[key];
                if (!answer) return null;
                return (
                  <details key={key} className="text-sm">
                    <summary className="cursor-pointer">
                      <span className="capitalize">{key.split("_")[0]}</span>
                      {" · "}
                      {answerText(answer)}
                    </summary>
                    <div className="mt-1 grid gap-1 text-xs text-muted-foreground">
                      <span>
                        {key} · {q.instructions}
                      </span>
                      {answer.type !== "noul" &&
                        Object.entries(answer.probabilities).map(([k, p]) => (
                          <span key={k}>
                            {k} · {percentage.format(p)}
                          </span>
                        ))}
                    </div>
                  </details>
                );
              })}
            </div>
          ))}
          <p className="text-xs text-muted-foreground">
            {route.supplier === "typesafe"
              ? "Jev returned these probabilities directly."
              : "The model estimated these probabilities."}
          </p>
        </div>
      )}
    </div>
  );
}

export function JudgmentDrawer({ path }: { path: string }) {
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<JudgmentHistory>();
  const [pending, setPending] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [error, setError] = useState("");
  async function load(request?: RunJudgment) {
    setPending(true);
    setReviewed(false);
    setError("");
    if (!request) {
      setOpen(true);
      setHistory(undefined);
    }
    try {
      const response = await fetch(path + "/models/judgments", {
        method: request ? "POST" : "GET",
        body: request ? JSON.stringify(request) : undefined,
        headers: request ? { "Content-Type": "application/json" } : undefined,
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(request ? 190000 : 15000),
      });
      if (!response.ok) {
        setError(
          response.status === 409
            ? "The project or selected key changed, or a judgment is already running. Refresh the history."
            : "Unable to check judgment access. Reload the project.",
        );
        return;
      }
      setHistory(judgmentHistory.parse(await response.json()));
    } catch {
      setError(
        "Could not confirm the result. Refresh the history before trying again.",
      );
    } finally {
      setPending(false);
    }
  }
  const preview = history?.preview;
  const latest = history?.runs[0];
  const blocked =
    latest?.status === "running" ||
    (latest?.status === "uncertain" && !reviewed);
  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => load()}>
        <ListChecks />
        Test judgment
      </Button>
      <DetailSheet
        open={open}
        onOpenChange={(v) => {
          if (!pending) setOpen(v);
        }}
      >
        <DetailContent className="flex flex-col">
          <DetailHeader>
            <SheetTitle>Question judgments</SheetTitle>
            <SheetDescription>
              Review audience fit, intent, lasting demand and competitor
              comparisons using this project’s keyword data, search queries or
              profile.
            </SheetDescription>
          </DetailHeader>
          <DetailBody className="text-sm">
            {error && <p role="alert">{error}</p>}
            {pending && (
              <p role="status">
                {history ? "Waiting for the model…" : "Checking access…"}
              </p>
            )}
            {history && !preview && (
              <p>
                Verify the website, save a profile and connect a model under
                Model settings to test judgments.
              </p>
            )}
            {preview && (
              <section className="grid gap-3 rounded-xl border p-4">
                <Measurements
                  keywords={preview.keywords}
                  measurements={preview.measurements}
                />
                <div className="grid gap-1 text-xs text-muted-foreground">
                  <span>{model(preview.plan.primary)}</span>
                  {preview.plan.fallback && (
                    <span>Backup · {model(preview.plan.fallback)}</span>
                  )}
                  <p>
                    Your provider charges for one request
                    {preview.plan.fallback
                      ? " and a second if the backup runs"
                      : ""}
                    . This does not enable scheduled checks.
                  </p>
                </div>
                {latest?.status === "uncertain" && (
                  <label className="flex items-center gap-2">
                    <Checkbox
                      checked={reviewed}
                      onCheckedChange={setReviewed}
                    />
                    I checked the last request with my provider and want a new
                    judgment.
                  </label>
                )}
                <Button
                  type="button"
                  className="w-fit"
                  disabled={pending || !!error || blocked}
                  onClick={() =>
                    load({
                      requestKey: crypto.randomUUID(),
                      proof: preview.proof,
                    })
                  }
                >
                  Run judgment
                </Button>
              </section>
            )}
            {history && <Comparison runs={history.runs} />}
            <div className="flex flex-wrap items-center justify-between gap-2 py-3">
              <strong>Recent judgments</strong>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() => load()}
              >
                Refresh history
              </Button>
            </div>
            {history && !history.runs.length && (
              <p className="text-muted-foreground">No judgments yet.</p>
            )}
            {history?.runs.map((run, i) => (
              <details
                className="grid gap-3 border-t py-3"
                key={run.requestKey}
                open={i === 0}
              >
                <summary className="cursor-pointer">
                  {time(run.createdAt)} · {run.status} ·{" "}
                  {usd(
                    run.attempts.reduce(
                      (sum, a) => sum + (a.usage?.costMicros ?? 0),
                      0,
                    ),
                  )}{" "}
                  recorded
                </summary>
                {run.status === "uncertain" && (
                  <p>
                    Delivery is uncertain. Check your provider account before
                    repeating this request.
                  </p>
                )}
                <Measurements
                  keywords={run.measurements.map((m) => m.keyword)}
                  measurements={run.measurements}
                />
                {run.attempts.map((attempt, j) => (
                  <Evidence key={j} run={run} attempt={attempt} />
                ))}
              </details>
            ))}
          </DetailBody>
        </DetailContent>
      </DetailSheet>
    </>
  );
}
