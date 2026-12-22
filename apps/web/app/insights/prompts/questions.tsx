"use client";

import type {
  Metric,
  Question,
  QuestionStatus,
  ReportRecord,
} from "@repo/contracts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { channels, percent } from "../links";
import ui from "../insights.module.css";
import css from "./prompts.module.css";

export type PromptRow = {
  id: string;
  label: string;
  question: Question | undefined;
  result: {
    channel: ReportRecord["channel"];
    rate: Metric;
    scheduled: number;
  } | null;
};

const actions = {
  approved: "Approve",
  paused: "Pause",
  draft: "Restore draft",
  archived: "Archive",
} as const;

function Prompt({ row, base }: { row: PromptRow; base: string }) {
  const { id, question, label, result } = row;
  return (
    <>
      <div className={css.info}>
        {result ? (
          <Link
            prefetch={false}
            className={css.title}
            aria-describedby={id + "-" + result.channel}
            href={
              base +
              "&promptIdDetail=" +
              id +
              "&promptChannel=" +
              result.channel
            }
          >
            {label}
          </Link>
        ) : (
          <strong>{label}</strong>
        )}
        {question && (
          <div className={ui.muted}>
            {question.text !== label && <p>Current text · {question.text}</p>}
            Current v{question.revision} · {question.status} · {question.track}
            {!result && (
              <>
                {" "}
                · {question.market} · {question.language}
                <p>Intended page · {question.targetUrl}</p>
              </>
            )}
          </div>
        )}
      </div>
      {result && (
        <div id={id + "-" + result.channel} className={css.score}>
          <span className={ui.tag}>{channels[result.channel]}</span>
          <div>
            <strong>{percent(result.rate.value)}</strong>
            <p className={ui.muted}>
              {result.rate.numerator} of {result.rate.denominator} eligible ·{" "}
              {result.scheduled} {result.scheduled === 1 ? "check" : "checks"}
            </p>
          </div>
        </div>
      )}
    </>
  );
}

export function Questions({
  rows,
  path,
  base,
  canManage,
}: {
  rows: PromptRow[];
  path: string;
  base: string;
  canManage: boolean;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>([]);
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const revisions = new Map<string, number>();
  for (const { question } of rows)
    if (question) revisions.set(question.id, question.revision);
  const full = selected.length === revisions.size;

  function choose(ids: string[]) {
    setSelected(ids);
    setError("");
    setNotice("");
  }

  function update(status: QuestionStatus) {
    const items = selected.map((id) => ({ id, revision: revisions.get(id) }));
    setError("");
    start(async () => {
      try {
        const response = await fetch(path + "/prompts/review", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items, status }),
          redirect: "error",
          signal: AbortSignal.timeout(30000),
        });
        if ([401, 403, 404].includes(response.status))
          return window.location.reload();
        if (response.status === 409)
          return setError(
            "A question changed. Reload to review the latest version.",
          );
        if (!response.ok)
          return setError(
            "Could not update the selected questions. Please try again.",
          );
        setSelected([]);
        setNotice(
          "Updated " +
            items.length +
            (items.length === 1 ? " question." : " questions."),
        );
        router.refresh();
      } catch {
        setError("Check your connection and reload to see the current status.");
      }
    });
  }

  return (
    <>
      {canManage && revisions.size > 0 && (
        <div className={css.bulk}>
          <label>
            <input
              type="checkbox"
              aria-label="Select this page"
              disabled={pending}
              checked={full}
              onChange={() => choose(full ? [] : [...revisions.keys()])}
            />
            {selected.length
              ? selected.length + " selected"
              : "Select this page"}
          </label>
          {selected.length > 0 &&
            (Object.keys(actions) as QuestionStatus[]).map((status) => (
              <button
                className={ui.button}
                disabled={pending}
                key={status}
                onClick={() => update(status)}
              >
                {actions[status]}
              </button>
            ))}
          {error && <span role="alert">{error}</span>}
          <span role="status">{pending ? "Updating…" : notice}</span>
        </div>
      )}
      <ul className={css.list} aria-label="Prompts">
        {rows.map((row) => {
          const { id, label, question, result } = row;
          const checked = selected.includes(id);
          return (
            <li
              key={id + "-" + result?.channel}
              className={css.item}
              data-selected={checked}
            >
              {canManage && question && (
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={pending}
                  aria-label={"Select " + label}
                  aria-describedby={
                    result ? id + "-" + result.channel : undefined
                  }
                  onChange={() =>
                    choose(
                      checked
                        ? selected.filter((value) => value !== id)
                        : [...selected, id],
                    )
                  }
                />
              )}
              <Prompt row={row} base={base} />
            </li>
          );
        })}
      </ul>
    </>
  );
}
