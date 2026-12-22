"use client";

import type {
  Metric,
  Question,
  QuestionStatus,
  ReportRecord,
} from "@repo/contracts";
import { ChevronRight, Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { channels, percent } from "../links";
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

type Row = PromptRow & {
  buyer: string | undefined;
  topic: string | undefined;
};

const actions = {
  approved: "Approve",
  paused: "Pause",
  draft: "Restore draft",
  archived: "Archive",
} as const;

function Mentions({ rows }: { rows: Row[] }) {
  const totals = { "Never named": 0, "Sometimes named": 0, "Always named": 0 };
  for (const { result } of rows) {
    if (!result || result.rate.value === null) continue;
    const { numerator, denominator } = result.rate;
    if (numerator === 0) totals["Never named"]++;
    else if (numerator === denominator) totals["Always named"]++;
    else totals["Sometimes named"]++;
  }
  return (
    <div
      className={css.counts}
      aria-label="Brand mentions by prompt and channel"
      role="group"
    >
      {Object.entries(totals).map(([name, count]) => (
        <Card key={name} className={css.count}>
          <span>{name}</span>
          <strong>{count}</strong>
        </Card>
      ))}
    </div>
  );
}

function Prompt({ row, base }: { row: Row; base: string }) {
  const { id, question, label, result, topic, buyer } = row;
  return (
    <>
      <div className={css.info}>
        {result ? (
          <Link
            prefetch={false}
            className={css.title}
            title={label}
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
          <div className={css.hint}>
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
      <div className={css.segment}>
        <span>{topic ?? "—"}</span>
        <span className={css.hint}>{buyer ?? "—"}</span>
      </div>
      {result && (
        <div id={id + "-" + result.channel} className={css.score}>
          <span className={css.channel}>{channels[result.channel]}</span>
          <div className={css.rate}>
            <strong>{percent(result.rate.value)}</strong>
            <p className={css.hint}>
              {result.rate.numerator} of {result.rate.denominator} eligible ·{" "}
              {result.scheduled} {result.scheduled === 1 ? "check" : "checks"}
            </p>
          </div>
          <ChevronRight size={15} aria-hidden />
        </div>
      )}
    </>
  );
}

export function Questions({
  rows,
  paged,
  path,
  base,
  canManage,
}: {
  rows: Row[];
  paged: boolean;
  path: string;
  base: string;
  canManage: boolean;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>([]);
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [search, setSearch] = useState("");
  const needle = search.trim().toLowerCase();
  const visible = rows.filter(({ label, question, topic, buyer }) =>
    [label, question?.text, topic, buyer].some((part) =>
      part?.toLowerCase().includes(needle),
    ),
  );
  const measured = Boolean(rows[0]?.result);
  const revisions = new Map<string, number>();
  for (const { question } of visible)
    if (question) revisions.set(question.id, question.revision);
  const full = revisions.size > 0 && selected.length === revisions.size;
  const selectable = canManage && revisions.size > 0;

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
      {measured && <Mentions rows={visible} />}
      <div className={css.searchBar}>
        <div className={css.search}>
          <Search size={15} aria-hidden />
          <Input
            type="search"
            aria-label="Search prompts"
            placeholder="Search questions, topics and buyers"
            className="pl-8 text-[13px] md:text-[13px]"
            value={search}
            disabled={pending}
            onChange={(event) => {
              setSearch(event.target.value);
              choose([]);
            }}
          />
        </div>
        <span className={css.hint} role="status">
          {paged &&
            (measured
              ? "Counts and search cover this page. "
              : "Search covers this page. ")}
          {visible.length} {visible.length === 1 ? "result" : "results"}
        </span>
      </div>
      {selected.length > 0 && (
        <div className={css.bulk}>
          <span>{selected.length} selected · Applies across all channels</span>
          {(Object.keys(actions) as QuestionStatus[]).map((status) => (
            <Button
              size="sm"
              variant="outline"
              disabled={pending}
              key={status}
              onClick={() => update(status)}
            >
              {actions[status]}
            </Button>
          ))}
        </div>
      )}
      {error && (
        <span role="alert" className="text-destructive">
          {error}
        </span>
      )}
      {(pending || notice) && (
        <span role="status">{pending ? "Updating…" : notice}</span>
      )}
      {visible.length === 0 ? (
        <div className={css.empty}>
          <strong>No matching prompts</strong>
          <Button variant="outline" onClick={() => setSearch("")}>
            Clear search
          </Button>
        </div>
      ) : (
        <div
          className={css.table}
          data-selectable={selectable}
          data-measured={measured}
        >
          <div className={css.heading}>
            {selectable && (
              <Checkbox
                aria-label={
                  needle ? "Select matching questions" : "Select this page"
                }
                title={
                  needle ? "Select matching questions" : "Select this page"
                }
                disabled={pending}
                checked={full}
                indeterminate={selected.length > 0 && !full}
                onCheckedChange={() =>
                  choose(full ? [] : [...revisions.keys()])
                }
              />
            )}
            <span>Prompt</span>
            <span>Topic / Buyer</span>
            {measured && (
              <>
                <span>Channel</span>
                <span className={css.rate}>Mention rate</span>
              </>
            )}
          </div>
          <ul className={css.list} aria-label="Prompts">
            {visible.map((row) => {
              const { id, label, question, result } = row;
              const checked = selected.includes(id);
              return (
                <li
                  key={id + "-" + result?.channel}
                  className={css.item}
                  data-selected={checked}
                >
                  {selectable && (
                    <Checkbox
                      checked={checked}
                      disabled={pending || !question}
                      aria-label={"Select " + label}
                      aria-describedby={
                        result ? id + "-" + result.channel : undefined
                      }
                      onCheckedChange={() =>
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
        </div>
      )}
    </>
  );
}
