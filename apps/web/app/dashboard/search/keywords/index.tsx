"use client";

import {
  keywordCountry,
  keywordLanguage,
  normalizeKeywords,
  type KeywordDashboard,
  type KeywordReceipt,
} from "@repo/contracts";
import {
  ArrowUpRight,
  CalendarClock,
  Plus,
  RefreshCw,
  Search,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMutation } from "../../mutation";
import { time, usd } from "../../providers/format";
import { Domain, Receipt, Receipts, Schedule } from "./activity";
import { MarketPicker, type Market } from "./market";
import { RankingSummary, KeywordsTable, KeywordDetail } from "./rankings";
import { Research } from "./research";
import {
  canReviewSaved,
  errors,
  type OpenRequest,
  type RequestKind,
  type Actions,
  type View,
} from "./shared";

type Props = { path: string; base: string; queries: string[] };
type Panel =
  | { kind: "schedule" }
  | { kind: "research"; operation: RequestKind; keywords: string[] }
  | { kind: "keyword"; keyword: string }
  | { kind: "receipt"; id: string };
const views: View[] = ["Rankings", "Research", "Domain", "Activity"];
const unavailable = {
  site: "Add your website to start keyword research.",
  unverified: "Verify your website before running keyword checks.",
  connection:
    "Connect and verify DataForSEO to measure demand and track positions.",
  balance: "Your DataForSEO account has insufficient credit for new checks.",
  unavailable: "Check your DataForSEO balance before purchasing results.",
};

