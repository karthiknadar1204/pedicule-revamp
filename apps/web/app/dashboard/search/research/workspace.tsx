import {
  keywordCountry,
  type ResearchDashboard,
  type ResearchCandidate,
  type ResearchReport,
} from "@repo/contracts";
import {
  CalendarDays,
  ChevronRight,
  History,
  RefreshCw,
  Search,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import { Choice, marketName } from "../keywords/market";
import { amount } from "../performance";
import css from "../readings.module.css";
import { Controls } from "./controls";
import { Evidence, statuses } from "./evidence";
import {
  active,
  Charge,
  description,
  Readiness,
  RunDetails,
  RunStatus,
} from "./history";

type Props = {
  path: string;
  base: string;
  data: ResearchDashboard;
  refresh: () => void;
};

const rankings = {
  priority: "Pedicule priority",
  rank: "After competition",
  shortlist: "Before competition",
};
type Ranking = keyof typeof rankings;

function Candidates({
  run,
  base,
  path,
}: Pick<Props, "base" | "path"> & { run: ResearchReport }) {
  const [filter, find] = useState("");
  const [ranking, order] = useState<Ranking>("priority");
  const [decision, choose] = useState("all");
  const [limit, show] = useState(50);
  const [selected, inspect] = useState<ResearchCandidate | null>(null);
  const candidates = run.candidates;
  const counts = new Map<string, number>();
  for (const row of candidates)
    counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
  const options = [
    { value: "all", label: "All decisions · " + amount(candidates.length) },
    ...Object.entries(statuses)
      .filter(([status]) => counts.has(status))
      .map(([status, label]) => ({
        value: status,
        label: label + " · " + counts.get(status),
      })),
  ];
  const needle = filter.trim().toLowerCase();
  const rows = candidates.filter(
    (c) =>
      (decision === "all" || c.status === decision) &&
      [c.keyword, c.cluster, c.reason].some((text) =>
        text?.toLowerCase().includes(needle),
      ),
  );
  rows.sort(
    (a, b) =>
      (a[ranking] ?? Number.MAX_SAFE_INTEGER) -
      (b[ranking] ?? Number.MAX_SAFE_INTEGER),
  );
  const column = ranking === "priority" ? "Priority" : "Order";
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative mr-auto min-w-0 max-w-sm flex-1 max-sm:min-w-full">
          <Search className="absolute top-2 left-3 size-4 text-muted-foreground" />
          <Input
            aria-label="Filter research"
            placeholder="Search keywords, topics or reasons"
            value={filter}
            className="pl-9"
            onChange={(e) => {
              find(e.target.value);
              show(50);
            }}
          />
        </div>
        <Choice
          title="Research order"
          value={ranking}
          options={(Object.keys(rankings) as Ranking[]).map((value) => ({
            value,
            label: rankings[value],
          }))}
          choose={(value) => {
            order(value);
            show(50);
          }}
        />
        <Choice
          value={decision}
          title="Decision"
          options={options}
          choose={(v) => {
            choose(v);
            show(50);
          }}
        />
      </div>
      {rows.length === 0 ? (
        <p className="py-4 text-sm text-muted-foreground">
          No matching keywords.
        </p>
      ) : (
        <Table
          aria-label="Research decisions"
          className={css.readings + " text-right tabular-nums"}
        >
          <TableHeader>
            <TableRow>
              <TableHead>Keyword</TableHead>
              {["Volume", "Difficulty", column].map((label) => (
                <TableHead key={label} className="text-right">
                  {label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.slice(0, limit).map((c, i) => (
              <TableRow key={i}>
                <TableCell className="w-full text-left">
                  <Button
                    variant="ghost"
                    aria-label={c.keyword}
                    onClick={() => inspect(c)}
                    className="h-auto w-full justify-between px-0 text-left whitespace-normal hover:bg-transparent"
                  >
                    <span className="grid gap-1.5 wrap-anywhere">
                      <span className="hover:underline">{c.keyword}</span>
                      <span className="flex flex-wrap items-center gap-2 text-xs font-normal text-muted-foreground">
                        <Badge
                          variant={
                            c.status === "approved" ? "secondary" : "outline"
                          }
                        >
                          {statuses[c.status]}
                        </Badge>
                        {c.source === "search" ? "Search Console" : c.cluster}
                        {c.signals.length > 0 && (
                          <span>
                            {c.signals.length} buyer{" "}
                            {c.signals.length === 1 ? "signal" : "signals"}
                          </span>
                        )}
                      </span>
                    </span>
                    <ChevronRight className="text-muted-foreground" />
                  </Button>
                </TableCell>
                <TableCell data-label="Volume">{amount(c.volume)}</TableCell>
                <TableCell data-label="Difficulty">
                  {amount(c.difficulty)}
                </TableCell>
                <TableCell data-label={column}>{amount(c[ranking])}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {rows.length > limit && (
        <Button
          variant="outline"
          className="w-fit"
          onClick={() => show(limit + 50)}
        >
          Show more
        </Button>
      )}
      {selected && (
        <Evidence
          candidate={selected}
          base={base}
          path={path}
          shadow={run.shadow}
          close={() => inspect(null)}
        />
      )}
    </div>
  );
}

function Totals({ run }: { run: ResearchReport }) {
  const added = run.candidates.filter((c) => c.status === "approved").length;
  const pending = run.candidates.filter((c) => c.status === "pending").length;
  return (
    <Card className="grid grid-cols-2 px-5 tabular-nums sm:grid-cols-4">
      {(
        [
          ["Keyword measurements", run.measured],
          ["Passed scoring", run.passed],
          [run.shadow ? "Would approve" : "Approved ideas", added],
          [run.shadow ? "Would reserve" : "In reserve", pending],
        ] as const
      ).map(([label, value]) => (
        <div key={label} className="grid gap-1">
          <span className="text-xs text-muted-foreground">{label}</span>
          <strong className="text-2xl font-medium tracking-tight">
            {amount(value)}
          </strong>
        </div>
      ))}
    </Card>
  );
}

export function Workspace({ path, base, data, refresh }: Props) {
  const [selected, select] = useState<string>();
  const [drawer, open] = useState<"readiness" | "run" | null>(null);
  const [notice, notify] = useState("");
  const { readiness, schedule, runs } = data;
  const run = runs.find((row) => row.id === selected) ?? runs[0];
  const busy = runs.find(active);
  const ready = !readiness.blockers.length;
  const country = keywordCountry.safeParse(readiness.country);
  const market = country.success
    ? marketName({ country: country.data, language: readiness.language })
    : readiness.country + " · " + readiness.language;
  const close = () => open(null);
  return (
    <>
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="grid gap-1">
            <h2>Topic research</h2>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
              <span>{market}</span>
              <span>
                {readiness.inventory} of {readiness.backlog} ideas
              </span>
              {data.canManage && (
                <Button
                  variant="link"
                  className="h-auto px-0 text-[13px]"
                  onClick={() => open("readiness")}
                >
                  {ready ? "Ready for research" : "Check setup"}{" "}
                  <ChevronRight />
                </Button>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <Link
              prefetch={false}
              href={base + "&view=content"}
              className={buttonVariants({ variant: "ghost" })}
            >
              <CalendarDays /> Content queue
            </Link>
            {data.canManage && (
              <Controls
                path={path}
                schedule={schedule}
                canRun={ready && !busy}
                canCompare={!readiness.comparisonBlockers.length && !busy}
                saved={(message) => {
                  notify(message);
                  select(undefined);
                  refresh();
                }}
              />
            )}
            <Button
              size="icon"
              variant="ghost"
              aria-label="Refresh research"
              onClick={refresh}
            >
              <RefreshCw />
            </Button>
          </div>
        </div>
        {!ready && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            {readiness.blockers[0]}
            {data.canManage && (
              <Link className="text-primary hover:underline" href={base}>
                Project settings
              </Link>
            )}
          </div>
        )}
        {notice && (
          <p role="status" className="text-sm">
            {notice}
          </p>
        )}
        {busy && (
          <div
            role="status"
            className="flex flex-wrap items-center gap-2 text-sm"
          >
            <RunStatus run={busy} />
            {busy.step ?? "Preparing research"}
            {busy.id !== run?.id && (
              <Button variant="link" onClick={() => select(busy.id)}>
                View progress
              </Button>
            )}
          </div>
        )}
      </div>
      {run ? (
        <>
          <section className="grid min-w-0 gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Choice
                  title="Research run"
                  value={run.id}
                  options={runs.map((row) => ({
                    value: row.id,
                    label: description(row),
                  }))}
                  choose={select}
                />
                {!active(run) && <RunStatus run={run} />}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Charge run={run} />
                <Button size="sm" variant="outline" onClick={() => open("run")}>
                  <History /> Run details
                </Button>
              </div>
            </div>
            {run.shadow && (
              <p className="text-sm">
                Comparison only. The results below did not change your ideas.
              </p>
            )}
            {run.reason && (
              <p role="status" className="text-sm">
                {run.reason}
              </p>
            )}
            {run.status === "completed" && <Totals run={run} />}
          </section>
          {run.candidates.length > 0 && (
            <Candidates key={run.id} base={base} path={path} run={run} />
          )}
        </>
      ) : (
        <Card className="gap-2 p-5">
          <h3>Find topics your buyers search for</h3>
          <p className="max-w-xl text-muted-foreground">
            Research checks your pages and Search Console queries, measures
            demand and compares competing results. You can inspect every
            decision here.
          </p>
        </Card>
      )}
      {drawer === "readiness" && <Readiness data={data} close={close} />}
      {drawer === "run" && run && <RunDetails run={run} close={close} />}
    </>
  );
}
