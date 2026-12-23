"use client";

import { useEffect, useState } from "react";
import {
  crawlReport,
  normalizeWebsite,
  type CrawlReport,
} from "@repo/contracts";
import {
  ArrowUpRight,
  ChevronDown,
  LoaderCircle,
  RefreshCw,
  ScanSearch,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  DetailSheet,
  DetailHeader,
  DetailContent,
} from "@/components/ui/detail-sheet";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useMutation } from "./mutation";
import { PagePreview } from "./page-preview";
import { time } from "./providers/format";

type Page = CrawlReport["pages"][number];
type Fact = Page["facts"][number];
const views = ["Pages", "Business details", "Coverage"] as const;
type View = (typeof views)[number];
const categories = {
  brand: "Brand",
  product: "Product",
  positioning: "Positioning",
  audience: "Audience",
  feature: "Feature",
  pricing: "Pricing",
  language: "Language",
  style: "Writing style",
  claim: "Claim",
  cta: "Call to action",
};
const labels = {
  idle: "",
  queued: "Queued",
  running: "Crawling",
  completed: "Complete",
  failed: "Failed",
  cancelled: "Cancelled",
};
const errors: Record<string, string> = {
  DOMAIN_UNVERIFIED: "Verify website ownership to start a crawl.",
  WEBSITE_LIMIT: "The crawl limit has been reached. Try again later.",
  CRAWL_SETTINGS_CHANGED:
    "A crawl with older settings is stopping. Try again in a moment.",
  empty_crawl:
    "No pages could be read. Check the skipped URLs and site access rules.",
  worker_failed:
    "The crawl stopped before it finished. Start another crawl to try again.",
  site_changed:
    "Website settings changed during the crawl. Start another crawl to use the new settings.",
};

function Source({ url }: { url: string }) {
  if (normalizeWebsite(url)?.href !== url) return <span>{url}</span>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
    >
      {url}
      <ArrowUpRight className="ml-1 inline size-3" aria-hidden />
    </a>
  );
}

