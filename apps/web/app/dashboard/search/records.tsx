"use client";
import css from "./readings.module.css";

import { useState } from "react";
import {
  searchArticleReport,
  type SearchDashboard,
  type SearchFilters,
  type SearchRank,
  type SearchIntelligence,
  type SearchArticleReport,
} from "@repo/contracts";
import { ArrowUpRight, ChevronRight, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  DetailSheet,
  DetailContent,
  DetailHeader,
  DetailBody,
} from "@/components/ui/detail-sheet";
import { SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Indexing } from "./indexing";
import {
  amount,
  dateLabel,
  rate,
  Plot,
  DailyTable,
  Summary,
  livePath,
  useLive,
} from "./performance";

type Row =
  | SearchIntelligence["queries"][number]
  | SearchIntelligence["pairs"][number]
  | SearchIntelligence["pages"][number];
type Choice = { row: Row } | { article: string } | { rank: SearchRank };

function Address({ page }: { page: string }) {
  const url = URL.parse(page);
  return url && ["http:", "https:"].includes(url.protocol) ? (
    <a
      href={url.href}
      target="_blank"
      rel="noreferrer"
      className="text-sm break-all text-muted-foreground hover:underline"
    >
      {page} <ArrowUpRight className="inline size-3" />
    </a>
  ) : (
    <span>{page}</span>
  );
}
function Trend({ value }: { value: number | null }) {
  if (value === null) return <>—</>;
  return (
    <span
      className={
        value > 0
          ? "text-emerald-600 dark:text-emerald-400"
          : value < 0
            ? "text-amber-600 dark:text-amber-400"
            : ""
      }
    >
      {value > 0 ? "+" : ""}
      {amount(value)}
    </span>
  );
}
function Rows({
  items,
  label,
  choose,
  compare,
}: {
  items: Row[];
  label: string;
  choose: (c: Choice) => void;
  compare: boolean;
}) {
  const [query, setQuery] = useState("");
  const filtered = items.filter((v) =>
    (("query" in v ? v.query : "") + " " + ("page" in v ? v.page : ""))
      .toLowerCase()
      .includes(query.toLowerCase().trim()),
  );
  if (!items.length)
    return (
      <p className="py-5 text-sm text-muted-foreground">
        Google returned no {label.toLowerCase()} rows for this selection.
      </p>
    );
  return (
    <div className="grid min-w-0 gap-4">
      <div className="flex items-center gap-4">
        <div className="relative w-full max-w-sm">
          <Search className="absolute top-2.5 left-3 size-4 text-muted-foreground" />
          <Input
            className="pl-9"
            aria-label={"Filter " + label}
            placeholder={"Filter by " + label.toLowerCase()}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <span className="ml-auto text-xs whitespace-nowrap text-muted-foreground">
          {filtered.length} results
        </span>
      </div>
      <Table className={css.readings + " text-right tabular-nums"}>
        <TableHeader>
          <TableRow>
            {[label, "Clicks", "Impressions", "CTR", "Position", "Change"].map(
              (v, i) => (
                <TableHead key={v} className={i ? "text-right" : "text-left"}>
                  {v}
                </TableHead>
              ),
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {filtered.map((item) => {
            const page = "page" in item ? item.page : "",
              phrase = "query" in item ? item.query : "";
            const { current: m, previous: p } = item;
            return (
              <TableRow key={JSON.stringify([page, phrase])}>
                <TableCell className="w-full text-left">
                  <button
                    type="button"
                    className="group flex w-full cursor-pointer items-center justify-between gap-2 py-1 text-left hover:underline"
                    onClick={() => choose({ row: item })}
                  >
                    <span className="grid md:max-w-[min(32rem,56vw)] gap-1 whitespace-normal wrap-anywhere">
                      {phrase || page}
                      {page && phrase && (
                        <span className="text-xs text-muted-foreground">
                          {page}
                        </span>
                      )}
                    </span>
                    <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                  </button>
                </TableCell>
                <TableCell data-label="Clicks">{amount(m.clicks)}</TableCell>
                <TableCell data-label="Impr.">
                  {amount(m.impressions)}
                </TableCell>
                <TableCell data-label="CTR">{rate(m.ctr)}</TableCell>
                <TableCell data-label="Position">
                  {amount(m.position)}
                </TableCell>
                <TableCell data-label="Change">
                  <Trend
                    value={
                      compare && p?.position != null && m.position !== null
                        ? p.position - m.position
                        : null
                    }
                  />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <p className="text-xs text-muted-foreground">
        Positive change means a higher position. Google may withhold queries for
        privacy.
      </p>
    </div>
  );
}
function Ranks({
  ranks,
  choose,
}: {
  ranks: SearchRank[];
  choose: (c: Choice) => void;
}) {
  return (
    <div className="grid gap-3 text-sm">
      <p className="text-muted-foreground">
        Google Search Console positions for tracked topics and article queries.
        Missing days keep the last observation.
      </p>
      {ranks.length ? (
        <Table className={css.readings}>
          <TableHeader>
            <TableRow>
              {[
                "Query",
                "Position",
                "7d change",
                "30d change",
                "Last seen",
              ].map((v) => (
                <TableHead key={v}>{v}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {ranks.map((rank) => (
              <TableRow key={rank.query}>
                <TableCell>
                  <button
                    type="button"
                    className="cursor-pointer text-left whitespace-normal hover:underline"
                    onClick={() => choose({ rank })}
                  >
                    {rank.query}
                  </button>
                </TableCell>
                <TableCell data-label="Position">
                  {amount(rank.current)}
                </TableCell>
                <TableCell data-label="7 days">
                  <Trend value={rank.change} />
                </TableCell>
                <TableCell data-label="30 days">
                  <Trend value={rank.change30} />
                </TableCell>
                <TableCell data-label="Last seen">
                  {rank.lastSeen ?? "No readings"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <p>
          No tracked topics or article queries yet. Open a query to see its
          daily position.
        </p>
      )}
    </div>
  );
}

function ArticleStats({ stats }: { stats: SearchArticleReport }) {
  return (
    <>
      <p className="text-sm text-muted-foreground">
        Final data · {dateLabel(stats.from)} – {dateLabel(stats.to)} · Checked{" "}
        {dateLabel(stats.checkedAt)}
      </p>
      <Summary metrics={stats} previous={null} />
      {stats.days.length > 0 && <Plot days={stats.days} />}
      <div className="flex items-center gap-2">
        Reported queries <Badge variant="secondary">{stats.queryCount}</Badge>
      </div>
      {stats.queries.length > 0 ? (
        <Table>
          <TableHeader>
            <TableRow>
              {["Top queries", "Clicks", "Impressions", "CTR", "Position"].map(
                (v) => (
                  <TableHead key={v}>{v}</TableHead>
                ),
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {stats.queries.map((q) => (
              <TableRow key={q.query}>
                <TableCell className="whitespace-normal">{q.query}</TableCell>
                <TableCell>{q.clicks}</TableCell>
                <TableCell>{q.impressions}</TableCell>
                <TableCell>{rate(q.ctr)}</TableCell>
                <TableCell>{amount(q.position)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <p className="text-sm text-muted-foreground">
          Google returned no query breakdown for this page.
        </p>
      )}
      {stats.unattributed > 0 && (
        <p>
          {stats.unattributed} clicks have no matching query in this report.
        </p>
      )}
      {stats.days.length > 0 && (
        <>
          <h3>Daily progress</h3>
          <DailyTable days={stats.days} />
        </>
      )}
    </>
  );
}
function Article({
  endpoint,
  stored,
}: {
  endpoint: string;
  stored: Row | undefined;
}) {
  const result = useLive(endpoint, searchArticleReport);
  if (result === undefined)
    return <p role="status">Reading this page from Search Console…</p>;
  if (result === null)
    return (
      <>
        <p role="alert">
          Live article data is unavailable. Check that this URL belongs to the
          connected site and that Google access is still active.
        </p>
        {stored && (
          <>
            <h3>Saved page history</h3>
            <DailyTable days={stored.history} />
          </>
        )}
      </>
    );
  return <ArticleStats stats={result} />;
}

function Details({
  choice,
  data,
  path,
  filters,
  choose,
}: {
  choice: Choice;
  data: SearchDashboard;
  path: string;
  filters: SearchFilters;
  choose: (c: Choice) => void;
}) {
  const r = data.report;
  const row = "row" in choice ? choice.row : null;
  const rank = "rank" in choice ? choice.rank : null;
  const article = "article" in choice ? choice.article : null;
  const page = article ?? (row && "page" in row ? row.page : null);
  const title = article
    ? "Article performance"
    : (rank?.query ?? (row && "query" in row ? row.query : "Page performance"));
  const history =
    row?.history.filter((d) => d.date >= r.from && d.date <= r.to) ?? [];
  const pageData = r.pages.find((p) => p.page === page);
  return (
    <DetailContent>
      <DetailHeader>
        <SheetTitle>{title}</SheetTitle>
        <SheetDescription>
          {article
            ? "Search Console · Since publication when known, up to 480 days"
            : rank
              ? "Tracked position · Search Console"
              : dateLabel(r.from) +
                " – " +
                dateLabel(r.to) +
                " · Google web search"}
        </SheetDescription>
        {page && <Address page={page} />}
      </DetailHeader>
      <DetailBody>
        {article && (
          <Article
            key={article}
            endpoint={livePath(path, filters, article)}
            stored={pageData}
          />
        )}
        {rank &&
          (rank.history.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Position</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rank.history
                  .slice()
                  .reverse()
                  .map((d) => (
                    <TableRow key={d.date}>
                      <TableCell>{dateLabel(d.date)}</TableCell>
                      <TableCell>{d.position}</TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          ) : (
            <p>No observed positions.</p>
          ))}
        {row && (
          <>
            <Summary
              metrics={row.current}
              previous={r.comparable ? row.previous : null}
            />
            {page && data.manage && URL.parse(page)?.pathname !== "/" && (
              <Button
                variant="outline"
                onClick={() => choose({ article: page })}
              >
                Check article performance
              </Button>
            )}
            <h3>Reported days</h3>
            <DailyTable days={history} />
          </>
        )}
      </DetailBody>
    </DetailContent>
  );
}
export function Records({
  data,
  path,
  settings,
  filters,
}: {
  data: SearchDashboard;
  path: string;
  settings: string;
  filters: SearchFilters;
}) {
  const [choice, choose] = useState<Choice | null>(null);
  const r = data.report;
  return (
    <div className="grid min-w-0 gap-4">
      <Tabs defaultValue="Queries" className="min-w-0 gap-5">
        <div className="max-w-full overflow-x-auto">
          <TabsList
            variant="line"
            className="max-sm:grid max-sm:h-auto max-sm:w-full max-sm:grid-cols-3 max-sm:gap-y-3 max-sm:pb-2"
          >
            {[
              "Queries",
              "Pages",
              "Query pairs",
              "Rankings",
              "Articles",
              "Indexing",
            ].map((t) => (
              <TabsTrigger
                className="scroll-mt-28 max-sm:min-h-9 max-sm:px-0 max-sm:text-xs"
                key={t}
                value={t}
              >
                {t}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <TabsContent value="Queries">
          <Rows
            items={r.queries}
            label="Query"
            choose={choose}
            compare={r.comparable}
          />
        </TabsContent>
        <TabsContent value="Pages">
          <Rows
            items={r.pages}
            label="Page"
            choose={choose}
            compare={r.comparable}
          />
          {r.unattributed > 0 && (
            <p>{r.unattributed} clicks outside the visible pages.</p>
          )}
        </TabsContent>
        <TabsContent value="Query pairs">
          <Rows
            items={r.pairs}
            label="Query and page"
            choose={choose}
            compare={r.comparable}
          />
        </TabsContent>
        <TabsContent value="Rankings">
          <Ranks ranks={r.ranks} choose={choose} />
        </TabsContent>
        <TabsContent value="Articles" className="grid min-w-0 gap-4">
          {data.manage && (
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const page = String(new FormData(e.currentTarget).get("page"));
                choose({ article: page });
              }}
            >
              <Input
                className="min-w-48 flex-1"
                type="url"
                name="page"
                required
                maxLength={2048}
                placeholder="Article URL on this site"
                aria-label="Article URL"
              />
              <Button type="submit">Check article</Button>
            </form>
          )}
          {!data.articles.length && (
            <p className="text-sm text-muted-foreground">
              No articles found in the live site scan.
            </p>
          )}
          {data.articles.map((a) => (
            <div
              className="flex flex-wrap items-center justify-between gap-3 border-b pb-4"
              key={a.page}
            >
              <div className="grid min-w-0 flex-1 gap-1">
                <span className="font-medium">{a.title ?? a.page}</span>
                <Address page={a.page} />
                <span className="text-xs text-muted-foreground">
                  {a.publishedAt
                    ? "Published " + dateLabel(a.publishedAt)
                    : "Publication date unavailable"}
                </span>
              </div>
              {data.manage && (
                <Button
                  variant="outline"
                  onClick={() => choose({ article: a.page })}
                >
                  View performance
                </Button>
              )}
            </div>
          ))}
        </TabsContent>
        <TabsContent value="Indexing">
          <Indexing data={data} path={path} settings={settings} />
        </TabsContent>
      </Tabs>
      <DetailSheet
        open={!!choice}
        onOpenChange={(open) => {
          if (!open) choose(null);
        }}
      >
        {choice && (
          <Details
            choice={choice}
            data={data}
            path={path}
            filters={filters}
            choose={choose}
          />
        )}
      </DetailSheet>
    </div>
  );
}
