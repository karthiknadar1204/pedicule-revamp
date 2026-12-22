"use client";

import {
  can,
  type CheckDetail,
  type CheckStatus,
  type CheckSummary,
  type Project,
  type Workspace,
} from "@repo/contracts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { portfolio, workspacePath } from "../paths";
import { payers, time, usd } from "../providers/format";
import { Evidence } from "./evidence";
import { Suggestions } from "./suggestions";
import ui from "../workspace.module.css";
import styles from "../library/library.module.css";
import css from "./checks.module.css";

type Scope = { workspace: Workspace; project: Project };
const messages = {
  queued: "Waiting for a worker.",
  submitting: "Sending the approved request to OpenAI.",
  waiting: "Waiting for OpenAI to return the answer.",
  analyzing: "Reading the saved response and collecting evidence.",
  failed:
    "The request failed. Check the cost before deciding whether to try again.",
  unresolved:
    "We could not confirm the provider outcome. The budget stays on hold. Starting a new check may charge you twice.",
  completed: "",
} satisfies Record<CheckStatus, string>;

function active(check: CheckSummary) {
  return ["queued", "submitting", "waiting", "analyzing"].includes(
    check.status,
  );
}

function useRefresh(active: boolean) {
  const router = useRouter();
  const [refreshing, start] = useTransition();
  useEffect(() => {
    if (!active || refreshing) return;
    const timer = setInterval(() => {
      if (!document.hidden) start(() => router.refresh());
    }, 2500);
    return () => clearInterval(timer);
  }, [active, refreshing, router]);
}

function Status({ check }: { check: CheckSummary }) {
  const label = check.status;
  return (
    <span
      className={
        label === "completed"
          ? styles.good
          : active(check)
            ? styles.badge
            : styles.warning
      }
    >
      {label[0]!.toUpperCase() + label.slice(1)}
    </span>
  );
}

function cost(check: CheckSummary) {
  if (check.status === "failed" && check.costMicros === null)
    return "No charge";
  if (check.costMicros !== null) return usd(check.costMicros);
  return active(check) ? "Pending" : "Unknown";
}

