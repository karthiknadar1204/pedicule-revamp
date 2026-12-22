"use client";

import { task, type SummaryPeriod, type Task } from "@repo/contracts";
import { useEffect, useState } from "react";
import styles from "./workspace.module.css";

const periods = { all: "All time", "30d": "Last 30 days" };
const timestamp = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
});

async function request(path: string, init: RequestInit) {
  const timeout = AbortSignal.timeout(15000);
  const response = await fetch(path, {
    ...init,
    cache: "no-store",
    redirect: "error",
    signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
  });
  if ([401, 403, 404].includes(response.status)) return "denied";
  if (!response.ok) throw new Error("Summary request failed");
  const value = await response.json();
  return value === null ? null : task.parse(value);
}

function Result({ summary }: { summary: Task }) {
  if (summary.status === "cancelled") return <p>Summary cancelled.</p>;
  if (summary.status === "review")
    return <p role="alert">Your summary could not finish and needs review.</p>;
  if (!summary.result) {
    const progress =
      summary.status === "running"
        ? "Generating your summary."
        : summary.lastError
          ? "Waiting to retry."
          : "Summary queued.";
    return <p>{progress} You can close this page and return later.</p>;
  }

  return (
    <>
      <p>
        {periods[summary.period]}
        {summary.finishedAt && (
          <time dateTime={summary.finishedAt}>
            {" · Generated "}
            {timestamp.format(new Date(summary.finishedAt))}
          </time>
        )}
      </p>
      <dl className={styles.counts}>
        <div>
          <dt>Project events</dt>
          <dd>{summary.result.events}</dd>
        </div>
        <div>
          <dt>Renames</dt>
          <dd>{summary.result.renames}</dd>
        </div>
        <div>
          <dt>Schedule changes</dt>
          <dd>{summary.result.scheduleChanges}</dd>
        </div>
      </dl>
    </>
  );
}

export function ProjectSummary({ path }: { path: string }) {
  const [summary, setSummary] = useState<Task | "denied" | null>();
  const [period, setPeriod] = useState<SummaryPeriod>("all");
  const [requestKey, setRequestKey] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<"read" | "write" | null>(null);
  const active =
    summary &&
    summary !== "denied" &&
    (summary.status === "queued" || summary.status === "running");
  const target = active ? "/api/v1/tasks/" + summary.id : path;

  useEffect(() => {
    if (saving || error === "read" || (!active && summary !== undefined))
      return;
    const controller = new AbortController();
    const timer = setTimeout(
      async () => {
        try {
          const latest = await request(target, { signal: controller.signal });
          if (controller.signal.aborted) return;
          setSummary(latest);
          setError(null);
          if (latest && latest !== "denied") setPeriod(latest.period);
        } catch {
          if (!controller.signal.aborted) setError("read");
        }
      },
      active ? 2000 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [active, error, saving, summary, target]);

  if (summary === "denied")
    return <p role="alert">You no longer have access to this summary.</p>;

  async function submit() {
    setSaving(true);
    setError(null);
    try {
      if (active) {
        setSummary(await request(target, { method: "DELETE" }));
        return;
      }
      const key = requestKey ?? crypto.randomUUID();
      setRequestKey(key);
      const created = await request(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestKey: key, period }),
      });
      setSummary(created);
      setRequestKey(undefined);
    } catch {
      setError("write");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={styles.summary} aria-labelledby="summary-title">
      <h2 id="summary-title">Project summary</h2>
      <div aria-live="polite">
        {summary === undefined && !error && <p>Loading summary…</p>}
        {summary === null && (
          <p>Count project events, renames and schedule changes.</p>
        )}
        {summary && <Result summary={summary} />}
        {error && (
          <p role="alert">Could not update the summary. Please try again.</p>
        )}
      </div>
      {error === "read" ? (
        <button className={styles.secondary} onClick={() => setError(null)}>
          Retry
        </button>
      ) : (
        <div className={styles.buttons}>
          <select
            aria-label="Summary period"
            disabled={saving || summary === undefined || !!active}
            value={period}
            onChange={(event) => {
              setPeriod(event.target.value === "30d" ? "30d" : "all");
              setRequestKey(undefined);
              setError(null);
            }}
          >
            <option value="all">{periods.all}</option>
            <option value="30d">{periods["30d"]}</option>
          </select>
          <button
            className={active ? styles.secondary : styles.primary}
            disabled={saving || summary === undefined}
            onClick={submit}
          >
            {active ? "Cancel summary" : "Generate summary"}
          </button>
        </div>
      )}
    </section>
  );
}
