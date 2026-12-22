"use client";

import {
  assessmentMicros,
  assessmentOverview,
  type AssessmentApprovalInput,
  type AssessmentOverview,
  type Funding,
} from "@repo/contracts";
import { useEffect, useState } from "react";
import { Sparkles, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { payers, time, usd } from "../providers/format";
import { Modal } from "../modal";
import styles from "../library/library.module.css";
import ui from "../workspace.module.css";

type Approval = AssessmentOverview["approvals"][number];
type Draft = {
  option: AssessmentOverview["options"][number];
  mode: Approval["mode"];
  requestKey: string;
};
function active(row: Approval) {
  return !row.stopped && (row.mode === "future" || row.pending > 0);
}

function Confirmation({
  draft,
  busy,
  close,
  submit,
}: {
  draft: Draft;
  busy: boolean;
  close: () => void;
  submit: (input: AssessmentApprovalInput) => void;
}) {
  const { mode, option, requestKey } = draft;
  const saved = mode === "saved";
  const [limit, setLimit] = useState("25");
  const [approved, setApproved] = useState(false);
  const quantity = saved ? option.eligible : Number(limit);
  const valid = Number.isInteger(quantity) && quantity > 0 && quantity <= 1000;
  const maximumMicros = quantity * assessmentMicros;
  return (
    <Modal
      title={saved ? "Assess saved answers" : "Automatic assessment"}
      pending={busy}
      close={close}
    >
      <div className={styles.stack}>
        {saved ? (
          <p>
            Review {quantity} saved {quantity === 1 ? "answer" : "answers"} once
            using the current brand and competitor list. Original answers and
            earlier analyses stay available.
          </p>
        ) : (
          <>
            <p>
              Include new manual and scheduled checks in this project. Approving
              this setting does not run any checks. The limit never renews.
            </p>
            <label className="grid gap-1 text-sm">
              Maximum answers
              <Input
                type="number"
                min="1"
                max="1000"
                step="1"
                value={limit}
                disabled={busy}
                onChange={(e) => {
                  setLimit(e.target.value);
                  setApproved(false);
                }}
              />
            </label>
          </>
        )}
        <p>
          Send excerpts for up to eight confirmed names per answer to OpenAI
          GPT-5.4 nano for sentiment and recommendations. Skip previously
          assessed answers and answers without confirmed mentions.
        </p>
        <div className={styles.inset}>
          <div className={ui.row}>
            <span>{payers[option.funding]}</span>
            <strong>{usd(assessmentMicros)} per answer</strong>
          </div>
          <div className={ui.row}>
            <span>Maximum total</span>
            <strong>
              {valid ? usd(maximumMicros) : "Enter 1–1,000 answers"}
            </strong>
          </div>
        </div>
        <p>
          OpenAI stores the request and response for background processing. Each
          answer uses one request within your existing budget. Stopping cancels
          queued requests. Requests already in progress can still incur charges.
        </p>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={approved}
            disabled={busy || !valid}
            onCheckedChange={setApproved}
          />
          {saved
            ? "I approve this one-time assessment"
            : "I approve automatic assessment"}
          {valid ? " up to " + usd(maximumMicros) : ""}.
        </label>
        <div className={ui.buttons}>
          <Button
            disabled={!approved || busy || !valid}
            onClick={() =>
              submit({
                mode,
                funding: option.funding,
                selection: saved ? option.selection : null,
                quantity,
                maximumMicros,
                requestKey,
              })
            }
          >
            {busy
              ? "Saving…"
              : saved
                ? "Start assessment"
                : "Enable automatic assessment"}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={close}>
            Cancel
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function Activity({
  row,
  busy,
  stop,
}: {
  row: Approval;
  busy: boolean;
  stop: () => void;
}) {
  const used = row.completed + row.pending + row.skipped + row.unknown;
  return (
    <div className={styles.inset}>
      <div className={ui.row}>
        <strong>
          {row.mode === "future" ? "Automatic" : "Saved answers"} ·{" "}
          {payers[row.funding]}
        </strong>
        {row.stopped ? (
          <span>Stopped</span>
        ) : (
          active(row) && (
            <Button size="sm" variant="outline" disabled={busy} onClick={stop}>
              {row.mode === "future" && used === row.quantity && !row.pending
                ? "Close approval"
                : "Stop"}
            </Button>
          )
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span>
          {row.completed} assessed{" "}
          {row.pending > 0 && " · " + row.pending + " pending"}
          {row.skipped > 0 && " · " + row.skipped + " skipped"}
          {row.unknown > 0 && " · " + row.unknown + " unknown"}
          {row.mode === "future" &&
            !row.stopped &&
            " · " + (row.quantity - used) + " remaining"}
        </span>
        <span className="tabular-nums">
          {usd(row.spentMicros)} spent · {usd(row.maximumMicros)} limit
        </span>
      </div>
      <p>
        Approved by {row.actorName} · {time(row.createdAt)}
      </p>
      {row.errors.some((e) => e !== "STOPPED") && (
        <p role="status">
          {row.errors
            .filter((e) => e !== "STOPPED")
            .map((e) =>
              e === "SUBMISSION_UNCERTAIN"
                ? "OpenAI did not confirm a submission. The request was not retried. Its maximum cost remains reserved."
                : e.toLowerCase().replaceAll("_", " "),
            )
            .join(", ")}
        </p>
      )}
    </div>
  );
}

export function AutomaticAssessments({
  path,
  back,
  answered,
}: {
  path: string;
  back: string;
  answered: number;
}) {
  const [data, setData] = useState<AssessmentOverview | null>(null);
  const [payer, setPayer] = useState<Funding | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refresh, reload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const res = await fetch(path, {
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(30000),
          ]),
          cache: "no-store",
          redirect: "error",
        });
        if (!res.ok) throw new Error();
        const state = assessmentOverview.parse(await res.json());
        if (controller.signal.aborted) return;
        setData(state);
        if (state.approvals.some((row) => active(row) || row.pending > 0))
          timer = setTimeout(
            load,
            state.approvals.some((r) => r.pending) ? 4000 : 30000,
          );
      } catch {
        if (!controller.signal.aborted)
          setError("Could not load assessments. Refresh to try again.");
      }
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [path, refresh, answered]);
  async function submit(action: AssessmentApprovalInput | string) {
    setBusy(true);
    setError("");
    try {
      const stop = typeof action === "string";
      const result = await fetch(stop ? path + "/" + action + "/stop" : path, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(30000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(stop ? {} : action),
      });
      if (!result.ok)
        setError(
          result.status === 409
            ? "The selection or budget changed. Review the updated details."
            : "Check your project access and try again.",
        );
    } catch {
      setError(
        "Could not confirm this request. Check the assessment history before trying again.",
      );
    } finally {
      setDraft(null);
      reload((v) => v + 1);
      setBusy(false);
    }
  }
  const option =
    data?.options.find((o) => o.funding === payer) ??
    data?.options.find((o) => o.eligible > 0) ??
    data?.options[0];
  const approvals = data?.approvals ?? [];
  const automatic = approvals.find(
    (r) => r.mode === "future" && active(r) && r.funding === option?.funding,
  );
  const recent = approvals.filter((row, index) => index === 0 || active(row));
  const earlier = approvals.filter((row) => !recent.includes(row));
  const open = (mode: Approval["mode"]) => {
    if (option) setDraft({ mode, option, requestKey: crypto.randomUUID() });
  };
  const activity = (row: Approval) => (
    <Activity
      key={row.id}
      row={row}
      busy={busy}
      stop={() => void submit(row.id)}
    />
  );
  return (
    <section className={styles.card} aria-label="Sentiment and recommendations">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className={styles.info}>
          <h2 className="flex items-center gap-2">
            <Sparkles size={16} />
            Sentiment &amp; recommendations
          </h2>
          {option ? (
            <span>
              {option.eligible === 100 ? "100 most recent" : option.eligible}{" "}
              saved {option.eligible === 1 ? "answer" : "answers"} eligible ·{" "}
              {usd(assessmentMicros)} maximum per answer
            </span>
          ) : (
            <span>
              {data
                ? "Enable OpenAI access in Providers to assess mentions."
                : error
                  ? "Assessment status unavailable"
                  : "Loading assessments…"}
            </span>
          )}
        </div>
        {option && (
          <div className={ui.buttons}>
            {data && data.options.length > 1 && (
              <select
                aria-label="Assessment funding"
                className="rounded-md border bg-background p-1.5 text-sm"
                value={option.funding}
                onChange={(e) =>
                  setPayer(
                    data.options.find((o) => o.funding === e.target.value)
                      ?.funding ?? null,
                  )
                }
              >
                {data.options.map((o) => (
                  <option key={o.funding} value={o.funding}>
                    {payers[o.funding]}
                  </option>
                ))}
              </select>
            )}
            {!automatic && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => open("future")}
                disabled={busy}
              >
                Set up automation
              </Button>
            )}
            {option.eligible > 0 && (
              <Button size="sm" disabled={busy} onClick={() => open("saved")}>
                Assess saved answers
              </Button>
            )}
          </div>
        )}
      </div>
      {error && (
        <div className={ui.buttons}>
          <p role="alert">{error}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setError("");
              reload((v) => v + 1);
            }}
          >
            Refresh
          </Button>
        </div>
      )}
      {recent.map(activity)}
      {data && data.evidence.length > 0 && (
        <details>
          <summary>Recent assessments ({data.evidence.length})</summary>
          <ul className={styles.questions}>
            {data.evidence.map(({ checkId, revision, judgment: j }) => (
              <li
                key={[checkId, revision, j.name].join("/")}
                className={styles.record}
              >
                <div className={styles.info}>
                  <Link
                    href={
                      back +
                      "&view=checks&check=" +
                      checkId +
                      "&revision=" +
                      revision +
                      "#answer"
                    }
                    prefetch={false}
                    className="flex flex-wrap items-center gap-2 text-sm"
                  >
                    <strong>{j.name}</strong>
                    <span className="capitalize">{j.tone}</span>
                    <span>
                      {j.recommended === true
                        ? "Recommended"
                        : j.recommended === false
                          ? "Advised against"
                          : j.excerpt
                            ? "No clear recommendation"
                            : "Insufficient evidence"}
                    </span>
                    <ArrowUpRight size={14} />
                  </Link>
                  {j.excerpt && <span>“{j.excerpt}”</span>}
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
      {earlier.length > 0 && (
        <details>
          <summary>Earlier approvals ({earlier.length})</summary>
          <div className={styles.stack}>{earlier.map(activity)}</div>
        </details>
      )}
      {draft && (
        <Confirmation
          draft={draft}
          busy={busy}
          close={() => setDraft(null)}
          submit={(input) => void submit(input)}
        />
      )}
    </section>
  );
}