function History({
  checks,
  back,
  name,
}: {
  checks: CheckSummary[];
  back: string;
  name: string;
}) {
  return (
    <section className={styles.card}>
      <h2>
        {name} ({checks.length})
      </h2>
      {checks.length === 0 ? (
        <p>No requests yet.</p>
      ) : (
        <ul className={styles.questions}>
          {checks.map((check) => (
            <li className={styles.record} key={check.id}>
              <div className={ui.row}>
                <div className={styles.info}>
                  <strong>
                    <Link
                      className={css.link}
                      prefetch={false}
                      href={back + "&view=checks&check=" + check.id}
                    >
                      {check.purpose === "measurement"
                        ? check.question
                        : "Onboarding suggestions"}
                    </Link>
                  </strong>
                  <span>
                    {time(check.createdAt)} · {check.model} · {check.market} ·{" "}
                    {check.search ? "Search on" : "Search off"}
                  </span>
                </div>
                <div className={ui.buttons}>
                  <Status check={check} />
                  <strong>{cost(check)}</strong>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function Checks({
  workspace,
  project,
  initial,
}: Scope & { initial: CheckSummary[] }) {
  const back = portfolio(workspace.id) + "&project=" + project.id;
  useRefresh(initial.some(active));
  return (
    <>
      <Link className={ui.back} prefetch={false} href={back}>
        ← {project.name}
      </Link>
      <div className={styles.stack}>
        <div className={ui.row}>
          <h1>Checks</h1>
          <Link
            className={ui.primary}
            prefetch={false}
            href={back + "&view=providers"}
          >
            Providers and budgets
          </Link>
        </div>
        <p>
          Open a request to see its answer, cost and evidence. Onboarding
          requests stay separate from visibility measurements.
        </p>
        <History
          name="Measurements"
          back={back}
          checks={initial.filter((check) => check.purpose === "measurement")}
        />
        <History
          name="Onboarding"
          back={back}
          checks={initial.filter((check) => check.purpose === "onboarding")}
        />
      </div>
    </>
  );
}

function CopyLink() {
  const [message, setMessage] = useState("");
  return (
    <div className={ui.buttons}>
      <button
        className={ui.secondary}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(location.href);
            setMessage("Copied");
          } catch {
            setMessage("Copy the address from your browser.");
          }
        }}
      >
        Copy link
      </button>
      {message && <p aria-live="polite">{message}</p>}
    </div>
  );
}

export function Details({
  workspace,
  project,
  initial: check,
  reviewed,
}: Scope & { initial: CheckDetail; reviewed: boolean }) {
  const back = portfolio(workspace.id) + "&project=" + project.id;
  const path =
    workspacePath(workspace.id) +
    "/projects/" +
    project.id +
    "/checks/" +
    check.id;
  const owner = can(workspace.role, "spend");
  const setup = check.purpose === "onboarding";
  const { answer } = check;
  useRefresh(active(check));
  return (
    <>
      <Link
        aria-label="Checks"
        className={ui.back}
        prefetch={false}
        href={back + "&view=checks"}
      >
        ← Checks
      </Link>
      <div className={styles.stack}>
        <div className={ui.row}>
          <h1>{setup ? "Onboarding suggestions" : "Check details"}</h1>
          <CopyLink />
        </div>
        <section className={styles.card}>
          <div className={ui.row}>
            <div className={ui.buttons}>
              <span role="status">
                <Status check={check} />
              </span>
              <p>
                {project.name} · {time(check.createdAt)}
              </p>
            </div>
            <strong>
              {setup ? "Onboarding cost" : "Cost"} · {cost(check)}
            </strong>
          </div>
          <p>
            {payers[check.funding]} · {usd(check.maximumMicros)} maximum
            {check.finishedAt && " · Finished " + time(check.finishedAt)}
          </p>
          {messages[check.status] && (
            <div className={styles.inset}>
              <p>
                {check.error === "OPENAI_QUOTA_EXHAUSTED"
                  ? "The OpenAI account is out of API credits. The budget hold was released. Add credits to that account before approving another request."
                  : messages[check.status]}{" "}
                {active(check) &&
                  "This page updates automatically. You can close it and return from Checks."}
              </p>
              {check.error && <p>{check.error}</p>}
            </div>
          )}
          {!setup && (
            <>
              <h2>Question</h2>
              <div className={css.text}>{check.question}</div>
            </>
          )}
          <p>
            {check.model} · {check.market} · {check.language} ·{" "}
            {check.search ? "Search on" : "Search off"}
          </p>
          <details>
            <summary>Request details</summary>
            <div className={styles.stack}>
              {setup && (
                <>
                  <strong>Prompt</strong>
                  <div className={css.text}>{check.question}</div>
                </>
              )}
              <strong>System instructions</strong>
              <div className={css.text}>{check.instructions}</div>
              {check.setVersion !== null && (
                <p>
                  Set version {check.setVersion} · Question revision{" "}
                  {check.revision}
                </p>
              )}
              <p>Check ID · {check.id}</p>
              <p>Quote ID · {check.quoteId}</p>
              {check.observationId && (
                <p>Observation ID · {check.observationId}</p>
              )}
            </div>
          </details>
        </section>
        {check.proposals && (
          <Suggestions
            proposals={check.proposals}
            decision={check.decision}
            path={path}
            back={back}
            reviewed={reviewed}
            owner={owner}
          />
        )}
        {answer && !setup && <Evidence answer={answer} />}
        {(answer || check.receiptId) && (
          <section className={styles.card}>
            <h2>Provider response</h2>
            {answer && (
              <>
                <div className={styles.grid}>
                  <div>
                    <strong>Model</strong>
                    <p>{answer.observedModel}</p>
                  </div>
                  <div>
                    <strong>Region</strong>
                    <p>{answer.region ?? "Unknown"}</p>
                  </div>
                  <div>
                    <strong>Observed</strong>
                    <p>{time(answer.observedAt)}</p>
                  </div>
                </div>
                <p>
                  {answer.inputTokens} input tokens · {answer.cachedTokens}{" "}
                  cached · {answer.outputTokens} output tokens ·{" "}
                  {answer.searchCalls} search calls
                </p>
                {setup && (
                  <details>
                    <summary>Original output</summary>
                    <div className={css.text}>{answer.text}</div>
                  </details>
                )}
              </>
            )}
            {check.receiptId && <p>OpenAI response ID · {check.receiptId}</p>}
            {owner && check.finishedAt && check.receiptId && (
              <div>
                <a
                  className={ui.secondary}
                  href={path + "/receipt"}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open provider receipt
                </a>
              </div>
            )}
          </section>
        )}
      </div>
    </>
  );
}
