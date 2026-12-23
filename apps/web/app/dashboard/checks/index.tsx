"use client";

import {
  can,
  type AnalysisHistory,
  type CheckDetail,
  type CheckStatus,
  type CheckSummary,
  type Outcome,
  type Project,
  type RunProgress,
  type Workspace,
} from "@repo/contracts";
import { ArrowUpRight, Plus } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { ReportSheet } from "@/components/ui/detail-sheet";
import { Input } from "@/components/ui/input";
import { useState } from "react";
import { useRefresh } from "../refresh";
import { Progress, Cancel } from "./progress";
import { portfolio, workspacePath } from "../paths";
import { payers, route, routeSuppliers, time, usd } from "../providers/format";
import { CaptureDetails } from "./evidence";
import { AutomaticAssessments } from "./automatic-assessments";
import { Analysis } from "./analysis";
import { Suggestions } from "./suggestions";
import ui from "../workspace.module.css";
import styles from "../library/library.module.css";
import css from "./checks.module.css";

type Scope = { workspace: Workspace; project: Project };
const messages = {
  queued: "Waiting to start.",
  submitting: "Sending the approved request to the provider.",
  waiting: "Waiting for the provider to return the result.",
  analyzing: "Reading the saved response and collecting evidence.",
  failed:
    "The request failed. Check the cost before deciding whether to try again.",
  unresolved:
    "We could not confirm the provider outcome. The budget stays on hold. Starting a new check may charge you twice.",
  completed: "",
  canceled: "Canceled before submission.",
} satisfies Record<CheckStatus, string>;

const outcomes = {
  answered: "Answered",
  no_overview: "No AI Overview",
  unsupported: "Unsupported",
  refused: "Refused",
  failed: "Failed",
  skipped: "Skipped",
  canceled: "Canceled",
  pending: "Pending",
  unknown_submission: "Submission unknown",
} satisfies Record<Outcome, string>;

function message(check: CheckDetail) {
  if (check.error === "DATAFORSEO_40101")
    return "The search engine returned an internal error. This check is excluded from visibility metrics.";
  if (check.error === "OPENAI_QUOTA_EXHAUSTED")
    return "The OpenAI account is out of API credits. There was no charge for this request. Add credits before approving another request.";
  if (check.error === "BUDGET_EXCEEDED")
    return "Another request in this comparison exceeded its quoted maximum. This request was stopped before submission.";
  if (check.outcome === "no_overview")
    return "The provider confirmed the Google results page had no AI Overview.";
  if (check.outcome === "refused")
    return "The assistant declined to answer this question.";
  if (check.outcome === "skipped") return "Skipped before submission.";
  if (check.outcome === "unsupported")
    return "The provider does not support the requested settings.";
  return messages[check.status];
}

function active(check: CheckSummary) {
  return ["queued", "submitting", "waiting", "analyzing"].includes(
    check.status,
  );
}

function Status({ check }: { check: CheckSummary }) {
  if (active(check))
    return (
      <span className={styles.badge}>
        {check.status[0]!.toUpperCase() + check.status.slice(1)}
      </span>
    );
  const completed =
    check.outcome === "answered" || check.outcome === "no_overview";
  return (
    <span className={completed ? styles.good : styles.warning}>
      {completed && "Completed · "}
      {outcomes[check.outcome]}
    </span>
  );
}

