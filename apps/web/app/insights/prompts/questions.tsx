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
import { type ReactNode, useState, useTransition } from "react";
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
    citations: Metric;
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
  const totals = {
    "Never mentioned": 0,
    "Sometimes mentioned": 0,
    "Always mentioned": 0,
  };
  let eligible = 0;
  for (const { result } of rows) {
    if (!result || result.rate.value === null) continue;
    eligible++;
    const { numerator, denominator } = result.rate;
    if (numerator === 0) totals["Never mentioned"]++;
    else if (numerator === denominator) totals["Always mentioned"]++;
    else totals["Sometimes mentioned"]++;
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
          <div>
            <strong>{eligible ? count : "—"}</strong>{" "}
            {eligible ? "of " + eligible : ""}
          </div>
          <div aria-hidden className={css.track}>
            <div
              style={{ width: eligible ? (100 * count) / eligible + "%" : 0 }}
            />
          </div>
        </Card>
      ))}
    </div>
  );
}

function Score({ label, metric }: { label: string; metric: Metric }) {
  return (
    <div className={css.rate}>
      <span className={css.metricLabel}>{label}</span>
      <strong>{percent(metric.value)}</strong>
      <span className={css.hint}>
        {metric.denominator ? (
          <>
            {metric.numerator} / {metric.denominator}
            <span className="sr-only"> eligible answers</span>
          </>
        ) : (
          "No data"
        )}
      </span>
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
            scroll={false}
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
            {result && (topic || buyer) && (
              <span className={css.attributes}>
                {[topic, buyer].filter(Boolean).join(" · ")}
              </span>
            )}
            <span>
              <span className="sr-only">Current </span>v{question.revision} ·{" "}
              {question.status} · {question.kind} · {question.track}
            </span>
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
      {result ? (
        <div id={id + "-" + result.channel} className={css.score}>
          <span className={css.channel}>
            {channels[result.channel]}
            <span className="sr-only">
              {" "}
              · {result.scheduled} {result.scheduled === 1 ? "check" : "checks"}
            </span>
          </span>
          <Score label="Mention rate" metric={result.rate} />
          <Score label="Owned citations" metric={result.citations} />
          <ChevronRight size={15} aria-hidden />
        </div>
      ) : (
        <div className={css.segment}>
          <span>{topic ?? "—"}</span>
          <span className={css.hint}>{buyer ?? "—"}</span>
        </div>
      )}
    </>
  );
}

export function Questions({
  controls,
  hint,
  rows,
  paged,
  path,
  base,
  canManage,
}: {
  controls: ReactNode;
  hint: string | null;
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
        {controls}
        <div className={css.search}>
          <Search size={15} aria-hidden />
          <Input
            type="search"
            aria-label="Search prompts"
            placeholder="Search prompts, topics or buyers"
            className="pl-8 text-[13px] md:text-[13px]"
            value={search}
            disabled={pending}
            onChange={(event) => {
              setSearch(event.target.value);
              choose([]);
            }}
          />
        </div>
      </div>
      <div className={css.caption}>
        {hint && <span>{hint}</span>}
        <span role="status">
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
            {measured ? (
              <>
                <span>Channel</span>
                <span className="text-right">Mention rate</span>
                <span
                  className="text-right"
                  title="Share of answers with complete citation data that cite your website"
                >
                  Owned citations
                </span>
              </>
            ) : (
              <span>Topic / Buyer</span>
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