function PageRow({ page, scope }: { page: Page; scope: string }) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <Button
        variant="ghost"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="h-auto w-full justify-between gap-3 rounded-md px-2 py-3 text-left whitespace-normal"
      >
        <span className="grid min-w-0 flex-1 gap-1">
          <span className="line-clamp-2">{page.title || page.url}</span>
          <span className="text-xs font-normal text-muted-foreground">
            <span className="capitalize">{page.purpose}</span> · Version{" "}
            {page.version} · {page.links.length} internal{" "}
            {page.links.length === 1 ? "link" : "links"}
          </span>
        </span>
        <Badge variant="outline" className="capitalize">
          {page.change}
        </Badge>
        <ChevronDown className={open ? "rotate-180" : ""} aria-hidden />
      </Button>
      {open && (
        <div className="grid min-w-0 gap-3 px-2 pb-4 text-[13px]">
          <PagePreview url={page.url} scope={scope} />
          {page.description && <p>{page.description}</p>}
          <dl className="grid gap-2">
            {Object.entries({
              Subject: page.subject,
              Language: page.language,
              Canonical: page.canonical && <Source url={page.canonical} />,
              Headings: page.headings.join(" · "),
              Fingerprint: (
                <code className="text-xs select-all">{page.fingerprint}</code>
              ),
            }).map(
              ([key, value]) =>
                value && (
                  <div
                    className="grid gap-1 sm:grid-cols-[7rem_minmax(0,1fr)]"
                    key={key}
                  >
                    <dt className="text-muted-foreground">{key}</dt>
                    <dd>{value}</dd>
                  </div>
                ),
            )}
          </dl>
          {page.links.length > 0 && (
            <div className="grid gap-1">
              <strong>Internal links</strong>
              {page.links.map((url) => (
                <Source key={url} url={url} />
              ))}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function rowsFor(
  scope: string,
  view: View,
  report: CrawlReport,
  facts: Fact[],
  search: string,
) {
  const query = search.trim().toLowerCase();
  const matches = (...values: (string | null)[]) =>
    values.join(" ").toLowerCase().includes(query);
  if (view === "Pages")
    return report.pages
      .filter(({ title, url, purpose, subject, change }) =>
        matches(title, url, purpose, subject, change),
      )
      .map((page) => <PageRow key={page.url} page={page} scope={scope} />);
  if (view === "Business details")
    return facts
      .filter(({ kind, value, evidence, source }) =>
        matches(categories[kind], value, evidence, source),
      )
      .map(({ kind, value, evidence, source }) => (
        <li className="grid gap-1.5 py-3" key={kind + value}>
          <span className="text-xs text-muted-foreground">
            {categories[kind]}
          </span>
          {value === evidence ? (
            <blockquote className="font-medium">{evidence}</blockquote>
          ) : (
            <>
              <strong>{value}</strong>
              <blockquote className="border-l-2 pl-3 text-muted-foreground">
                {evidence}
              </blockquote>
            </>
          )}
          <Source url={source} />
        </li>
      ));
  const coverage = [
    ...report.skipped.map(({ url, reason }) => ({
      url,
      label: "Skipped · " + reason.replaceAll("_", " "),
    })),
    ...report.removed.map((url) => ({
      url,
      label: "Removed since last crawl",
    })),
    ...report.sitemaps.map((url) => ({ url, label: "Sitemap" })),
    ...report.sitemapUrls.map((url) => ({ url, label: "Listed in sitemap" })),
  ];
  return coverage
    .filter(({ label, url }) => matches(label, url))
    .map(({ url, label }) => (
      <li className="grid gap-1 py-3" key={label + url}>
        <strong>{label}</strong>
        <span className="text-muted-foreground">{url}</span>
      </li>
    ));
}

function Findings({
  report,
  facts,
  scope,
}: {
  report: CrawlReport;
  facts: Fact[];
  scope: string;
}) {
  const [view, setView] = useState<View>(
    report.pages.length ? "Pages" : "Coverage",
  );
  const [search, setSearch] = useState("");
  const rows = rowsFor(scope, view, report, facts, search);
  return (
    <>
      <DetailHeader>
        <SheetTitle>Website intelligence</SheetTitle>
        <SheetDescription className="text-[13px]">
          Pedicule extracted these details from public pages. Your saved profile
          remains unchanged.
        </SheetDescription>
      </DetailHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-3 px-5 pt-4 sm:px-7">
        <div
          role="group"
          aria-label="Crawl results"
          className="flex flex-wrap gap-1"
        >
          {views.map((name) => (
            <Button
              key={name}
              size="sm"
              variant={view === name ? "secondary" : "ghost"}
              aria-pressed={view === name}
              onClick={() => {
                setView(name);
                setSearch("");
              }}
            >
              {name}
            </Button>
          ))}
        </div>
        <Input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={"Search " + view.toLowerCase()}
          aria-label={"Search " + view.toLowerCase()}
        />
        <div
          key={view}
          className="min-h-0 overflow-y-auto overscroll-contain border-t pr-1 text-[13px] wrap-anywhere"
        >
          {rows.length ? (
            <ul className="divide-y">{rows}</ul>
          ) : (
            <p role="status" className="py-6 text-center text-muted-foreground">
              {search
                ? "No results match your search."
                : "No results for this crawl."}
            </p>
          )}
        </div>
      </div>
    </>
  );
}

function Results({ report, scope }: { report: CrawlReport; scope: string }) {
  const pages = report.pages;
  const facts = new Map<string, Fact>();
  for (const page of pages) {
    for (const fact of page.facts) {
      const key = fact.kind + fact.value.toLowerCase();
      if (fact.evidence && !facts.has(key)) facts.set(key, fact);
    }
  }
  const counts = {
    Pages: pages.length,
    New: pages.filter((p) => p.change === "new").length,
    Changed: pages.filter((p) => p.change === "changed").length,
    Unchanged: pages.filter((p) => p.change === "unchanged").length,
    Skipped: report.skipped.length,
    Removed: report.removed.length,
  };
  return (
    <>
      <dl className="grid grid-cols-3 gap-x-3 gap-y-4 rounded-lg border bg-background/40 p-3 sm:grid-cols-6">
        {Object.entries(counts).map(([label, count]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-lg font-medium tracking-tight">{count}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-muted-foreground">
          {facts.size} business {facts.size === 1 ? "detail" : "details"} ·{" "}
          {report.sitemapUrls.length}{" "}
          {report.sitemapUrls.length === 1 ? "URL" : "URLs"} in{" "}
          {report.sitemaps.length}{" "}
          {report.sitemaps.length === 1 ? "sitemap" : "sitemaps"}
        </span>
        <DetailSheet>
          <SheetTrigger render={<Button variant="outline" size="sm" />}>
            View findings
          </SheetTrigger>
          <DetailContent>
            <Findings
              scope={scope}
              report={report}
              facts={[...facts.values()]}
            />
          </DetailContent>
        </DetailSheet>
      </div>
      {report.truncated && (
        <p>The crawl reached its limit. Some pages may be missing.</p>
      )}
    </>
  );
}

export function WebsiteIntelligence({
  scope,
  path,
  verified,
  manage,
}: {
  path: string;
  scope: string;
  verified: boolean;
  manage: boolean;
}) {
  const [report, setReport] = useState<CrawlReport>();
  const [error, setError] = useState("");
  const { run, pending: starting, error: startError } = useMutation();
  const active = report?.status === "queued" || report?.status === "running";
  const hasResults =
    report &&
    (report.pages.length ||
      report.skipped.length ||
      report.sitemaps.length ||
      report.removed.length);
  useEffect(() => {
    if (starting || error || (report && !active)) return;
    const controller = new AbortController();
    const timer = setTimeout(
      async () => {
        try {
          const response = await fetch(path, {
            cache: "no-store",
            redirect: "error",
            signal: AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(20000),
            ]),
          });
          if (!response.ok) throw new Error();
          const data = crawlReport.parse(await response.json());
          if (!controller.signal.aborted) setReport(data);
        } catch {
          if (!controller.signal.aborted)
            setError("Could not load website intelligence. Try again.");
        }
      },
      active ? 2000 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [path, active, report, starting, error]);
  function start() {
    run(async (send) => {
      const response = await send(path, "POST", {}, errors);
      const data = crawlReport.safeParse(await response.json());
      if (!data.success)
        throw new Error("Could not read the crawl status. Refresh the page.");
      setReport(data.data);
    });
  }
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <ScanSearch size={16} className="text-muted-foreground" aria-hidden />
          <h3>Website intelligence</h3>
          {report && report.status !== "idle" && (
            <Badge
              variant="secondary"
              className={report.status === "completed" ? "text-chart-3" : ""}
            >
              {labels[report.status]}
            </Badge>
          )}
        </div>
        {manage && verified && report && !error && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={start}
            disabled={active || starting}
          >
            {active || starting ? (
              <LoaderCircle className="motion-safe:animate-spin" />
            ) : (
              <RefreshCw />
            )}
            {active || starting
              ? "Crawling…"
              : report.status === "idle"
                ? "Crawl website"
                : "Recrawl website"}
          </Button>
        )}
      </div>
      {startError && <span role="alert">{startError}</span>}
      {error ? (
        <div className="flex flex-wrap items-center gap-2">
          <span role="alert">{error}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setReport(undefined);
              setError("");
            }}
          >
            Retry
          </Button>
        </div>
      ) : !report ? (
        <Skeleton className="h-5 w-48 max-w-full" />
      ) : (
        <>
          {!verified && (
            <p>
              {manage
                ? "Verify ownership to crawl this website."
                : "A workspace owner or admin can verify this website to enable crawling."}
            </p>
          )}
          {report.status === "idle" && verified && (
            <p>
              Find pages, internal links and business details from the public
              website.
            </p>
          )}
          {active && (
            <p role="status">
              {report.status === "queued"
                ? "Waiting for a worker"
                : `${report.processed} processed · ${report.pending} pending`}
              {report.pages.length > 0 ? " · Showing the previous crawl" : ""}
            </p>
          )}
          {report.finishedAt && (
            <p>
              Last crawl ·{" "}
              <time dateTime={report.finishedAt}>
                {time(report.finishedAt)}
              </time>
            </p>
          )}
          {report.error && !startError && (
            <p role="alert">
              {errors[report.error] ?? "The crawl could not finish. Try again."}
              {report.pages.length > 0 && " Showing the last successful crawl."}
            </p>
          )}
          {!!hasResults && <Results scope={scope} report={report} />}
        </>
      )}
    </div>
  );
}
