"use client";

import type {
  SearchFilters,
  SearchIntelligence,
  SearchOpportunity,
} from "@repo/contracts";
import {
  CalendarDays,
  Globe,
  Lightbulb,
  MonitorSmartphone,
  RefreshCw,
  Search,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { periodName } from "../../insights/links";
import { Outside } from "../../insights/sources/common";
import { failureText, importing, SyncStatus } from "../google/status";
import { useMutation } from "../mutation";
import { portfolio, workspacePath } from "../paths";
import { localDate } from "../providers/format";
import { useRefresh } from "../refresh";
import { Performance, SearchDetails } from "./search-details";

const opportunityNames = {
  near: "Ranking in positions 5–20",
  no_clicks: "Impressions without clicks",
  low_ctr: "Low click-through rate for position",
  new_query: "New search query",
  declining_page: "Fewer page clicks",
  growing: "Rising query impressions",
  declining_query: "Falling query impressions",
  expand: "Expand an existing page",
  competing: "Competing pages",
  other_host: "Review subdomain",
} satisfies Record<SearchOpportunity["kind"], string>;

function Opportunities({ items }: { items: SearchOpportunity[] }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <Card className="min-w-0 gap-0 divide-y py-0">
      <header className="flex items-center gap-2 px-5 py-4">
        <Lightbulb aria-hidden className="size-4 text-chart-4" />
        <h2>Search opportunities</h2>
        <Badge variant="secondary">{items.length}</Badge>
        {items.length > 2 && (
          <Button
            size="sm"
            className="ml-auto"
            variant="ghost"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? "Show less" : "Show all"}
          </Button>
        )}
      </header>
      {!items.length && (
        <p className="px-5 py-4 text-[13px] text-muted-foreground">
          No recommendations yet. Pedicule looks for at least 30 impressions
          across five or more days.
        </p>
      )}
      {(expanded ? items : items.slice(0, 2)).map((item) => (
        <article
          key={JSON.stringify([
            item.kind,
            item.query,
            item.page,
            item.otherPage,
          ])}
          className="grid gap-2 px-5 py-4 text-[13px] lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-7"
        >
          <div className="grid content-start justify-items-start gap-1">
            <strong className="text-sm">{opportunityNames[item.kind]}</strong>
            {item.query && <span>“{item.query}”</span>}
            {item.page && <Outside href={item.page} />}
            {item.otherPage && <Outside href={item.otherPage} />}
          </div>
          <div className="grid content-start gap-1">
            <p className="text-muted-foreground">{item.evidence}</p>
            <p>{item.action}</p>
          </div>
        </article>
      ))}
    </Card>
  );
}

