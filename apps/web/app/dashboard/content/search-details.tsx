"use client";

import type {
  GoogleInspection,
  SearchIntelligence,
  SearchMetrics,
} from "@repo/contracts";
import { History } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DetailBody,
  DetailContent,
  DetailHeader,
  DetailSheet,
} from "@/components/ui/detail-sheet";
import { SheetDescription, SheetTitle } from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { percent, periodName } from "../../insights/links";
import { Outside } from "../../insights/sources/common";
import ui from "../../insights/insights.module.css";
import css from "../../insights/sources/traffic.module.css";
import { time } from "../providers/format";

type Pair = SearchIntelligence["pairs"][number];
const columns = [
  ["impressions", "Impressions"],
  ["clicks", "Clicks"],
  ["ctr", "CTR"],
  ["position", "Avg. position"],
] as const;
type Metric = (typeof columns)[number][0];
const decimal = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
const count = (n: number | null) => (n === null ? "—" : decimal.format(n));

function value(metric: Metric, data: SearchMetrics) {
  return metric === "ctr" ? percent(data.ctr) : count(data[metric]);
}

function Previous({
  metric,
  current,
  previous,
}: {
  metric: Metric;
  current: SearchMetrics;
  previous: SearchMetrics | null;
}) {
  if (!previous?.days) return null;
  const before = previous[metric];
  const after = current[metric];
  const better =
    before !== null &&
    after !== null &&
    (metric === "position" ? after < before : after > before);
  return (
    <span
      className={
        better ? "text-xs text-chart-3" : "text-xs text-muted-foreground"
      }
    >
      Previously {value(metric, previous)}
    </span>
  );
}

