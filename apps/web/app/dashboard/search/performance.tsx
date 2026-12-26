"use client";

import { useEffect, useState } from "react";
import {
  searchRolling,
  type SearchFilters,
  type SearchDashboard,
  type SearchDay,
  type SearchMetrics,
  type SearchArticleReport,
} from "@repo/contracts";
import { Activity, ChartColumn, Clock3, MousePointerClick } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  DetailSheet,
  DetailContent,
  DetailHeader,
  DetailBody,
} from "@/components/ui/detail-sheet";
import { SheetDescription, SheetTitle } from "@/components/ui/sheet";

export function amount(n: number | null) {
  return n === null
    ? "—"
    : n.toLocaleString("en-US", { maximumFractionDigits: 2 });
}
export const rate = (value: number | null) =>
  value === null ? "—" : amount(value * 100) + "%";
export function dateLabel(s: string) {
  return new Date(s).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}
export function livePath(path: string, filters: SearchFilters, page?: string) {
  const params = new URLSearchParams();
  if (filters.country) params.set("country", filters.country);
  if (filters.device) params.set("device", filters.device);
  if (page) params.set("page", page);
  return path + "/live?" + params;
}

export function useLive<T>(
  path: string | null,
  schema: { parse: (value: unknown) => T },
) {
  const [result, setResult] = useState<{ path: string; data: T | null }>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    fetch(path, { signal: controller.signal, cache: "no-store" })
      .then(async (r) => (r.ok ? schema.parse(await r.json()) : null))
      .then((data) => setResult({ data, path }))
      .catch(() => {
        if (!controller.signal.aborted) setResult({ path, data: null });
      });
    return () => controller.abort();
  }, [path, schema]);
  return result?.path === path ? result.data : undefined;
}