function Filters({
  data,
  filters,
  base,
}: {
  data: SearchIntelligence;
  filters: SearchFilters;
  base: string;
}) {
  const [pending, start] = useTransition();
  const router = useRouter();
  const { countries, devices } = data;
  function change(key: keyof SearchFilters, value: string | null) {
    if (value === null) return;
    const url = new URL(base, window.location.origin);
    for (const [name, next] of Object.entries({ ...filters, [key]: value })) {
      if (next) url.searchParams.set(name, next);
    }
    start(() => router.replace(url.pathname + url.search, { scroll: false }));
  }
  return (
    <div className="flex flex-wrap items-center gap-2" aria-busy={pending}>
      {(["country", "device"] as const).map((key) => {
        const country = key === "country";
        const Icon = country ? Globe : MonitorSmartphone;
        const value = filters[key] ?? "";
        const values = country ? countries : devices;
        const items = [
          { value: "", label: country ? "All countries" : "All devices" },
          ...Array.from(new Set([...values, value]))
            .filter(Boolean)
            .sort()
            .map((code) => ({
              value: code,
              label: country
                ? code.toUpperCase()
                : code[0] + code.slice(1).toLowerCase(),
            })),
        ];
        return (
          <Select
            key={key}
            items={items}
            value={value}
            disabled={pending || items.length < 2}
            onValueChange={(next) => change(key, next)}
          >
            <SelectTrigger
              aria-label={country ? "Country" : "Device"}
              className="text-[13px]"
            >
              <Icon aria-hidden className="text-muted-foreground" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              {items.map(({ value, label }) => (
                <SelectItem value={value} key={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        );
      })}
    </div>
  );
}

export function SearchDashboard({
  workspaceId,
  projectId,
  manage,
  filters,
  data,
}: {
  workspaceId: string;
  projectId: string;
  manage: boolean;
  filters: SearchFilters;
  data: SearchIntelligence;
}) {
  const { link } = data;
  const router = useRouter();
  const mutation = useMutation();
  const syncing = !!link && importing(link);
  useRefresh(syncing, 6000);
  const settings =
    portfolio(workspaceId) +
    "&project=" +
    projectId +
    "&view=google&section=content";
  const base =
    "/content?" +
    new URLSearchParams({
      workspace: workspaceId,
      project: projectId,
      view: "search",
    });
  const filtered = !!(filters.country || filters.device);
  const sync = () => {
    if (!link) return;
    mutation.run(async (send) => {
      await send(
        workspacePath(workspaceId) + "/projects/" + projectId + "/google/sync",
        "POST",
        { linkId: link.id },
        { GOOGLE_SYNC_PENDING: "An import is already in progress." },
      );
      router.refresh();
    });
  };
  const domain = link?.property.id.startsWith("sc-domain:");
  return (
    <div className="grid min-w-0 grid-cols-1 gap-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid gap-1">
          <h1>Search intelligence</h1>
          {link && (
            <p className="text-[13px] text-muted-foreground">
              Google Search Console ·{" "}
              {domain
                ? link.property.id.slice("sc-domain:".length) +
                  " and its subdomains"
                : link.property.id}
            </p>
          )}
        </div>
        {link && (
          <div className="flex flex-wrap items-center gap-3">
            <SyncStatus link={link} />
            {manage && (
              <Button
                size="sm"
                variant="outline"
                onClick={sync}
                disabled={syncing || mutation.pending}
              >
                <RefreshCw
                  className={
                    syncing || mutation.pending
                      ? "motion-safe:animate-spin"
                      : ""
                  }
                />{" "}
                Sync now
              </Button>
            )}
          </div>
        )}
      </header>
      {!link && (
        <Card className="items-center px-5 py-12 text-center">
          <Search className="size-6 text-muted-foreground" />
          <div className="grid gap-1">
            <h2>See how visitors find your website</h2>
            <p className="text-muted-foreground">
              {manage
                ? "Connect Google Search Console to see search queries, page rankings and opportunities."
                : "Ask a workspace admin to connect Google Search Console."}
            </p>
          </div>
          {manage && (
            <Link href={settings} prefetch={false} className={buttonVariants()}>
              Connect Search Console
            </Link>
          )}
        </Card>
      )}
      {mutation.error && <p role="alert">{mutation.error}</p>}
      {link?.error && (
        <p role="alert">
          {failureText[link.error]}{" "}
          {manage && (
            <Link href={settings} prefetch={false} className="underline">
              Manage connection
            </Link>
          )}
        </p>
      )}
      {link && !link.lastSyncedAt && !link.error && (
        <p role="status" className="text-muted-foreground">
          Waiting for the first Search Console import.
        </p>
      )}
      {link?.lastSyncedAt && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="grid gap-1 text-[13px]">
              <p className="flex items-center gap-2">
                <CalendarDays
                  aria-hidden
                  className="size-4 text-muted-foreground"
                />
                {periodName(data.from, data.to)}
              </p>
              <p className="text-muted-foreground">
                {data.comparable
                  ? "Compared with " +
                    periodName(data.previousFrom, data.previousTo)
                  : data.historyDays < 56
                    ? `Google reported ${data.historyDays} of 56 days needed for comparison.`
                    : "Comparison unavailable for incomplete data."}
              </p>
            </div>
            <Filters base={base} data={data} filters={filters} />
          </div>
          <div className="grid grid-cols-1 gap-2">
            <Performance data={data} />
            <p className="text-xs leading-5 text-muted-foreground">
              {filtered
                ? "Filtered metrics include only query and page combinations Google reports. Google omits some queries for privacy."
                : "Google omits some queries for privacy. Page and query totals can differ from property totals."}
              {data.partial && (
                <span className="text-chart-4">
                  {" "}
                  Some search data is incomplete.
                </span>
              )}
              {data.truncated && (
                <span className="text-chart-4">
                  {" "}
                  Only the top results are shown.
                </span>
              )}
            </p>
          </div>
          <Opportunities items={data.opportunities} />
          <SearchDetails data={data} />
          <p className="text-xs text-muted-foreground">
            Last sync {localDate(link.lastSyncedAt, link.property.timeZone)}
          </p>
        </>
      )}
    </div>
  );
}