export function Performance({ data }: { data: SearchIntelligence }) {
  const { metrics, previous } = data;
  return (
    <Card className="py-0">
      <dl className="grid grid-cols-2 gap-px bg-border sm:grid-cols-4">
        {columns.map(([metric, label]) => (
          <div key={metric} className="bg-card px-5 py-4">
            <dt className="text-[13px] text-muted-foreground">{label}</dt>
            <dd className="mt-1 grid gap-0.5 text-2xl font-medium tracking-tight">
              {metrics.days ? value(metric, metrics) : "—"}
              <Previous metric={metric} current={metrics} previous={previous} />
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function PositionHistory({ pair, close }: { pair: Pair; close: () => void }) {
  return (
    <DetailSheet
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DetailContent>
        <DetailHeader>
          <SheetTitle>Position history</SheetTitle>
        </DetailHeader>
        <DetailBody className="grid-rows-[auto_minmax(12rem,1fr)]">
          <SheetDescription className="grid gap-1 wrap-anywhere">
            <strong className="text-foreground">{pair.query}</strong>
            <Outside href={pair.page} />
            Only reported dates are shown. Position 1 is the highest rank.
          </SheetDescription>
          <Table aria-label="Daily rankings" className="text-[13px]">
            <TableHeader className="sticky top-0 bg-popover">
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead className="text-right">Avg. position</TableHead>
                <TableHead className="text-right">Impressions</TableHead>
                <TableHead className="text-right">Clicks</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pair.history
                .slice()
                .reverse()
                .map((day) => (
                  <TableRow key={day.date}>
                    <TableCell>{periodName(day.date, day.date)}</TableCell>
                    <TableCell className="text-right">
                      {count(day.position)}
                    </TableCell>
                    <TableCell className="text-right">
                      {count(day.impressions)}
                    </TableCell>
                    <TableCell className="text-right">
                      {count(day.clicks)}
                    </TableCell>
                  </TableRow>
                ))}
            </TableBody>
          </Table>
        </DetailBody>
      </DetailContent>
    </DetailSheet>
  );
}

function IndexStatus({ entry }: { entry: GoogleInspection }) {
  const { verdict, error, coverage } = entry;
  if (error)
    return <span className="text-chart-4">Inspection unavailable</span>;
  const indexed = verdict === "PASS";
  const excluded = verdict === "FAIL" || verdict === "NEUTRAL";
  return (
    <div className="grid justify-items-end gap-1">
      <Badge
        variant="secondary"
        className={indexed ? "text-chart-3" : "text-chart-4"}
      >
        {indexed ? "Indexed" : excluded ? "Not indexed" : "Unknown"}
      </Badge>
      {coverage && (
        <small className="max-w-72 whitespace-normal">{coverage}</small>
      )}
    </div>
  );
}

const views = ["Query by page", "Queries", "Pages", "Indexing"] as const;
type View = (typeof views)[number];
type Row = SearchIntelligence["queries" | "pages" | "pairs"][number];

export function SearchDetails({ data }: { data: SearchIntelligence }) {
  const [view, setView] = useState<View>("Query by page");
  const [selected, setSelected] = useState<Pair | null>(null);
  const inspecting = view === "Indexing";
  const pairs = view === "Query by page";
  const rows: Row[] = pairs
    ? data.pairs
    : view === "Pages"
      ? data.pages
      : data.queries;
  const labels = inspecting
    ? ["Index status", "Last crawled", "Last checked"]
    : columns.map(([, label]) => label);
  const total = inspecting ? data.inspections.length : rows.length;
  return (
    <Card className={"min-w-0 gap-0 py-0 " + css.report}>
      <div
        className="flex flex-wrap items-center gap-1 p-3"
        role="group"
        aria-label="Search reports"
      >
        {views.map((name) => (
          <Button
            key={name}
            size="sm"
            aria-pressed={name === view}
            onClick={() => setView(name)}
            variant={name === view ? "secondary" : "ghost"}
            className={name === view ? "" : "text-muted-foreground"}
          >
            {name}
          </Button>
        ))}
        <span className="ml-auto px-2 text-xs text-muted-foreground">
          {total} {total === 1 ? "result" : "results"}
        </span>
      </div>
      {inspecting && (
        <p className="px-5 pb-3 text-[13px] text-muted-foreground">
          The latest Google inspection for each checked URL applies across all
          countries and devices.
        </p>
      )}
      {!total ? (
        <p className="border-t px-5 py-8 text-center text-[13px] text-muted-foreground">
          {inspecting
            ? "No pages have been inspected yet."
            : pairs
              ? "Google reported no query and page combinations for this selection."
              : "No results for this selection."}
        </p>
      ) : (
        <div className={css.scroll} key={view}>
          <Table className={ui.table + " " + css.table} aria-label={view}>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">
                  {pairs
                    ? "Query and page"
                    : view === "Queries"
                      ? "Query"
                      : "Page"}
                </TableHead>
                {labels.map((label) => (
                  <TableHead key={label} scope="col">
                    {label}
                  </TableHead>
                ))}
                {pairs && <TableHead scope="col">Trend</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {inspecting
                ? data.inspections.map((entry) => (
                    <TableRow key={entry.page}>
                      <TableHead scope="row" className="whitespace-normal">
                        <Outside href={entry.page} />
                      </TableHead>
                      <TableCell data-label="Index status">
                        <IndexStatus entry={entry} />
                      </TableCell>
                      <TableCell data-label="Last crawled">
                        {entry.lastCrawledAt ? time(entry.lastCrawledAt) : "—"}
                      </TableCell>
                      <TableCell data-label="Last checked">
                        {time(entry.checkedAt)}
                      </TableCell>
                    </TableRow>
                  ))
                : rows.map((row) => (
                    <TableRow
                      key={JSON.stringify([
                        "query" in row && row.query,
                        "page" in row && row.page,
                      ])}
                    >
                      <TableHead scope="row" className="whitespace-normal">
                        {"query" in row && <div>{row.query}</div>}
                        {"page" in row && <Outside href={row.page} />}
                      </TableHead>
                      {columns.map(([metric, label]) => (
                        <TableCell data-label={label} key={metric}>
                          <div className="grid gap-0.5 text-right">
                            {row.current.days
                              ? value(metric, row.current)
                              : "—"}
                            <Previous
                              metric={metric}
                              current={row.current}
                              previous={row.previous}
                            />
                          </div>
                        </TableCell>
                      ))}
                      {"history" in row && (
                        <TableCell data-label="Trend">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setSelected(row)}
                          >
                            <History /> History
                          </Button>
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
            </TableBody>
          </Table>
        </div>
      )}
      {selected && (
        <PositionHistory pair={selected} close={() => setSelected(null)} />
      )}
    </Card>
  );
}
