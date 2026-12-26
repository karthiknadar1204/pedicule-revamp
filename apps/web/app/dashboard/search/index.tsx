"use client";

import {
  searchFilters,
  type SearchDashboard,
  type SearchFilters,
  type SearchIntelligence,
} from "@repo/contracts";
import {
  ArrowUpRight,
  CalendarDays,
  Check,
  Lightbulb,
  RefreshCw,
} from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useState, useTransition } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SyncStatus, failureText, importing } from "../google/status";
import { useMutation } from "../mutation";
import { Refresh } from "../../insights/sources/controls";
import { Records } from "./records";
import { clearResearch } from "./research/location";
import { Performance, dateLabel } from "./performance";

const Keywords = dynamic(() => import("./keywords"));
const Research = dynamic(() => import("./research"));
const sections = [
  ["", "Search Console"],
  ["keywords", "Keywords"],
  ["research", "Research"],
] as const;

type Props = {
  data: SearchDashboard;
  filters: SearchFilters;
  path: string;
  base: string;
};
function Dimension({
  name,
  initial,
  options,
}: {
  name: string;
  initial: string | undefined;
  options: string[];
}) {
  const all = "All " + (name === "country" ? "countries" : "devices");
  const items = [
    { value: "all", label: all },
    ...[...new Set([...options, ...(initial ? [initial] : [])])].map(
      (value) => ({
        value,
        label:
          name === "device"
            ? value.slice(0, 1) + value.slice(1).toLowerCase()
            : value.toUpperCase(),
      }),
    ),
  ];
  return (
    <Select name={name} defaultValue={initial ?? "all"} items={items}>
      <SelectTrigger aria-label={name === "country" ? "Country" : "Device"}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
function Filters({ data, filters, base }: Omit<Props, "path">) {
  const router = useRouter();
  const [pending, transition] = useTransition();
  const [invalid, setInvalid] = useState(false);
  const { report: r } = data;
  const reset = base + "&view=search";
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const values = new FormData(e.currentTarget);
        const params = new URLSearchParams();
        for (const [k, v] of values)
          if (typeof v === "string" && v && v !== "all") params.set(k, v);
        if (!searchFilters.safeParse(Object.fromEntries(params)).success) {
          setInvalid(true);
          return;
        }
        setInvalid(false);
        transition(() => router.push(reset + "&" + params, { scroll: false }));
      }}
    >
      <div className="flex min-w-0 items-center gap-2">
        <CalendarDays className="hidden size-4 text-muted-foreground lg:block" />
        <Input
          aria-label="Start date"
          type="date"
          required
          name="from"
          className="w-auto min-w-0"
          defaultValue={r.from}
        />
        <span className="text-muted-foreground">–</span>
        <Input
          aria-label="End date"
          type="date"
          required
          name="to"
          className="w-auto min-w-0"
          defaultValue={r.to}
        />
      </div>
      <Dimension
        name="country"
        initial={filters.country}
        options={r.countries}
      />
      <Dimension name="device" initial={filters.device} options={r.devices} />
      <Button type="submit" disabled={pending}>
        {pending ? "Applying…" : "Apply"}
      </Button>
      {Object.values(filters).some(Boolean) && (
        <Link
          className={buttonVariants({ variant: "ghost" })}
          href={reset}
          scroll={false}
        >
          Reset
        </Link>
      )}
      {invalid && (
        <span role="alert" className="text-xs text-destructive">
          Choose a date range of up to 800 days.
        </span>
      )}
    </form>
  );
}
function Signals({ r }: { r: SearchIntelligence }) {
  const insights = [
    ...r.wins.map((w) => ({ title: w.headline, detail: w.detail })),
    ...r.opportunities.map((o) => ({
      title: o.action,
      detail: [o.query, o.page, o.otherPage, o.evidence]
        .filter(Boolean)
        .join(" · "),
    })),
    ...r.refresh.map((c) => ({
      title: "Refresh " + (c.title ?? c.page),
      detail:
        c.query +
        " · " +
        c.impressions +
        " impressions in " +
        c.days +
        " days · Position " +
        c.position.toFixed(1),
    })),
  ];
  const [all, expand] = useState(false);
  return (
    <>
      {r.road && (
        <Card className="grid gap-2 p-5">
          <h2 className="font-medium">{r.road.title}</h2>
          <p className="text-sm text-muted-foreground">{r.road.detail}</p>
          <ul className="flex flex-wrap gap-4 text-xs">
            {r.road.steps.map((s) => (
              <li key={s.key} className="inline-flex items-center gap-1.5">
                {s.done ? (
                  <Check className="size-4 text-emerald-500" />
                ) : (
                  <span className="size-3 rounded-full border" />
                )}
                {s.label}
                {s.at && " · " + dateLabel(s.at)}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {insights.length > 0 && (
        <section className="grid gap-3 border-l-2 border-primary/60 px-4 text-sm">
          {insights.slice(0, all ? undefined : 2).map((v, i) => (
            <div key={i} className="grid gap-1">
              <div className="flex items-start gap-2 font-medium">
                <Lightbulb className="mt-0.5 size-4 shrink-0 text-primary" />
                {v.title}
              </div>
              <p className="pl-6 text-muted-foreground">{v.detail}</p>
            </div>
          ))}
          {insights.length > 2 && (
            <Button
              variant="ghost"
              size="sm"
              className="w-fit"
              onClick={() => expand(!all)}
            >
              {all ? "Show less" : "Show all " + insights.length + " insights"}
            </Button>
          )}
        </section>
      )}
      {r.releases.length > 0 && (
        <section className="grid gap-2 text-sm">
          <h2 className="font-medium">Published this period</h2>
          {r.releases.map((a) => (
            <a
              className="hover:underline"
              key={a.page}
              href={a.page}
              rel="noreferrer"
              target="_blank"
            >
              {a.publishedAt && dateLabel(a.publishedAt) + " · "}
              {a.title ?? a.page} <ArrowUpRight className="inline size-3" />
            </a>
          ))}
        </section>
      )}
    </>
  );
}
export function SearchView({ data, filters, path, base }: Props) {
  const router = useRouter();
  const params = useSearchParams();
  const section =
    sections.find(([key]) => key === params.get("section"))?.[0] ?? "";
  const { run, pending, error } = useMutation();
  const settings = base + "&view=google";
  const { report: r, manage } = data;
  const { link } = r;
  const research = section === "research" && (
    <Research
      path={path.replace(/\/google\/search$/, "/research")}
      base={base}
    />
  );
  if (research && params.get("report") === "details") return research;
  return (
    <div className="grid min-w-0 grid-cols-1 gap-6 wrap-anywhere">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <div className="flex flex-wrap items-center gap-3">
            <h1>Google Search</h1>
            {!section && link && <SyncStatus link={link} />}
          </div>
          {!section && link && (
            <p className="text-[13px] text-muted-foreground">
              {link.property.id.replace(/^sc-domain:/, "")} · Web · Pacific time
              {link.lastSyncedAt &&
                " · Updated " + dateLabel(link.lastSyncedAt)}
            </p>
          )}
        </div>
        {!section && manage && (
          <div className="flex flex-wrap gap-2">
            <Link
              className={buttonVariants({ variant: "outline" })}
              href={settings}
            >
              {link ? "Manage connection" : "Connect Search Console"}
            </Link>
            {link && (
              <Button
                variant="outline"
                disabled={
                  pending || importing(link) || link.error === "reconnect"
                }
                onClick={() =>
                  run(async (send) => {
                    await send(path.replace(/\/search$/, "/sync"), "POST", {
                      linkId: link.id,
                    });
                    router.refresh();
                  })
                }
              >
                <RefreshCw
                  className={pending || importing(link) ? "animate-spin" : ""}
                />
                Sync
              </Button>
            )}
          </div>
        )}
      </header>
      <nav
        aria-label="Search views"
        className="flex w-fit max-w-full items-center gap-1 rounded-xl bg-muted p-1 max-sm:[&_a]:px-2 max-sm:[&_a]:text-xs"
      >
        {sections.map(([key, label]) => {
          const selected = key === section;
          const query = new URLSearchParams(params);
          if (key !== "research") clearResearch(query);
          if (key) query.set("section", key);
          else query.delete("section");
          return (
            <Link
              key={label}
              aria-current={selected ? "page" : undefined}
              scroll={false}
              href={"/dashboard?" + query}
              className={buttonVariants({
                variant: "ghost",
                size: "sm",
                className: selected
                  ? "bg-background shadow-sm hover:bg-background"
                  : "text-muted-foreground",
              })}
            >
              {label}
            </Link>
          );
        })}
      </nav>
      {research ? (
        research
      ) : section === "keywords" ? (
        <Keywords
          path={path.replace(/\/google\/search$/, "/keywords")}
          base={base}
          queries={r.queries.map((q) => q.query)}
        />
      ) : (
        <>
          {error && <p role="alert">{error}</p>}
          {!link ? (
            <>
              <Signals r={r} />
              <Card className="p-6 text-sm">
                Connect a matching Search Console property to see clicks,
                impressions, rankings and Google indexing. Research can begin
                before traffic arrives.
              </Card>
            </>
          ) : (
            <>
              <Refresh active={importing(link)} />
              {link.error && (
                <p role="alert">
                  {failureText[link.error]}{" "}
                  {link.lastSyncedAt && "Showing the last saved report."}
                </p>
              )}
              <Filters base={base} filters={filters} data={data} />
              {(r.segmented ||
                r.truncated ||
                r.provisionalFrom ||
                link.limited ||
                !r.reportedDays) && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  {r.provisionalFrom && (
                    <Badge variant="secondary">
                      Preliminary from {dateLabel(r.provisionalFrom)}
                    </Badge>
                  )}
                  {r.segmented && (
                    <span>
                      Filtered totals include visible query and page pairs only.
                    </span>
                  )}
                  {r.truncated && (
                    <span>Showing the top results per breakdown.</span>
                  )}
                  {link.limited && <span>Google limited the import.</span>}
                  {!r.reportedDays && (
                    <span>
                      {importing(link)
                        ? "Import in progress."
                        : "No reported days in this range. Research can still continue."}
                    </span>
                  )}
                </div>
              )}
              <Performance data={data} path={path} filters={filters} />
              <Signals r={r} />
              <Records
                data={data}
                settings={settings}
                filters={filters}
                path={path}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}