function Provider({
  path,
  base,
  data,
  refresh,
}: {
  path: string;
  base: string;
  data: KeywordDashboard;
  refresh: () => void;
}) {
  const { pending, error, run } = useMutation();
  const { readiness, canManage, balance, balanceCheckedAt } = data;
  const site = readiness === "site" || readiness === "unverified";
  return (
    <div className="grid gap-2 text-[13px] text-muted-foreground">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="inline-flex items-center gap-2">
          <span
            className={
              "size-2 rounded-full " +
              (readiness === "ready" ? "bg-emerald-500" : "bg-amber-500")
            }
          />
          DataForSEO
        </span>
        {canManage && readiness !== "ready" && (
          <span className="text-foreground">{unavailable[readiness]}</span>
        )}
        {canManage && (
          <>
            {balance !== null && (
              <span
                title={balanceCheckedAt ? time(balanceCheckedAt) : undefined}
              >
                Balance{" "}
                {balance.toLocaleString("en-US", {
                  style: "currency",
                  currency: "USD",
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 6,
                })}
              </span>
            )}
            {!site && readiness !== "connection" && (
              <Button
                disabled={pending}
                variant="link"
                className="h-auto px-0 text-[13px]"
                onClick={() =>
                  run(async (send) => {
                    await send(path + "/balance", "POST", {}, errors);
                    refresh();
                  })
                }
              >
                {pending ? "Checking…" : "Check balance"}
              </Button>
            )}
            <Link
              className={buttonVariants({
                variant: "link",
                className: "h-auto px-0 text-[13px]",
              })}
              href={site ? base : base + "&view=providers&section=connections"}
            >
              {site
                ? "Website settings"
                : readiness === "connection"
                  ? "Connect DataForSEO"
                  : "Manage connection"}
              <ArrowUpRight />
            </Link>
          </>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

function Workspace({
  path,
  queries,
  base,
  data,
  refresh,
  changeMarket,
}: Props & {
  data: KeywordDashboard;
  refresh: () => void;
  changeMarket: (market: Market) => void;
}) {
  const [panel, open] = useState<Panel | null>(null);
  const [view, setView] = useState<View>("Rankings");
  const [notice, notify] = useState("");
  const {
    country,
    language,
    canManage,
    readiness,
    schedule,
    tracked,
    receipts,
    metrics,
  } = data;
  const ready = readiness === "ready";
  const eligible = tracked.filter((t) => !t.pending).map((t) => t.keyword);
  const seeds = normalizeKeywords([...data.queries, ...queries]);
  const receipt =
    panel?.kind === "receipt" && receipts.find((item) => item.id === panel.id);
  const missing = metrics
    .filter((item) => item.difficulty === null)
    .map((item) => item.keyword);
  const snapshots = receipts.filter(
    (item) =>
      item.status === "complete" &&
      ["snapshot", "live"].includes(item.input.operation),
  );
  const active = receipts.filter((r) =>
    ["queued", "running", "pending", "uncertain"].includes(r.status),
  );
  const request: OpenRequest = (operation, keywords) =>
    open({ kind: "research", operation, keywords });
  const select = (keyword: string) => open({ kind: "keyword", keyword });
  const inspect = (item: KeywordReceipt) =>
    open({ kind: "receipt", id: item.id });
  const actions: Actions = {
    path,
    data,
    close: () => open(null),
    updated(message, tab, quote) {
      const cached =
        quote?.cached && quote.receiptIds.length === 1
          ? receipts.find((item) => item.id === quote.receiptIds[0])
          : null;
      notify(message);
      setView(tab);
      open(cached ? { kind: "receipt", id: cached.id } : null);
      refresh();
    },
  };
  return (
    <>
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2 max-sm:w-full max-sm:justify-between">
            <MarketPicker
              country={country}
              language={language}
              onChange={changeMarket}
            />
            <Button
              variant="ghost"
              size="icon"
              aria-label="Refresh keywords"
              onClick={refresh}
            >
              <RefreshCw />
            </Button>
          </div>
          {canManage && (
            <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:[&_button]:flex-1 max-sm:[&_button]:px-1 max-sm:[&_button]:text-xs max-sm:[&_svg]:hidden">
              <Button
                variant="outline"
                onClick={() => open({ kind: "schedule" })}
              >
                <CalendarClock />
                Schedule {schedule.enabled ? "on" : "off"}
              </Button>
              <Button variant="outline" onClick={() => request("track", [])}>
                <Plus />
                Track keywords
              </Button>
              <Button
                onClick={() =>
                  request(
                    ready || canReviewSaved(data) ? "overview" : "autocomplete",
                    seeds.slice(0, 1),
                  )
                }
              >
                <Search />
                Research
              </Button>
            </div>
          )}
        </div>
        <Provider path={path} base={base} data={data} refresh={refresh} />
        {notice && (
          <p role="status" className="text-sm">
            {notice}
          </p>
        )}
      </div>
      <RankingSummary tracked={tracked} />
      <Tabs
        value={view}
        onValueChange={(v) => {
          setView(v);
          notify("");
        }}
        className="min-w-0 gap-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList variant="line" className="max-sm:w-full">
            {views.map((key) => (
              <TabsTrigger
                className="max-sm:px-1 max-sm:text-xs"
                value={key}
                key={key}
              >
                {key}
                {key === "Activity" &&
                  active.length > 0 &&
                  " (" + active.length + ")"}
              </TabsTrigger>
            ))}
          </TabsList>
          <span className="wrap-anywhere text-xs text-muted-foreground">
            {data.domain && data.domain + " · "}
            {data.costMicros !== data.projectCostMicros && (
              <>{usd(data.costMicros)} shown · </>
            )}
            {usd(data.projectCostMicros)} project total
          </span>
        </div>
        <TabsContent
          value="Rankings"
          className="grid min-w-0 grid-cols-1 gap-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2>Keyword rankings</h2>
            {canManage && eligible.length > 0 && (
              <Button
                variant="outline"
                disabled={!ready}
                onClick={() =>
                  request("rank", eligible.length <= 100 ? eligible : [])
                }
              >
                Check rankings
              </Button>
            )}
          </div>
          <KeywordsTable data={data} research={false} select={select} />
          {!tracked.length && canManage && seeds.length > 0 && (
            <Card className="gap-3 px-4">
              <h3>Start with your Search Console queries</h3>
              <div className="flex flex-wrap gap-2">
                {seeds.slice(0, 6).map((term) => (
                  <Button
                    key={term}
                    variant="outline"
                    size="sm"
                    className="h-auto max-w-full py-1 text-left whitespace-normal"
                    onClick={() => request("track", [term])}
                  >
                    <Plus />
                    {term}
                  </Button>
                ))}
              </div>
            </Card>
          )}
        </TabsContent>
        <TabsContent
          value="Research"
          className="grid min-w-0 grid-cols-1 gap-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2>Keyword metrics</h2>
            {canManage && missing.length > 0 && (
              <Button
                variant="outline"
                disabled={!ready && !canReviewSaved(data)}
                onClick={() => request("difficulty", missing.slice(0, 1000))}
              >
                Find missing difficulty
              </Button>
            )}
          </div>
          <KeywordsTable data={data} research select={select} />
          {snapshots.length > 0 && (
            <div>
              <h3>Search results</h3>
              <Receipts rows={snapshots} select={inspect} />
            </div>
          )}
        </TabsContent>
        <TabsContent value="Domain">
          <Domain data={data} request={request} />
        </TabsContent>
        <TabsContent value="Activity">
          <h2 className="mb-3">Provider activity</h2>
          <Receipts rows={receipts} select={inspect} />
        </TabsContent>
      </Tabs>
      {panel?.kind === "research" && (
        <Research
          {...actions}
          operation={panel.operation}
          keywords={panel.keywords}
          queries={queries}
        />
      )}
      {panel?.kind === "schedule" && <Schedule {...actions} />}
      {panel?.kind === "keyword" && (
        <KeywordDetail {...actions} keyword={panel.keyword} request={request} />
      )}
      {receipt && <Receipt {...actions} receipt={receipt} select={select} />}
    </>
  );
}

export default function Keywords(props: Props) {
  const params = useSearchParams();
  const [refreshId, update] = useState(0);
  const [result, setResult] = useState<{
    path: string;
    data: KeywordDashboard | null;
    stale: boolean;
  }>();
  const selected = keywordCountry.safeParse(params.get("keywordCountry"));
  const language =
    selected.success &&
    keywordLanguage(selected.data, params.get("keywordLanguage"));
  const invalid =
    (params.has("keywordCountry") || params.has("keywordLanguage")) &&
    !language;
  const endpoint =
    selected.success && language
      ? props.path +
        "?" +
        new URLSearchParams({ country: selected.data, language })
      : props.path;
  const changeMarket = (market: Market | null) => {
    const url = new URL(window.location.href);
    if (market) {
      url.searchParams.set("keywordCountry", market.country);
      url.searchParams.set("keywordLanguage", market.language);
    } else {
      url.searchParams.delete("keywordCountry");
      url.searchParams.delete("keywordLanguage");
    }
    window.history.replaceState(null, "", url);
  };
  const refresh = () => update((n) => n + 1);
  useEffect(() => {
    if (invalid) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const response = await fetch(endpoint, {
          cache: "no-store",
          redirect: "error",
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if ([401, 403, 404].includes(response.status)) {
          setResult({ path: endpoint, data: null, stale: false });
          return;
        }
        if (!response.ok) throw new Error();
        const data: KeywordDashboard = await response.json();
        if (controller.signal.aborted) return;
        setResult({ path: endpoint, data, stale: false });
        if (
          data.receipts.some((r) =>
            ["queued", "running", "pending"].includes(r.status),
          )
        )
          timer = setTimeout(load, 7000);
      } catch {
        if (controller.signal.aborted) return;
        setResult((prior) => ({
          path: endpoint,
          data: prior?.path === endpoint ? prior.data : null,
          stale: true,
        }));
        timer = setTimeout(load, 15000);
      }
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [endpoint, invalid, refreshId]);
  if (invalid)
    return (
      <p role="alert">
        Unsupported keyword country and language.{" "}
        <Button variant="link" onClick={() => changeMarket(null)}>
          Use project market
        </Button>
      </p>
    );
  if (result?.path !== endpoint)
    return (
      <Skeleton className="h-36" role="status" aria-label="Loading keywords" />
    );
  if (!result.data)
    return (
      <p role="alert">
        Unable to load keyword data.{" "}
        <Button variant="link" onClick={refresh}>
          Try again
        </Button>
      </p>
    );
  return (
    <>
      {result.stale && (
        <p role="alert">
          Showing saved data. Refresh failed and will retry shortly.
        </p>
      )}
      <Workspace
        key={endpoint}
        {...props}
        data={result.data}
        changeMarket={changeMarket}
        refresh={refresh}
      />
    </>
  );
}
