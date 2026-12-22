import {
  assessmentMicros,
  extractSources,
  type AnalysisHistory,
  type AnalysisVersion,
  type Answer,
  type Capture,
  type Funding,
  type ReanalysisInput,
  type AssessmentInput,
} from "@repo/contracts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { payers, time, usd } from "../providers/format";
import { AnswerText, Sources } from "./evidence";
import { Mentions } from "./mentions";
import ui from "../workspace.module.css";
import styles from "../library/library.module.css";
import css from "./checks.module.css";

type Props = {
  answer: Answer;
  capture: Capture | null;
  history: AnalysisHistory;
  initialRevision: number | null;
  path: string;
  library: string;
  comparison: boolean;
  manage: boolean;
  owner: boolean;
  funding: Funding;
};

function Assessment({
  version,
  funding,
  approve,
  busy,
}: {
  version: AnalysisVersion;
  funding: Funding;
  approve: (() => void) | null;
  busy: boolean;
}) {
  const [consent, setConsent] = useState(false);
  const { assessment, costMicros } = version;
  return (
    <>
      {assessment === "denied" && (
        <p role="status">
          Assessment denied. Tone and recommendation · <strong>Unknown</strong>.
          Review your budget and provider access before approving another
          request.
        </p>
      )}
      {assessment === "pending" && <p role="status">Assessing mentions…</p>}
      {assessment === "unknown" && (
        <p>
          The assessment could not be confirmed. Tone and recommendation remain
          unknown.
        </p>
      )}
      {costMicros !== null && assessment !== "none" && (
        <p>
          Assessment cost · {usd(costMicros)} · {payers[funding]}
        </p>
      )}
      {approve && (
        <div className={styles.inset}>
          <strong>Assess tone and recommendation</strong>
          <p>
            Send excerpts for the first eight confirmed brands to GPT-5.4 nano
            in one request. OpenAI stores the request and response for
            background processing. Other brands remain unassessed.
          </p>
          <label className={styles.check}>
            <input
              type="checkbox"
              aria-label="Approve assessment charge"
              checked={consent}
              disabled={busy}
              onChange={(event) => setConsent(event.target.checked)}
            />
            I approve up to {usd(assessmentMicros)} · {payers[funding]}
          </label>
          <button
            type="button"
            className={ui.primary}
            disabled={!consent || busy}
            onClick={() => {
              setConsent(false);
              approve();
            }}
          >
            Assess mentions
          </button>
        </div>
      )}
    </>
  );
}

export function Analysis({
  answer,
  capture,
  history,
  initialRevision,
  path,
  library,
  comparison,
  manage,
  owner,
  funding,
}: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [revision, select] = useState(initialRevision);
  const latest = history.versions[0];
  const version =
    history.versions.find((item) => item.revision === revision) ?? latest;
  const current = latest === version;
  const busy = pending || history.pending || latest?.assessment === "pending";
  const edit = manage && current;
  const assess =
    owner &&
    current &&
    history.canAssess &&
    version &&
    (version.assessment === "none" || version.assessment === "denied") &&
    version.mentions.some((item) => !item.review && item.kind !== "domain");
  function submit(
    input:
      Omit<AssessmentInput, "requestKey"> | Omit<ReanalysisInput, "requestKey">,
  ) {
    setError("");
    const action = "scope" in input ? "reanalyze" : "assess";
    start(async () => {
      try {
        const response = await fetch(path + "/" + action, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...input, requestKey: crypto.randomUUID() }),
          redirect: "error",
          signal: AbortSignal.timeout(30000),
        });
        if (response.status === 401) return window.location.reload();
        if (!response.ok) {
          setError(
            response.status === 409
              ? "The analysis or available budget changed. Review the latest version."
              : "Could not start this request. Check your access and reload the answer.",
          );
        } else select(null);
      } catch {
        setError(
          "Could not confirm the request. Check the latest version before trying again.",
        );
      }
      router.refresh();
    });
  }
  return (
    <>
      <section id="answer" className={styles.card}>
        <h2>Answer</h2>
        <AnswerText answer={answer} mentions={version?.mentions ?? []} />
        {version && version.mentions.length > 0 && (
          <div className={css.roles}>
            {version.mentions.some((m) => !m.review && m.kind !== "domain") && (
              <span className={styles.good}>Confirmed mention</span>
            )}
            {version.mentions.some((m) => m.review) && (
              <span className={styles.warning}>Needs review</span>
            )}
            {version.mentions.some((m) => m.kind === "domain") && (
              <span className={styles.badge}>Domain reference</span>
            )}
          </div>
        )}
      </section>
      <section className={styles.card} aria-label="Brand mentions">
        <div className={ui.row}>
          <h2>Brand mentions</h2>
          {version && (
            <label className={css.versions}>
              Analysis version
              <select
                value={version.revision}
                disabled={pending}
                onChange={(event) => {
                  setError("");
                  select(Number(event.target.value));
                }}
              >
                {history.versions.map((item) => (
                  <option key={item.revision} value={item.revision}>
                    v{item.revision} · {time(item.createdAt)}
                    {item.revision === 1 && " · Original"}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {version && (
          <p>
            Rule · {version.rule}
            {!current && " · Saved version"}
          </p>
        )}
        {history.pending && <p role="status">Analyzing saved answers…</p>}
        {!version && !history.pending && <p>No saved analysis yet.</p>}
        {error && <p role="alert">{error}</p>}
        {version && (
          <>
            <Mentions
              version={version}
              text={answer.text}
              busy={busy}
              review={
                edit ? (review) => submit({ scope: "answer", review }) : null
              }
            />
            <Assessment
              key={version.revision}
              version={version}
              funding={funding}
              busy={busy}
              approve={
                assess
                  ? () =>
                      submit({
                        revision: version.revision,
                        maximumMicros: assessmentMicros,
                      })
                  : null
              }
            />
          </>
        )}
        {edit && (
          <div className={styles.stack}>
            <p>
              Reanalysis uses your current aliases and saved answers. It
              preserves past versions and makes no paid requests.
            </p>
            <div className={ui.buttons}>
              <Link className={ui.secondary} prefetch={false} href={library}>
                Edit aliases
              </Link>
              <button
                type="button"
                className={ui.secondary}
                disabled={busy}
                onClick={() => submit({ scope: "answer" })}
              >
                Reanalyze answer
              </button>
              {comparison && (
                <button
                  type="button"
                  className={ui.secondary}
                  disabled={busy}
                  onClick={() => submit({ scope: "comparison" })}
                >
                  Reanalyze comparison
                </button>
              )}
            </div>
          </div>
        )}
      </section>
      <Sources evidence={version ?? extractSources(answer, capture)} />
    </>
  );
}