export function DailyTable({
  days,
}: {
  days: (SearchDay & { reported?: boolean; provisional?: boolean })[];
}) {
  return (
    <Table className="text-right tabular-nums">
      <TableHeader>
        <TableRow>
          {["Date", "Clicks", "Impressions", "Position"].map((k, i) => (
            <TableHead key={k} className={i ? "text-right" : "text-left"}>
              {k}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {days
          .slice()
          .reverse()
          .map((d) => (
            <TableRow key={d.date}>
              <TableCell className="text-left">
                {dateLabel(d.date)}{" "}
                {d.provisional && (
                  <Badge variant="secondary">Preliminary</Badge>
                )}
              </TableCell>
              {d.reported === false ? (
                <TableCell colSpan={3} className="text-muted-foreground">
                  No report
                </TableCell>
              ) : (
                <>
                  <TableCell>{amount(d.clicks)}</TableCell>
                  <TableCell>{amount(d.impressions)}</TableCell>
                  <TableCell>{amount(d.position)}</TableCell>
                </>
              )}
            </TableRow>
          ))}
      </TableBody>
    </Table>
  );
}

export function Plot({
  days,
}: {
  days: (SearchDay & { reported?: boolean; provisional?: boolean })[];
}) {
  const [point, setPoint] = useState<number | null>(null);
  const peak = Math.max(0, ...days.map((d) => d.impressions));
  const scale = peak || 1;
  const selected = point === null ? null : days[point];
  if (!days.length) return null;
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="size-2 rounded-sm bg-sky-500" />
            Impressions
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-2 rounded-sm bg-emerald-500" />
            Clicks
          </span>
        </div>
        <span className="tabular-nums">
          {selected
            ? dateLabel(selected.date) +
              " · " +
              (selected.reported === false
                ? "No report"
                : amount(selected.impressions) +
                  " impressions · " +
                  amount(selected.clicks) +
                  " clicks")
            : "Peak " + amount(peak)}
        </span>
      </div>
      <div
        className="relative flex h-36 items-end gap-px border-b bg-[linear-gradient(to_bottom,var(--border)_1px,transparent_1px)] bg-size-[100%_33.333%] sm:h-44"
        onMouseLeave={() => setPoint(null)}
      >
        {days.map((d, i) => (
          <div
            key={d.date}
            onMouseEnter={() => setPoint(i)}
            onTouchStart={() => setPoint(i)}
            className="relative flex h-full min-w-0 flex-1 items-end justify-center hover:bg-muted/60"
          >
            <div
              className={
                "relative w-full max-w-8 rounded-t-sm " +
                (d.reported === false
                  ? "bg-muted"
                  : d.provisional
                    ? "bg-sky-500/35"
                    : "bg-sky-500/75")
              }
              style={{
                height:
                  d.reported === false
                    ? "4px"
                    : Math.max((d.impressions / scale) * 100, 1) + "%",
              }}
            />
            {d.clicks > 0 && (
              <div
                className="absolute bottom-0 w-full max-w-8 rounded-t-sm bg-emerald-500"
                style={{ height: Math.max(2, (d.clicks / scale) * 100) + "%" }}
              />
            )}
          </div>
        ))}
      </div>
      <div className="flex justify-between text-xs text-muted-foreground">
        <span>{dateLabel(days[0]!.date)}</span>
        {days.length > 1 && <span>{dateLabel(days.at(-1)!.date)}</span>}
      </div>
    </div>
  );
}

export function Summary({
  metrics,
  previous,
}: {
  metrics: SearchMetrics | SearchArticleReport;
  previous: SearchMetrics | null;
}) {
  const fields = [
    ["Impressions", "impressions"],
    ["Clicks", "clicks"],
    ["Click-through rate", "ctr"],
    ["Avg. position", "position"],
  ] as const;
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-5 tabular-nums sm:grid-cols-4">
      {fields.map(([label, k]) => {
        const n = metrics[k],
          prior = previous?.[k];
        const format = k === "ctr" ? rate : amount;
        return (
          <div key={k} className="grid content-start gap-1">
            <div className="text-xs text-muted-foreground">{label}</div>
            <span className="text-2xl font-medium tracking-tight">
              {metrics.days === 0 ? "—" : format(n)}
            </span>
            {prior != null && (
              <span className="text-xs text-muted-foreground">
                Previously {format(prior)}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

function readings({
  clicks,
  impressions,
}: {
  clicks: number;
  impressions: number;
}) {
  return (
    amount(clicks) +
    (clicks === 1 ? " click" : " clicks") +
    " · " +
    amount(impressions) +
    (impressions === 1 ? " impression" : " impressions")
  );
}
export function Performance({
  data,
  path,
  filters,
}: {
  data: SearchDashboard;
  path: string;
  filters: SearchFilters;
}) {
  const r = data.report;
  const [open, setOpen] = useState<"daily" | "hours" | null>(null);
  const live = useLive(
    data.manage && !r.link?.error ? livePath(path, filters) : null,
    searchRolling,
  );
  const rolling = live ?? data.rolling;
  return (
    <Card className="min-w-0 gap-0 py-0">
      <div className="grid min-w-0 gap-5 p-4 sm:p-6">
        <Summary
          metrics={r.metrics}
          previous={r.comparable ? r.previous : null}
        />
        <Plot days={r.daily} />
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>
            {r.reportedDays} of {r.days} days reported ·{" "}
            {r.comparable ? "Compared with " : "Incomplete comparison · "}
            {dateLabel(r.previousFrom)} – {dateLabel(r.previousTo)}
            {!r.comparable && " (" + r.previousDays + " reported)"}
            {r.dayRank &&
              " · Day " + r.dayRank.rank + " of " + r.dayRank.of + " by clicks"}
          </span>
          <Button size="sm" variant="ghost" onClick={() => setOpen("daily")}>
            <ChartColumn />
            Daily history
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t bg-muted/20 px-4 py-3 text-sm sm:px-6">
        <span className="inline-flex items-center gap-2 font-medium">
          <Activity className="size-4 text-emerald-500" />
          Last 24 hours
        </span>
        {rolling?.current.hours ? (
          <span className="inline-flex items-center gap-2 tabular-nums">
            <MousePointerClick className="size-4 text-muted-foreground" />
            {readings(rolling.current)}
          </span>
        ) : (
          <span>
            {live === undefined && data.manage && !r.link?.error
              ? "Checking Google…"
              : "No hourly readings"}
          </span>
        )}
        <span className="text-xs text-muted-foreground">
          {rolling?.previous.hours
            ? "Prior 24h · " + readings(rolling.previous)
            : ""}
          {live === null && " · Live refresh unavailable"}
        </span>
        {data.hours.length > 0 && (
          <Button
            className="sm:ml-auto"
            size="sm"
            variant="ghost"
            onClick={() => setOpen("hours")}
          >
            <Clock3 />
            Hourly history
          </Button>
        )}
      </div>
      <DetailSheet
        open={!!open}
        onOpenChange={(v) => {
          if (!v) setOpen(null);
        }}
      >
        <DetailContent>
          <DetailHeader>
            <SheetTitle>
              {open === "hours" ? "Hourly history" : "Daily history"}
            </SheetTitle>
            <SheetDescription>
              {open === "hours"
                ? "Saved Search Console readings in Pacific time. Only reported hours appear."
                : "Google web search · Missing days are marked separately from zero."}
            </SheetDescription>
          </DetailHeader>
          <DetailBody>
            {open === "hours" ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Hour (PT)</TableHead>
                    <TableHead>Clicks</TableHead>
                    <TableHead>Impressions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.hours
                    .slice()
                    .reverse()
                    .map((h) => (
                      <TableRow key={h.at}>
                        <TableCell>
                          {h.at.replace("T", " ")}{" "}
                          {h.provisional && (
                            <Badge variant="secondary">Preliminary</Badge>
                          )}
                        </TableCell>
                        <TableCell>{h.clicks}</TableCell>
                        <TableCell>{h.impressions}</TableCell>
                      </TableRow>
                    ))}
                </TableBody>
              </Table>
            ) : (
              <DailyTable days={r.daily} />
            )}
          </DetailBody>
        </DetailContent>
      </DetailSheet>
    </Card>
  );
}
