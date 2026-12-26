import type {
  ArticleDetail,
  EditorialCommand,
  EditorialReport,
  EditorialRevision,
  EvidenceSheet,
} from "@repo/contracts";
import { CheckCircle2, CircleAlert, History, RotateCcw } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { time } from "../providers/format";
import { Choice } from "../search/keywords/market";
import { Support } from "./article-reader";

export type Decision = Exclude<EditorialCommand, { action: "edit" }>;
const verdicts = {
  supported: "Supported",
  contradicted: "Contradicted",
  unjudged: "Unchecked",
  weak: "Weak support",
  reasoning: "Reasoning",
};
const origins = {
  writer: "Original draft",
  edit: "Edited",
  repair: "Automatic repair",
  restore: "Restored",
  verify: "Verified again",
};
const decisions = {
  approve: "Approved",
  discard: "Discarded",
  automatic: "Automatically approved",
};

function Report({
  report,
  sheet,
}: {
  report: EditorialReport;
  sheet: EvidenceSheet | null;
}) {
  const [filter, select] = useState("all");
  const [query, search] = useState("");
  const { issues, claims, fixes, scores } = report;
  const blockers = issues.filter((i) => i.severity === "block");
  const warnings = issues.filter((i) => i.severity === "warning");
  const matches = claims.filter(
    (c) =>
      (filter === "all" || c.verdict === filter) &&
      [c.text, c.reason, ...c.factIds]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const options = [
    { value: "all", label: "All verdicts" },
    ...Object.entries(verdicts).flatMap(([value, label]) => {
      const n = claims.filter((c) => c.verdict === value).length;
      return n ? [{ value, label: label + " · " + n }] : [];
    }),
  ];
  return (
    <div className="grid min-w-0 gap-6">
      <div className="flex flex-wrap items-center gap-4 rounded-xl border bg-muted/20 p-4">
        <div className="flex items-baseline text-muted-foreground tabular-nums">
          <span className="text-3xl font-semibold tracking-tight text-foreground">
            {report.score}
          </span>
          /100
        </div>
        <div className="min-w-0 flex-1 basis-48">
          <h2 className="font-medium">Editorial score</h2>
          <p className="mt-1 text-[13px] text-muted-foreground">
            {blockers.length ? blockers.length + " blocking" : "No blockers"} ·{" "}
            {warnings.length} {warnings.length === 1 ? "warning" : "warnings"} ·{" "}
            {time(report.at)}
          </p>
        </div>
      </div>
      {issues.length > 0 && (
        <section>
          <h3 className="pb-1 font-medium">Findings</h3>
          <ol aria-label="Editorial findings" className="divide-y">
            {[...blockers, ...warnings].map((issue, i) => (
              <li key={i} className="grid min-w-0 gap-2 py-4">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge
                    variant="secondary"
                    className={
                      issue.severity === "block"
                        ? "bg-destructive/10 text-destructive"
                        : "bg-chart-4/10 text-chart-4"
                    }
                  >
                    <CircleAlert />{" "}
                    {issue.severity === "block" ? "Blocking" : "Warning"}
                  </Badge>
                  <span className="first-letter:uppercase">
                    {issue.code.replace(/[_-]/g, " ").toLowerCase()}
                  </span>
                  {issue.confidence != null && issue.confidence > 0 && (
                    <span>
                      · {Math.round(issue.confidence * 100)}% confidence
                    </span>
                  )}
                </div>
                {issue.passage && (
                  <blockquote className="border-l-2 pl-3 leading-relaxed text-muted-foreground">
                    {issue.passage.replace(
                      /\[([^\]\n]+)\]\(https?:\/\/[^)\n]+\)/gu,
                      "$1",
                    )}
                  </blockquote>
                )}
                <p className="leading-relaxed">{issue.message}</p>
                <Support ids={issue.factIds ?? []} sheet={sheet} />
              </li>
            ))}
          </ol>
        </section>
      )}
      {!!fixes.length && (
        <section className="grid gap-2">
          <h3 className="font-medium">Changes made</h3>
          {fixes.map((text, i) => (
            <p key={i} className="flex gap-2 leading-relaxed">
              <CheckCircle2 className="mt-1 size-4 shrink-0 text-chart-3" />
              {text}
            </p>
          ))}
        </section>
      )}
      {!!Object.keys(scores).length && (
        <details>
          <summary className="cursor-pointer font-medium">
            Quality scores
          </summary>
          <dl className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {Object.entries(scores).map(([key, value]) => (
              <div
                className="flex justify-between gap-2 border-t py-2"
                key={key}
              >
                <dt className="text-muted-foreground first-letter:uppercase">
                  {key
                    .replace(/([a-z])([A-Z])/g, "$1 $2")
                    .replace(/[_-]/g, " ")
                    .toLowerCase()}
                </dt>
                <dd className="tabular-nums">{Number(value.toFixed(2))}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      {!!claims.length && (
        <section className="grid min-w-0 gap-3 border-t pt-5">
          <div className="flex justify-between gap-2">
            <h3 className="font-medium">Claim review</h3>
            <span aria-live="polite" className="text-muted-foreground">
              {matches.length} of {claims.length}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Input
              aria-label="Search claims"
              className="min-w-0 flex-1 basis-44"
              type="search"
              placeholder="Search claims, reasons or fact IDs"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <Choice
              title="Filter verdicts"
              options={options}
              value={filter}
              choose={select}
            />
          </div>
          {!matches.length && (
            <p className="text-muted-foreground">No matching claims.</p>
          )}
          <ol aria-label="Claims" className="divide-y">
            {matches.map((claim, i) => (
              <li
                key={filter + query + i}
                className="grid min-w-0 gap-2 py-4 leading-relaxed"
              >
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge
                    variant="secondary"
                    className={
                      claim.verdict === "supported"
                        ? "text-chart-3"
                        : claim.verdict === "contradicted"
                          ? "text-destructive"
                          : ""
                    }
                  >
                    {verdicts[claim.verdict]}
                  </Badge>
                  {claim.verdict !== "unjudged" && claim.confidence > 0 && (
                    <span>
                      {Math.round(claim.confidence * 100)}% confidence
                    </span>
                  )}
                </div>
                <p>{claim.text}</p>
                <p className="text-muted-foreground">{claim.reason}</p>
                {claim.quote && !claim.factIds.length && (
                  <blockquote className="border-l-2 pl-3 text-muted-foreground">
                    {claim.quote}
                  </blockquote>
                )}
                <Support ids={claim.factIds} sheet={sheet} />
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}

function differences(before: EditorialRevision, after: EditorialRevision) {
  const lines = (revision: EditorialRevision) =>
    [revision.description, ...revision.markdown.split("\n")].filter((s) =>
      s.trim(),
    );
  const delta = (first: string[], second: string[]) => {
    const counts = new Map<string, number>();
    for (const line of second) counts.set(line, (counts.get(line) ?? 0) + 1);
    return first.filter((line) => {
      const count = counts.get(line) ?? 0;
      counts.set(line, count - 1);
      return count <= 0;
    });
  };
  return {
    removed: delta(lines(before), lines(after)),
    added: delta(lines(after), lines(before)),
  };
}

function Comparison({
  before,
  after,
}: {
  before: EditorialRevision;
  after: EditorialRevision;
}) {
  const { added, removed } = differences(before, after);
  return (
    <section className="grid gap-2">
      <h4 className="font-medium">
        Changes from revision {before.revision} to {after.revision}
      </h4>
      {!removed.length && !added.length && (
        <p className="text-muted-foreground">No added or removed lines.</p>
      )}
      {removed.map((s, i) => (
        <del key={i} className="rounded-md bg-destructive/10 p-2 no-underline">
          − {s}
        </del>
      ))}
      {added.map((s, i) => (
        <ins key={i} className="rounded-md bg-chart-3/10 p-2 no-underline">
          + {s}
        </ins>
      ))}
    </section>
  );
}

export function Revisions({
  data,
  restore,
}: {
  data: ArticleDetail;
  restore: ((action: Decision) => void) | null;
}) {
  const history = data.editorial;
  if (!history?.revisions.length) return null;
  const current = history.revisions.at(-1)!;
  return (
    <section className="mb-6 grid min-w-0 gap-2 border-b pb-6">
      <h2 className="flex items-center gap-2 font-medium">
        <History size={16} /> Revision history
      </h2>
      {[...history.revisions].reverse().map((r) => (
        <details key={r.revision} className="min-w-0 border-t py-2">
          <summary className="cursor-pointer text-sm">
            <span className="font-medium">
              Revision {r.revision} · {origins[r.origin]}
            </span>
            {r === current && (
              <Badge className="ml-2" variant="secondary">
                Current
              </Badge>
            )}
            <span className="ml-4 mt-1 block text-xs text-muted-foreground">
              {time(r.at)} {r.report && " · Score " + r.report.score + "/100"}
            </span>
          </summary>
          <div className="mt-4 grid min-w-0 gap-4 text-sm">
            {history.decisions
              .filter((d) => d.revision === r.revision)
              .map((d, i) => (
                <p key={i}>
                  {decisions[d.action]} · {time(d.at)}
                </p>
              ))}
            {r !== current && <Comparison before={r} after={current} />}
            <details>
              <summary className="cursor-pointer">Saved text</summary>
              <p className="my-3 text-muted-foreground">{r.description}</p>
              <pre className="whitespace-pre-wrap">{r.markdown}</pre>
            </details>
            {r.report && (
              <details>
                <summary className="mb-3 cursor-pointer">Saved review</summary>
                <Report report={r.report} sheet={data.evidence} />
              </details>
            )}
            {r !== current && restore && (
              <Button
                variant="outline"
                className="justify-self-start"
                onClick={() =>
                  restore({
                    action: "restore",
                    id: data.id,
                    updatedAt: data.updatedAt,
                    revision: r.revision,
                  })
                }
              >
                <RotateCcw /> Restore revision {r.revision}
              </Button>
            )}
          </div>
        </details>
      ))}
    </section>
  );
}

export function Checks({
  data,
  confirm,
}: {
  data: ArticleDetail;
  confirm: ((action: Decision) => void) | null;
}) {
  const current = data.editorial?.revisions.at(-1);
  const decide = (action: "verify" | "discard") =>
    confirm?.({ action, id: data.id, updatedAt: data.updatedAt });
  return (
    <div className="grid min-w-0 gap-6">
      {current?.report ? (
        <Report report={current.report} sheet={data.evidence} />
      ) : (
        <div className="grid gap-2">
          <h2 className="text-lg font-medium">
            {data.review === "checking"
              ? "Verification in progress"
              : "No review for this revision"}
          </h2>
          <p className="text-muted-foreground">
            Verification checks the article’s links, structure and claims
            against the collected evidence. Repairs are saved as separate
            revisions.
          </p>
        </div>
      )}
      {confirm && data.review !== "approved" && (
        <div className="flex flex-wrap justify-between gap-2 border-t pt-4">
          {data.review === "ready" && (
            <Button variant="outline" onClick={() => decide("verify")}>
              Verify again
            </Button>
          )}
          <Button
            className="ml-auto"
            variant="destructive"
            onClick={() => decide("discard")}
          >
            Discard draft
          </Button>
        </div>
      )}
    </div>
  );
}
