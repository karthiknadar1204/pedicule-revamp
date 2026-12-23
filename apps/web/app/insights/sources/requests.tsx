"use client";

import type { SiteTraffic } from "@repo/contracts";
import { ChevronLeft, ChevronRight, ListFilter } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DetailSheet,
  DetailContent,
  DetailHeader,
  DetailBody,
} from "@/components/ui/detail-sheet";
import {
  SheetTrigger,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableRow,
  TableCell,
  TableHead,
  TableHeader,
} from "@/components/ui/table";

const reasons = {
  offline: "Collector offline",
  missing_logs: "Missing logs",
  cache: "Cache bypassed collection",
  limit: "Collection limit reached",
};
const kinds = {
  crawler: "Crawler",
  agent: "Agent fetch",
  automation: "Automation",
  referral: "AI referral",
};
const confidence = {
  claimed: "Claimed",
  verified: "Verified",
  observed: "Observed",
};
const size = 8;

export function Requests({
  traffic,
  timeZone,
}: {
  traffic: SiteTraffic;
  timeZone: string;
}) {
  const [filter, setFilter] = useState("");
  const [offset, setOffset] = useState(0);
  const term = filter.trim().toLowerCase();
  const rows = traffic.rows.filter((row) =>
    [
      row.hostname + row.path,
      row.source,
      row.status,
      kinds[row.kind],
      row.confidence,
      row.collection,
    ]
      .join(" ")
      .toLowerCase()
      .includes(term),
  );
  const time = new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  });
  return (
    <DetailSheet>
      <SheetTrigger render={<Button variant="outline" size="sm" />}>
        <ListFilter /> Request details
      </SheetTrigger>
      <DetailContent>
        <DetailHeader>
          <SheetTitle>Request details</SheetTitle>
          <SheetDescription>
            Verified bots matched a published IP range. Claimed bots only
            identified themselves. Referrals come from a link or campaign tag.
          </SheetDescription>
          <Input
            aria-label="Filter requests"
            placeholder="Search sources, pages or status codes"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setOffset(0);
            }}
          />
        </DetailHeader>
        <DetailBody>
          {traffic.gaps.length > 0 && (
            <section className="grid max-h-32 gap-2 overflow-auto rounded-lg border p-3 text-xs">
              <h3 className="font-medium">Coverage gaps</h3>
              {traffic.gaps.map((gap, i) => (
                <div key={i} className="flex flex-wrap justify-between gap-1">
                  <span>
                    {reasons[gap.reason]} · {gap.count.toLocaleString("en")}{" "}
                    missed
                  </span>
                  <span className="break-all text-muted-foreground">
                    {gap.hostname} · {time.format(new Date(gap.at))}
                  </span>
                </div>
              ))}
            </section>
          )}
          <Table aria-label="Site requests" className="max-sm:block">
            <TableHeader className="max-sm:sr-only">
              <TableRow>
                <TableHead>Source</TableHead>
                <TableHead>Page</TableHead>
                <TableHead>HTTP</TableHead>
                <TableHead className="text-right">Requests</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="max-sm:block">
              {rows.slice(offset, offset + size).map((row, i) => (
                <TableRow
                  key={i}
                  className="max-sm:grid max-sm:grid-cols-[1fr_auto_auto] max-sm:items-center max-sm:py-2 max-sm:*:px-0 max-sm:*:py-1"
                >
                  <TableCell className="whitespace-normal">
                    <span className="font-medium">{row.source}</span>
                    <div className="mt-1 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                      {kinds[row.kind]}{" "}
                      <Badge variant="outline">
                        {confidence[row.confidence]}
                      </Badge>
                    </div>
                  </TableCell>
                  <TableCell className="max-w-xs min-w-36 whitespace-normal max-sm:col-span-3 max-sm:row-start-2 max-sm:max-w-full">
                    <div className="break-all">
                      {row.hostname}
                      {row.path}
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {row.collection === "worker" ? "Worker" : "Server logs"} ·{" "}
                      {time.format(new Date(row.lastAt))}
                    </p>
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={row.status >= 400 ? "destructive" : "secondary"}
                    >
                      {row.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right tabular-nums max-sm:ml-3">
                    {row.count.toLocaleString("en")}
                    <span className="sm:hidden">
                      {" "}
                      {row.count === 1 ? "request" : "requests"}
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {!rows.length && (
            <p className="text-center text-sm text-muted-foreground">
              No matching requests.
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
            <span>Last request in {timeZone} · 30 days of history</span>
            {rows.length > size && (
              <div className="flex items-center gap-2">
                <Button
                  size="icon-sm"
                  variant="outline"
                  aria-label="Previous requests"
                  disabled={!offset}
                  onClick={() => setOffset(offset - size)}
                >
                  <ChevronLeft />
                </Button>
                {offset + 1}–{Math.min(rows.length, offset + size)} of{" "}
                {rows.length}
                <Button
                  size="icon-sm"
                  variant="outline"
                  aria-label="Next requests"
                  disabled={offset + size >= rows.length}
                  onClick={() => setOffset(offset + size)}
                >
                  <ChevronRight />
                </Button>
              </div>
            )}
          </div>
        </DetailBody>
      </DetailContent>
    </DetailSheet>
  );
}
