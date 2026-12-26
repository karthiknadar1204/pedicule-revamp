import type { ResearchDashboard, ResearchReport } from "@repo/contracts";
import {
  ArrowLeft,
  CheckCircle2,
  CircleAlert,
  LoaderCircle,
  Search,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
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
import { Modal } from "../../modal";
import { time, usd } from "../../providers/format";
import { amount } from "../performance";

export const active = (run: ResearchReport) =>
  run.status === "queued" || run.status === "running";

export function description(run: ResearchReport) {
  const mode = run.shadow
    ? "Comparison"
    : run.scheduled
      ? "Scheduled"
      : "One-time";
  return [
    time(run.createdAt),
    mode,
    run.policy === "v2" ? "V2" : "Default",
  ].join(" · ");
}

export function Charge({ run }: { run: ResearchReport }) {
  return <ReceiptTotal receipts={run.receipts} />;
}

function ReceiptTotal({ receipts }: { receipts: ResearchReport["receipts"] }) {
  const fresh = receipts.filter((r) => !r.cached);
  const cached = receipts.length - fresh.length;
  const total = fresh.reduce((n, row) => n + (row.costMicros ?? 0), 0);
  const unknown = fresh.filter((row) => row.costMicros === null).length;
  return (
    <span className="text-xs text-muted-foreground">
      {usd(total)} recorded · {cached} cached
      {unknown > 0 &&
        " · " + unknown + (unknown === 1 ? " unknown cost" : " unknown costs")}
    </span>
  );
}

export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-2 gap-4 text-sm tabular-nums sm:grid-cols-3">
      {rows.map(([name, value]) => (
        <div key={name}>
          <dt className="text-xs text-muted-foreground">{name}</dt>
          <dd className="mt-1 font-medium">{value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

export function RunStatus({ run }: { run: ResearchReport }) {
  return (
    <Badge
      role="status"
      className="capitalize"
      variant={run.status === "failed" ? "destructive" : "secondary"}
    >
      {active(run) ? (
        <LoaderCircle className="animate-spin" />
      ) : run.status === "completed" ? (
        <CheckCircle2 />
      ) : (
        <CircleAlert />
      )}
      {run.status}
    </Badge>
  );
}

function ProviderActivity({ run }: { run: ResearchReport }) {
  const [filter, find] = useState("");
  const providers = [...new Set(run.receipts.map((row) => row.provider))];
  const needle = filter.trim().toLowerCase();
  const receipts = run.receipts.filter((row) =>
    [
      row.provider,
      row.key,
      row.status,
      row.id,
      row.cached ? "cached" : "",
    ].some((value) => value.toLowerCase().includes(needle)),
  );
  return (
    <section className="grid min-w-0 gap-5 border-t pt-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2>Provider activity</h2>
        <Charge run={run} />
      </div>
      {providers.length > 1 && (
        <Facts
          rows={providers.map((provider) => [
            provider,
            <ReceiptTotal
              key={provider}
              receipts={run.receipts.filter((row) => row.provider === provider)}
            />,
          ])}
        />
      )}
      {!run.receipts.length ? (
        <p className="text-sm text-muted-foreground">No requests recorded.</p>
      ) : (
        <div className="grid min-w-0 gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-0 max-w-sm flex-1 max-sm:min-w-full">
              <Search className="absolute top-2 left-3 size-4 text-muted-foreground" />
              <Input
                type="search"
                aria-label="Filter provider activity"
                className="pl-9"
                value={filter}
                placeholder="Search providers, requests or IDs"
                onChange={(event) => find(event.target.value)}
              />
            </div>
            <span
              className="ml-auto text-xs text-muted-foreground"
              role="status"
            >
              {amount(receipts.length)} of {amount(run.receipts.length)}{" "}
              requests
            </span>
          </div>
          {receipts.length ? (
            <Table aria-label="Provider requests" className="table-fixed">
              <TableHeader>
                <TableRow>
                  <TableHead className="hidden w-1/4 sm:table-cell">
                    Provider
                  </TableHead>
                  <TableHead>Request</TableHead>
                  <TableHead className="w-28 text-right">Cost</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {receipts.map((r, i) => (
                  <TableRow key={i}>
                    <TableCell className="hidden whitespace-normal sm:table-cell">
                      {r.provider}
                    </TableCell>
                    <TableCell className="py-3 whitespace-normal">
                      <span className="block text-xs text-muted-foreground sm:hidden">
                        {r.provider}
                      </span>
                      <span className="font-medium">{r.key}</span>
                      <span className="mt-1 block text-xs text-muted-foreground">
                        {r.status}
                        {r.id && " · " + r.id}
                      </span>
                    </TableCell>
                    <TableCell className="text-right whitespace-normal tabular-nums">
                      {r.cached ? (
                        <Badge variant="outline">Cached</Badge>
                      ) : r.costMicros === null ? (
                        <span className="text-muted-foreground">
                          Unknown cost
                        </span>
                      ) : (
                        usd(r.costMicros)
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <p className="py-3 text-sm text-muted-foreground">
              No matching requests.
            </p>
          )}
        </div>
      )}
    </section>
  );
}

export function RunDetails({
  run,
  back,
}: {
  run: ResearchReport;
  back: string;
}) {
  return (
    <article className="mx-auto grid w-full max-w-5xl min-w-0 grid-cols-1 gap-7 wrap-anywhere">
      <header className="grid justify-items-start gap-3">
        <Link
          prefetch={false}
          href={back}
          className={buttonVariants({
            variant: "ghost",
            size: "sm",
            className: "-ml-2 text-muted-foreground",
          })}
        >
          <ArrowLeft /> Back to research
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1>
            {run.shadow
              ? "Research comparison"
              : run.scheduled
                ? "Scheduled research"
                : "One-time research"}
          </h1>
          <RunStatus run={run} />
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <span>
            {run.country} · {run.language} ·{" "}
            {run.policy === "v2" ? "V2" : "Default"}
          </span>
          <span>Started {time(run.createdAt)}</span>
          {run.finishedAt && <span>Finished {time(run.finishedAt)}</span>}
        </div>
        {active(run) && run.step && (
          <p role="status" className="text-sm">
            {run.step}
          </p>
        )}
        {run.reason && <p className="text-sm">{run.reason}</p>}
        {run.shadow && (
          <p className="text-sm text-muted-foreground">
            This comparison left the project’s ideas unchanged.
            {run.ignoreDead && " It retried previously unproductive searches."}
          </p>
        )}
      </header>
      <Card className="grid grid-cols-3 gap-3 px-4 tabular-nums sm:px-6">
        {(
          [
            ["Keyword measurements", run.measured],
            ["Passed scoring", run.passed],
            ["Ranking shortlist", run.shortlist.length],
          ] as const
        ).map(([label, value]) => (
          <div className="flex flex-col justify-between gap-1" key={label}>
            <span className="text-xs text-muted-foreground">{label}</span>
            <strong className="text-2xl font-medium tracking-tight">
              {amount(value)}
            </strong>
          </div>
        ))}
      </Card>
      <section className="grid gap-4">
        <h2>How the search narrowed</h2>
        <Facts
          rows={[
            ["Market", run.country + " · " + run.language],
            [
              "Search Console days",
              run.shadow ? "Skipped" : amount(run.searchDays),
            ],
            [
              "Search Console slots",
              run.shadow ? "Skipped" : amount(run.searchRoom),
            ],
          ]}
        />
        {run.discovery && (
          <>
            <Facts
              rows={[
                ["AI suggestions", amount(run.discovery.proposed)],
                ["Suggestions with data", amount(run.discovery.measured)],
                ["Initial searches", amount(run.discovery.seeds)],
                ["Wider searches", amount(run.discovery.wider)],
                [
                  "Difficulty recovered",
                  amount(run.discovery.difficultyRecovered) +
                    " / " +
                    amount(run.discovery.difficultyAsked),
                ],
                ["AI reviews", amount(run.discovery.judged)],
              ]}
            />
            {run.discovery.thin && (
              <p className="text-sm text-muted-foreground">
                Few terms met the initial demand and difficulty criteria.
              </p>
            )}
            {run.discovery.stopped && run.discovery.stopped !== run.reason && (
              <p className="text-sm text-muted-foreground">
                {run.discovery.stopped}
              </p>
            )}
          </>
        )}
      </section>
      {run.shortlist.length > 0 && (
        <section className="grid gap-3 border-t pt-6">
          <h2>Before competition analysis</h2>
          <ol className="list-decimal gap-8 space-y-2 pl-5 text-sm marker:text-muted-foreground sm:columns-2">
            {run.shortlist.map((keyword, i) => (
              <li key={i} className="break-inside-avoid pl-1">
                {keyword}
              </li>
            ))}
          </ol>
        </section>
      )}
      {run.deadSeeds.length > 0 && (
        <section className="grid gap-3 border-t pt-6">
          <h2>Unproductive searches</h2>
          <ul className="flex flex-wrap gap-2">
            {run.deadSeeds.map((seed, i) => (
              <li key={i}>
                <Badge variant="secondary" className="h-auto whitespace-normal">
                  {seed}
                </Badge>
              </li>
            ))}
          </ul>
        </section>
      )}
      <ProviderActivity run={run} />
    </article>
  );
}

export function Readiness({
  data,
  close,
}: {
  data: ResearchDashboard;
  close: () => void;
}) {
  const { readiness: r, schedule } = data;
  return (
    <Modal title="Research readiness" close={close} pending={false}>
      <div className="grid gap-2">
        <h3>{r.blockers.length ? "Setup required" : "Ready for research"}</h3>
        {r.blockers.map((reason, i) => (
          <p key={i}>{reason}</p>
        ))}
        {r.blockers.length > 0 && !r.comparisonBlockers.length && (
          <p>One-time comparisons are available.</p>
        )}
      </div>
      <Facts
        rows={[
          ["Scanned pages", amount(r.pages)],
          ["Search Console days", amount(r.searchDays)],
          ["Tracked keywords", amount(r.tracked)],
          ["Measured", amount(r.measured)],
          ["Previous refusals", amount(r.rejected)],
          ["Articles per week", amount(schedule.articlesPerWeek)],
          ["Approved ideas", amount(r.approved) + " / " + amount(r.target)],
          ["Total ideas", amount(r.inventory) + " / " + amount(r.backlog)],
          ["Ideas needed", amount(Math.max(0, r.backlog - r.inventory))],
        ]}
      />
      <div className="grid gap-1 border-t pt-4">
        <h3>Schedule {schedule.enabled ? "on" : "off"}</h3>
        {schedule.enabled && schedule.nextAt && (
          <p>Next check · {time(schedule.nextAt)}</p>
        )}
        {r.backoffUntil && (
          <p>Wider searches paused until {time(r.backoffUntil)}.</p>
        )}
        <p>
          Research checks existing ideas, published pages and Search Console
          demand before buying more keyword data.
        </p>
      </div>
    </Modal>
  );
}
