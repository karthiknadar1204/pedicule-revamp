"use client";

import type { KeywordOperation, KeywordResearch } from "@repo/contracts";
import { ChevronRight, LoaderCircle, ReceiptText } from "lucide-react";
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
import {
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import ui from "../../insights/insights.module.css";
import { Outside } from "../../insights/sources/common";
import css from "../../insights/sources/traffic.module.css";
import { time, usd } from "../providers/format";

type Run = NonNullable<KeywordResearch["run"]>;
type Entry = KeywordResearch["keywords"][number];

const operations = {
  ideas: "Keyword ideas",
  suggestions: "Keyword suggestions",
  difficulty: "Keyword difficulty",
  snapshot: "Google first page",
  related: "Related searches",
  overview: "Keyword metrics",
  rank: "Google results",
  domain: "Domain strength",
} satisfies Record<KeywordOperation, string>;

const statuses = {
  queued: "Research queued",
  running: "Collecting results",
  complete: "Research complete",
  partial: "Some tasks failed",
  uncertain: "Charge unconfirmed",
} satisfies Record<Run["status"], string>;

export function ResearchStatus({ run }: { run: Run }) {
  const { status, createdAt, receipts, spentMicros, reservedMicros } = run;
  const busy = status === "queued" || status === "running";
  return (
    <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
      <span
        role="status"
        className={
          busy || status === "complete"
            ? "flex items-center gap-2 text-chart-3"
            : "text-chart-4"
        }
      >
        {busy && <LoaderCircle className="size-4 motion-safe:animate-spin" />}
        {statuses[status]}
      </span>
      <span>Started {time(createdAt)}</span>
      <span className="sm:ml-auto">
        {usd(spentMicros)} spent
        {reservedMicros > 0 &&
          " · " + usd(reservedMicros) + " estimated for pending work"}
      </span>
      <DetailSheet>
        <SheetTrigger render={<Button size="sm" variant="outline" />}>
          <ReceiptText /> Receipts
        </SheetTrigger>
        <DetailContent>
          <DetailHeader>
            <SheetTitle>DataForSEO receipts</SheetTitle>
            <SheetDescription>
              Latest run · {time(createdAt)} · {usd(spentMicros)} spent
            </SheetDescription>
          </DetailHeader>
          <DetailBody>
            {!receipts.length && <p>No receipts yet.</p>}
            <ul className="divide-y text-[13px]">
              {receipts.map((receipt, index) => (
                <li
                  key={receipt.id ?? index}
                  className="grid gap-1 py-3 first:pt-0 last:pb-0"
                >
                  <div className="flex items-start justify-between gap-2">
                    <strong className="wrap-anywhere">
                      {operations[receipt.operation]}
                      {receipt.keyword && " · " + receipt.keyword}
                    </strong>
                    <span>{usd(receipt.costMicros)}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <Badge
                      variant={
                        receipt.status === "failed"
                          ? "destructive"
                          : "secondary"
                      }
                      className="capitalize"
                    >
                      {receipt.status} · {receipt.code}
                    </Badge>
                    <span className="font-mono wrap-anywhere text-muted-foreground">
                      {receipt.id ?? "No task ID"}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </DetailBody>
        </DetailContent>
      </DetailSheet>
    </div>
  );
}

const rank = (value: number | null) =>
  value === null ? "Outside results" : "#" + value;
const number = (value: number | null) =>
  value === null ? "—" : value.toLocaleString("en");

function Rankings({ item, data }: { item: Entry; data: KeywordResearch }) {
  if (!item.checkedAt) return <span className="text-muted-foreground">—</span>;
  return (
    <DetailSheet>
      <SheetTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            aria-label={"Google results for " + item.keyword}
          />
        }
      >
        {rank(item.position)} <ChevronRight />
      </SheetTrigger>
      <DetailContent>
        <DetailHeader>
          <SheetTitle>Google results</SheetTitle>
          <SheetDescription className="wrap-anywhere">
            <strong className="text-foreground">{item.keyword}</strong> ·{" "}
            {data.country} · {time(item.checkedAt)}
            {item.depth && " · Top " + item.depth}
          </SheetDescription>
        </DetailHeader>
        <DetailBody>
          <div>
            <h3>Rank history · {data.domain}</h3>
            <ul className="mt-2 text-[13px]">
              {item.history.map((point) => (
                <li
                  key={point.date}
                  className="flex flex-wrap justify-between gap-2 py-1"
                >
                  <span className="text-muted-foreground">
                    {time(point.date)}
                  </span>
                  {rank(point.position)}
                </li>
              ))}
            </ul>
          </div>
          {[
            { title: "People also ask", values: item.peopleAlsoAsk },
            { title: "Related searches", values: item.relatedSearches },
          ].map(({ title, values }) =>
            values?.length ? (
              <section key={title}>
                <h3>{title}</h3>
                <ul className="mt-2 space-y-1 text-[13px] text-muted-foreground">
                  {values.map((value) => (
                    <li key={value}>{value}</li>
                  ))}
                </ul>
              </section>
            ) : null,
          )}
          {data.competitors.length > 0 && (
            <div>
              <h3>Competitor positions</h3>
              <dl className="mt-2 grid gap-1 text-[13px]">
                {data.competitors.map((host) => {
                  const result = item.results.find(
                    ({ domain }) =>
                      domain === host || domain.endsWith("." + host),
                  );
                  return (
                    <div
                      key={host}
                      className="flex flex-wrap justify-between gap-2 py-1"
                    >
                      <dt className="wrap-anywhere text-muted-foreground">
                        {host}
                      </dt>
                      <dd>{rank(result?.position ?? null)}</dd>
                    </div>
                  );
                })}
              </dl>
            </div>
          )}
          <div>
            <h3>First page · Organic results</h3>
            <p className="mt-1 text-[13px] text-muted-foreground">
              Positions include other Google search features.
            </p>
          </div>
          {!item.results.length && <p>No organic results returned.</p>}
          <ol className="divide-y text-[13px]">
            {item.results.map(({ position, url, title, domain }) => {
              const matches = (host: string) =>
                domain === host || domain.endsWith("." + host);
              const own = data.domain && matches(data.domain);
              return (
                <li
                  key={position}
                  className="flex gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <span className="w-6 shrink-0 text-muted-foreground">
                    #{position}
                  </span>
                  <div className="grid min-w-0 gap-1 wrap-anywhere">
                    <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
                      {domain}
                      {own ? (
                        <Badge variant="secondary" className="text-chart-3">
                          Your site
                        </Badge>
                      ) : (
                        data.competitors.some(matches) && (
                          <Badge variant="secondary">Competitor</Badge>
                        )
                      )}
                    </div>
                    <Outside href={url} label={title || url} />
                  </div>
                </li>
              );
            })}
          </ol>
        </DetailBody>
      </DetailContent>
    </DetailSheet>
  );
}

export function KeywordResults({ data }: { data: KeywordResearch }) {
  const [filter, setFilter] = useState("All keywords");
  const { keywords, strength } = data;
  const checked = keywords.filter((item) => item.checkedAt);
  const buying = keywords
    .filter(
      (item) => item.intent === "commercial" || item.intent === "transactional",
    )
    .sort((a, b) => (a.difficulty ?? 101) - (b.difficulty ?? 101));
  const groups = [
    { label: "All keywords", items: keywords },
    { label: "Buying intent", items: buying },
    { label: "Rank checks", items: checked },
  ];
  const rows =
    groups.find((g) => g.label === filter && g.items.length)?.items ?? keywords;
  const metrics = [
    ["Keywords", keywords.length],
    [
      "With volume data",
      keywords.filter((item) => item.volume !== null).length,
    ],
    ["Rank checks", checked.length],
    [
      "On the first page",
      checked.length
        ? checked.filter((item) => item.position !== null).length
        : "—",
    ],
  ] as const;
  return (
    <>
      <Card className="py-0">
        <dl className="grid grid-cols-2 gap-px bg-border sm:grid-cols-4">
          {metrics.map(([label, value]) => (
            <div key={label} className="bg-card px-5 py-4">
              <dt className="text-[13px] text-muted-foreground">{label}</dt>
              <dd className="mt-1 text-2xl font-medium tracking-tight">
                {value}
              </dd>
            </div>
          ))}
        </dl>
        {strength && (
          <p className="px-5 pb-4 text-[13px] text-muted-foreground">
            <strong className="text-foreground">Domain strength</strong>{" "}
            {number(strength.rating)}/100 · {number(strength.backlinks)}{" "}
            backlinks · {number(strength.referringDomains)} referring domains
          </p>
        )}
      </Card>
      <Card className={"min-w-0 gap-0 py-0 " + css.report}>
        <div
          role="group"
          aria-label="Keyword filters"
          className="flex flex-wrap items-center gap-1 p-3"
        >
          {groups.map(({ label, items }) => (
            <Button
              key={label}
              size="sm"
              variant={rows === items ? "secondary" : "ghost"}
              aria-pressed={rows === items}
              disabled={!items.length}
              onClick={() => setFilter(label)}
            >
              {label}
            </Button>
          ))}
          <span className="ml-auto px-2 text-xs text-muted-foreground">
            {rows.length} {rows.length === 1 ? "result" : "results"}
          </span>
        </div>
        <div className={css.scroll} key={filter}>
          <Table aria-label="Keywords" className={ui.table + " " + css.table}>
            <TableHeader>
              <TableRow>
                {[
                  "Keyword",
                  "Monthly searches",
                  "Difficulty",
                  "Intent",
                  "Google rank",
                ].map((name) => (
                  <TableHead key={name} scope="col">
                    {name}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((item) => (
                <TableRow key={item.keyword}>
                  <TableHead scope="row" className="h-auto whitespace-normal">
                    {item.keyword}
                    <small className="font-normal text-muted-foreground">
                      {item.source}
                    </small>
                  </TableHead>
                  <TableCell data-label="Monthly searches">
                    {number(item.volume)}
                  </TableCell>
                  <TableCell data-label="Difficulty">
                    {number(item.difficulty)}
                  </TableCell>
                  <TableCell data-label="Intent">
                    {item.intent ? (
                      <Badge variant="secondary" className="capitalize">
                        {item.intent}
                      </Badge>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell data-label="Google rank">
                    <Rankings data={data} item={item} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <p className="border-t px-5 py-3 text-xs leading-5 text-muted-foreground">
          {rows === buying &&
            "Commercial and transactional searches are ordered by lowest difficulty. "}
          Difficulty ranges from 0 to 100. Higher scores mean more competition.
          A dash means data is unavailable or a rank check hasn’t run.
        </p>
      </Card>
    </>
  );
}