function cost(check: CheckSummary) {
  if (
    ["failed", "canceled"].includes(check.status) &&
    check.costMicros === null
  )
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
  if (!checks.length) return null;
  return (
    <section className={styles.card}>
      <h2>
        {name} ({checks.length})
      </h2>
      <ul className={styles.questions}>
        {checks.map((check) => (
          <li className={css.history} key={check.id}>
            <Link
              prefetch={false}
              scroll={false}
              href={back + "&view=checks&check=" + check.id}
            >
              <div className={styles.info}>
                <strong>
                  {check.purpose === "measurement"
                    ? check.question
                    : check.variation
                      ? "Topic variations"
                      : "Onboarding suggestions"}
                </strong>
                <span>
                  {check.route.assistant} · {check.market} ·{" "}
                  {check.search ? "Search on" : "Search off"}
                  {check.comparisonId !== check.id &&
                    " · Repeat " + check.repeat}
                  {" · "}
                  <time dateTime={check.createdAt}>
                    {time(check.createdAt)}
                  </time>
                </span>
              </div>
              <div className={ui.buttons}>
                <Status check={check} />
                <span className={css.amount}>{cost(check)}</span>
                <ArrowUpRight size={14} />
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Checks({
  workspace,
  project,
  initial,
  detailOpen,
}: Scope & { initial: CheckSummary[]; detailOpen: boolean }) {
  const back = portfolio(workspace.id) + "&project=" + project.id;
  const spend = can(workspace.role, "spend");
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const rows = term
    ? initial.filter((check) =>
        [
          check.question,
          check.market,
          check.route.assistant,
          route(check.route),
          outcomes[check.outcome],
        ].some((value) => value.toLowerCase().includes(term)),
      )
    : initial;
  useRefresh(!detailOpen && initial.some(active), 2500);
  return (
    <div className={styles.stack}>
      <div className={ui.row}>
        <h1>Checks</h1>
        <div className={ui.buttons}>
          {can(workspace.role, "schedules.manage") && (
            <Link
              className={buttonVariants({ variant: "outline" })}
              prefetch={false}
              href={back + "&view=providers&section=schedules"}
            >
              Schedules
            </Link>
          )}
          {spend && (
            <Link
              className={buttonVariants()}
              prefetch={false}
              href={back + "&view=providers&section=plan"}
            >
              <Plus /> Plan a check
            </Link>
          )}
        </div>
      </div>
      {!initial.length && (
        <div className={styles.welcome}>
          <h2>No checks yet</h2>
          <p>
            {spend
              ? "Choose an approved question set and preview the cost before running it."
              : "Answers and their sources will appear here after the first check."}
          </p>
        </div>
      )}
      {spend && (
        <AutomaticAssessments
          key={project.id}
          path={
            workspacePath(workspace.id) +
            "/projects/" +
            project.id +
            "/assessments"
          }
          back={back}
          answered={
            initial.filter(
              (c) => c.purpose === "measurement" && c.outcome === "answered",
            ).length
          }
        />
      )}
      {initial.length > 0 && (
        <Input
          type="search"
          aria-label="Search checks"
          placeholder="Search questions, assistants or markets"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      {!!initial.length && !rows.length && (
        <p role="status">No matching checks.</p>
      )}
      <History
        name="Measurements"
        back={back}
        checks={rows.filter((check) => check.purpose === "measurement")}
      />
      <History
        name="Topic variations"
        back={back}
        checks={rows.filter((check) => check.variation)}
      />
      <History
        name="Onboarding"
        back={back}
        checks={rows.filter(
          (check) => check.purpose === "onboarding" && !check.variation,
        )}
      />
    </div>
  );
}

function Comparison({
  checks,
  selectedId,
  back,
}: {
  checks: CheckDetail[];
  selectedId: string;
  back: string;
}) {
  const recorded = checks.reduce(
    (sum, check) => sum + (check.costMicros ?? 0),
    0,
  );
  const maximum = checks.reduce((sum, check) => sum + check.maximumMicros, 0);
  const grouped = new Map<string, CheckDetail[]>();
  for (const item of checks) {
    const id = item.promptId + "/" + item.market;
    const group = grouped.get(id);
    if (group) group.push(item);
    else grouped.set(id, [item]);
  }
  return (
    <section className={styles.stack} id="comparison">
      <div className={ui.row}>
        <h2>Compare answers</h2>
        <p>
          {checks.length} requests · {usd(recorded)} recorded · {usd(maximum)}{" "}
          maximum
        </p>
      </div>
      <div className={css.groups}>
        {Array.from(grouped.values()).map((group, index) => {
          const first = group[0]!;
          if (grouped.size === 1)
            return (
              <Cards
                key={first.id}
                checks={group}
                selectedId={selectedId}
                back={back}
                suffix=""
              />
            );
          return (
            <details
              key={first.id}
              open={
                grouped.size <= 4 ||
                group.some((item) => item.id === selectedId)
              }
            >
              <summary>
                {first.market} · {first.question}
              </summary>
              <Cards
                checks={group}
                selectedId={selectedId}
                back={back}
                suffix={" · Group " + (index + 1)}
              />
            </details>
          );
        })}
      </div>
    </section>
  );
}

function Cards({
  checks,
  selectedId,
  back,
  suffix,
}: {
  checks: CheckDetail[];
  selectedId: string;
  back: string;
  suffix: string;
}) {
  return (
    <div className={css.comparison}>
      {checks.map((item) => {
        const current = item.id === selectedId;
        const label =
          item.route.assistant + " · Repeat " + item.repeat + suffix;
        return (
          <article
            key={item.id}
            className={styles.card}
            data-selected={current}
          >
            <div>
              <div className={ui.row}>
                <h3>{item.route.assistant}</h3>
                <span className={styles.badge}>Repeat {item.repeat}</span>
              </div>
              <p>{route(item.route)}</p>
              <p>
                {item.model} · {item.search ? "Search on" : "Search off"}
              </p>
            </div>
            <div className={ui.row}>
              <Status check={item} />
              <strong>{cost(item)}</strong>
            </div>
            {item.answer ? (
              <>
                <div className={css.excerpt}>{item.answer.text}</div>
                <p>{item.answer.citations.length} citations captured</p>
              </>
            ) : (
              <p>{message(item)}</p>
            )}
            <Link
              aria-current={current ? "true" : undefined}
              aria-label={"Open " + label}
              prefetch={false}
              className={css.link}
              href={back + "&view=checks&check=" + item.id + "#observation"}
            >
              {current ? "Selected check" : "Open check"} →
            </Link>
          </article>
        );
      })}
    </div>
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
  revision,
  analysis,
  comparison,
  progress,
  reviewed,
}: Scope & {
  initial: CheckDetail;
  revision: number | null;
  analysis: AnalysisHistory | null;
  comparison: CheckDetail[];
  progress: RunProgress;
  reviewed: boolean;
}) {
  const back = portfolio(workspace.id) + "&project=" + project.id;
  const projectPath = workspacePath(workspace.id) + "/projects/" + project.id;
  const path = projectPath + "/checks/" + check.id;
  const owner = can(workspace.role, "spend");
  const setup = check.purpose === "onboarding";
  const { answer, capture } = check;
  const note = message(check);
  useRefresh(
    progress.pending > 0 ||
      comparison.some(active) ||
      !!analysis?.pending ||
      analysis?.versions[0]?.assessment === "pending",
    2500,
  );
  const list = back + "&view=checks";
  return (
    <ReportSheet
      closeHref={list}
      title={
        check.variation
          ? "Topic variations"
          : setup
            ? "Onboarding suggestions"
            : "Check details"
      }
      navigation={
        <Link
          aria-label="Back to checks"
          className={ui.back}
          scroll={false}
          prefetch={false}
          href={list}
        >
          ← Checks
        </Link>
      }
    >
      <div className={styles.stack}>
        <div className={ui.buttons}>
          {comparison.length > 1 && (
            <a className={ui.secondary} href="#comparison">
              Compare answers
            </a>
          )}
          {answer && analysis && (
            <a className={ui.secondary} href="#answer">
              View answer
            </a>
          )}
          <CopyLink />
        </div>
        {!setup && (
          <section className={styles.card}>
            <h2>Question</h2>
            <div className={css.text}>{check.question}</div>
            <p>
              Requested market · {check.market} · Language · {check.language}
            </p>
          </section>
        )}
        <Progress
          path={path}
          result={progress}
          allowCancel={
            owner && comparison.some((item) => item.status === "queued")
          }
        />
        <section className={styles.card} id="observation">
          <div>
            <h2>
              {check.route.assistant}
              {comparison.length > 1 && " · Repeat " + check.repeat}
            </h2>
            <p>{route(check.route)}</p>
          </div>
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
              {check.variation
                ? "Generation cost"
                : setup
                  ? "Onboarding cost"
                  : "Cost"}{" "}
              · {cost(check)}
            </strong>
          </div>
          {note && (
            <div className={styles.inset}>
              <p>
                {note}{" "}
                {active(check) &&
                  "This page updates automatically. You can close it and return from Checks."}
              </p>
              {check.error && <p>{check.error}</p>}
            </div>
          )}
          <p>
            {payers[check.funding]} · {usd(check.maximumMicros)} maximum ·{" "}
            {check.search ? "Search on" : "Search off"}
            {setup && " · " + check.market + " · " + check.language}
          </p>
          {owner && comparison.length > 1 && check.status === "queued" && (
            <div>
              <Cancel path={path} slot={true} />
            </div>
          )}
          <details>
            <summary>Request details</summary>
            <div className={styles.stack}>
              <p>
                Requested model · {check.model}
                {check.finishedAt && " · Finished " + time(check.finishedAt)}
              </p>
              {setup && (
                <>
                  <strong>Prompt</strong>
                  <div className={css.text}>{check.question}</div>
                </>
              )}
              {check.instructions && (
                <>
                  <strong>System instructions</strong>
                  <div className={css.text}>{check.instructions}</div>
                </>
              )}
              {check.setVersion !== null && (
                <p>
                  Set version {check.setVersion} · Question revision{" "}
                  {check.revision}
                </p>
              )}
              <p>
                Capabilities v{check.route.capabilityVersion} · Repeat{" "}
                {check.repeat}
              </p>
              {comparison.length > 1 && (
                <p>Comparison ID · {check.comparisonId}</p>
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
        {answer && analysis && (
          <Analysis
            answer={answer}
            capture={capture}
            history={analysis}
            initialRevision={revision}
            path={projectPath + "/answers/" + answer.id}
            library={back + "&view=library&section=setup"}
            comparison={comparison.filter((item) => item.answer).length > 1}
            manage={can(workspace.role, "prompts.manage")}
            owner={owner}
            funding={check.funding}
          />
        )}
        {comparison.length > 1 && (
          <Comparison checks={comparison} selectedId={check.id} back={back} />
        )}
        {(answer || capture || check.receiptId) && (
          <section className={styles.card}>
            <h2>Provider response</h2>
            <CaptureDetails check={check} />
            {answer && setup && (
              <details>
                <summary>Original output</summary>
                <div className={css.text}>{answer.text}</div>
              </details>
            )}
            {check.receiptId && (
              <p>
                {routeSuppliers[check.route.supplier]} response ID ·{" "}
                {check.receiptId}
              </p>
            )}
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
    </ReportSheet>
  );
}
