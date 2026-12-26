import {
  firstPage,
  difficultyBand,
  type KeywordDashboard,
  type KeywordMetric,
  type KeywordHistory,
  type TrackedKeyword,
} from "@repo/contracts";
import { ArrowDown, ArrowUp, ChevronRight, Search } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableCell,
  TableBody,
} from "@/components/ui/table";
import { Modal } from "../../modal";
import { useMutation } from "../../mutation";
import { time } from "../../providers/format";
import { amount, rate } from "../performance";
import css from "../readings.module.css";
import { marketName } from "./market";
import { errors, SourceLink, type Actions, type OpenRequest } from "./shared";

function Position({ rank }: { rank: TrackedKeyword }) {
  if (!rank.checkedAt)
    return <span className="text-muted-foreground">Not checked</span>;
  return <span title={time(rank.checkedAt)}>{rank.position ?? ">100"}</span>;
}

function Change({ value }: { value: number | null }) {
  if (value == null) return <>—</>;
  if (value === 0) return <>0</>;
  const Icon = value > 0 ? ArrowUp : ArrowDown;
  return (
    <span
      className={
        value > 0
          ? "text-emerald-600 dark:text-emerald-400"
          : "text-amber-600 dark:text-amber-400"
      }
    >
      <Icon className="inline size-3.5" />
      <span className="sr-only">{value > 0 ? "Improved" : "Declined"} by </span>
      {Math.abs(value)}
    </span>
  );
}

function RankTrend({ series }: { series: KeywordHistory[] }) {
  const last = series.at(-1);
  if (!last) return <>—</>;
  const since = Date.parse(last.checkedAt) - 30 * 86400000;
  const points = series.filter((item) => Date.parse(item.checkedAt) >= since);
  const seen = points.flatMap((item) => item.position ?? []);
  if (seen.length < 2) return <>—</>;
  const best = Math.min(...seen),
    range = Math.max(...seen) - best;
  return (
    <svg
      className="inline h-6 w-24 text-primary"
      viewBox="0 0 100 24"
      aria-hidden
    >
      <polyline
        stroke="currentColor"
        fill="none"
        strokeWidth={1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points
          .flatMap(({ position }, i) =>
            position === null
              ? []
              : [
                  1 +
                    (98 * i) / (points.length - 1) +
                    "," +
                    (range ? 2 + (20 * (position - best)) / range : 12),
                ],
          )
          .join(" ")}
      />
    </svg>
  );
}

export function RankingSummary({ tracked }: { tracked: TrackedKeyword[] }) {
  const positions = tracked.flatMap((rank) => rank.position ?? []);
  const checked = tracked.filter((rank) => rank.checkedAt).length;
  const average = positions.length
    ? (positions.reduce((total, n) => total + n, 0) / positions.length).toFixed(
        1,
      )
    : "—";
  const gains = tracked.filter((rank) => (rank.change7 ?? 0) > 0).length;
  const losses = tracked.filter((rank) => (rank.change7 ?? 0) < 0).length;
  return (
    <Card className="grid grid-cols-2 gap-x-4 gap-y-5 px-5 py-5 tabular-nums md:grid-cols-4">
      {[
        [
          "Keywords tracked",
          amount(tracked.length),
          amount(checked) +
            " checked · " +
            amount(tracked.length - checked) +
            " unchecked",
        ],
        [
          "In the top 10",
          amount(positions.filter(firstPage).length),
          amount(positions.length) + " in the top 100",
        ],
        ["Average position", average, "Across ranking keywords"],
        ["Moved up this week", amount(gains), amount(losses) + " moved down"],
      ].map(([label, value, detail]) => (
        <div key={label} className="grid content-start gap-1">
          <span className="text-xs text-muted-foreground">{label}</span>
          <strong className="text-2xl font-medium tracking-tight">
            {value}
          </strong>
          <span className="text-xs text-muted-foreground">{detail}</span>
        </div>
      ))}
    </Card>
  );
}

export function KeywordsTable({
  data,
  research,
  select,
}: {
  data: KeywordDashboard;
  research: boolean;
  select: (keyword: string) => void;
}) {
  const [filter, setFilter] = useState("");
  const [limit, show] = useState(50);
  const metrics = new Map(data.metrics.map((item) => [item.keyword, item]));
  const ranks = new Map(data.tracked.map((item) => [item.keyword, item]));
  const records = research ? data.metrics : data.tracked;
  const filtered = records.filter((item) =>
    item.keyword.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const columns = research
    ? ["CPC", "Competition", "Intent"]
    : ["Position", "7d", "30d"];
  if (!records.length)
    return (
      <p className="py-3 text-sm text-muted-foreground">
        {research
          ? "No keyword measurements in this market yet."
          : "No keywords tracked in this market."}
      </p>
    );
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3">
      <div className="flex items-center gap-3">
        <div className="relative min-w-0 flex-1 max-w-sm">
          <Search className="absolute left-3 top-2 size-4 text-muted-foreground" />
          <Input
            aria-label="Filter keywords"
            className="pl-9"
            placeholder="Filter keywords"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              show(50);
            }}
          />
        </div>
        <span className="ml-auto text-xs text-muted-foreground">
          {amount(filtered.length)} results
        </span>
      </div>
      <Table
        aria-label={research ? "Keyword metrics" : "Tracked keywords"}
        className={css.readings + " text-right tabular-nums"}
      >
        <TableHeader>
          <TableRow>
            <TableHead>Keyword</TableHead>
            {["Volume", "Difficulty", ...columns].map((title) => (
              <TableHead key={title} className="text-right">
                {title}
              </TableHead>
            ))}
            {!research && (
              <TableHead className="hidden text-right lg:table-cell">
                30d trend
              </TableHead>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {filtered.slice(0, limit).map(({ keyword }) => {
            const rank = ranks.get(keyword),
              metric = metrics.get(keyword);
            return (
              <TableRow key={keyword}>
                <TableCell className="w-full text-left">
                  <Button
                    variant="ghost"
                    onClick={() => select(keyword)}
                    className="h-auto w-full justify-between px-0 text-left whitespace-normal hover:bg-transparent hover:underline"
                  >
                    <span className="grid gap-1 wrap-anywhere">
                      {keyword}
                      {rank?.reported &&
                        ((metric?.volume == null &&
                          rank.reported.volume !== undefined) ||
                          (metric?.difficulty == null &&
                            rank.reported.kd !== undefined)) && (
                          <Badge variant="outline">Includes agent data</Badge>
                        )}
                      {rank?.pending ? (
                        <Badge variant="secondary">Check pending</Badge>
                      ) : (
                        research &&
                        rank && <Badge variant="outline">Tracked</Badge>
                      )}
                    </span>
                    <ChevronRight className="text-muted-foreground" />
                  </Button>
                </TableCell>
                <TableCell data-label="Volume">
                  {amount(metric?.volume ?? rank?.reported?.volume ?? null)}
                </TableCell>
                <TableCell data-label="Difficulty">
                  {amount(metric?.difficulty ?? rank?.reported?.kd ?? null)}
                </TableCell>
                {research && metric ? (
                  <>
                    <TableCell data-label="CPC">
                      {metric.cpc == null ? "—" : "$" + amount(metric.cpc)}
                    </TableCell>
                    <TableCell data-label="Competition">
                      {rate(metric.competition)}
                    </TableCell>
                    <TableCell data-label="Intent" className="capitalize">
                      {metric.intent ?? "—"}
                    </TableCell>
                  </>
                ) : (
                  rank && (
                    <>
                      <TableCell data-label="Position">
                        <Position rank={rank} />
                      </TableCell>
                      <TableCell data-label="7 days">
                        <Change value={rank.change7} />
                      </TableCell>
                      <TableCell data-label="30 days">
                        <Change value={rank.change30} />
                      </TableCell>
                      <TableCell className="hidden lg:table-cell">
                        <RankTrend series={rank.history} />
                      </TableCell>
                    </>
                  )
                )}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {filtered.length > limit && (
        <Button variant="outline" onClick={() => show(limit + 50)}>
          Show more
        </Button>
      )}
      <p className="text-xs text-muted-foreground">
        Volume is monthly. A dash means no measurement.{" "}
        {research
          ? "Competition refers to paid ads."
          : "Lower positions are better. >100 means a confirmed miss."}
      </p>
    </div>
  );
}

export function Measurements({
  entry,
  rating,
}: {
  entry: KeywordMetric;
  rating: number | null;
}) {
  const band = difficultyBand(rating, entry.difficulty);
  return (
    <dl className="grid grid-cols-2 gap-4 border-y py-4 sm:grid-cols-3">
      {[
        ["Monthly searches", amount(entry.volume)],
        [
          "Difficulty",
          amount(entry.difficulty) + (band === "unknown" ? "" : " · " + band),
        ],
        ["Cost per click", entry.cpc === null ? "—" : "$" + amount(entry.cpc)],
        ["Ad competition", rate(entry.competition)],
        ["Intent", entry.intent ?? "—"],
        ["Detected language", entry.detectedLanguage ?? "—"],
      ].map(([key, value]) => (
        <div key={key}>
          <dt className="text-xs text-muted-foreground">{key}</dt>
          <dd className="mt-1 capitalize">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Overview({
  seen,
  references,
}: {
  seen: boolean | null;
  references: KeywordHistory["aiReferences"];
}) {
  if (seen === null) return null;
  return (
    <div className="grid gap-2">
      <h3>AI Overview</h3>
      {!seen ? (
        "No overview appeared."
      ) : references.length ? (
        <ul className="grid gap-2">
          {references.map((r, i) => (
            <li key={i}>
              <SourceLink url={r.url}>{r.title || r.domain}</SourceLink>
            </li>
          ))}
        </ul>
      ) : (
        "An overview appeared without sources."
      )}
    </div>
  );
}

function RankHistory({ tracked }: { tracked: TrackedKeyword }) {
  const [date, change] = useState<string | null>(null);
  const selected =
    tracked.history.find((item) => item.checkedAt === date) ??
    tracked.history.at(-1);
  if (!selected) return <p>No confirmed rank checks yet.</p>;
  return (
    <>
      <h3>Rank history</h3>
      <Table className="tabular-nums">
        <TableHeader>
          <TableRow>
            {["Checked", "Depth", "Position", "AI Overview"].map((label) => (
              <TableHead key={label}>{label}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {tracked.history
            .slice()
            .reverse()
            .map((check) => (
              <TableRow
                key={check.checkedAt}
                data-state={selected === check ? "selected" : undefined}
              >
                <TableCell>
                  <Button
                    variant="link"
                    size="sm"
                    className="px-0"
                    onClick={() => change(check.checkedAt)}
                  >
                    {time(check.checkedAt)}
                  </Button>
                </TableCell>
                <TableCell>{check.depth}</TableCell>
                <TableCell>{check.position ?? ">100"}</TableCell>
                <TableCell>
                  {check.aiOverview === null
                    ? "—"
                    : check.aiOverview
                      ? "Yes"
                      : "No"}
                </TableCell>
              </TableRow>
            ))}
        </TableBody>
      </Table>
      <section className="grid gap-3">
        <h3>
          Top {selected.depth} · {time(selected.checkedAt)}
        </h3>
        {selected.url && (
          <SourceLink url={selected.url}>{selected.url}</SourceLink>
        )}
        {selected.competitors.length > 0 && (
          <div className="grid gap-2">
            <h3>Competitor positions</h3>
            {selected.competitors.map((r) => (
              <div
                className="flex items-center justify-between gap-2"
                key={r.domain}
              >
                <SourceLink url={r.url}>{r.domain}</SourceLink>
                <span>{r.position ?? ">" + selected.depth}</span>
              </div>
            ))}
          </div>
        )}
        <Overview
          seen={selected.aiOverview}
          references={selected.aiReferences}
        />
      </section>
    </>
  );
}

export function KeywordDetail({
  keyword,
  data,
  path,
  close,
  updated,
  request,
}: Actions & { keyword: string; request: OpenRequest }) {
  const { country, language } = data;
  const tracked = data.tracked.find((t) => t.keyword === keyword);
  const measured = data.metrics.find((t) => t.keyword === keyword);
  const { run, pending, error } = useMutation();
  function toggle() {
    run(async (send) => {
      await send(
        path + "/track",
        "POST",
        { country, language, keywords: [keyword], tracked: !tracked },
        errors,
      );
      updated(
        tracked ? "Stopped tracking this keyword." : "Keyword added.",
        "Rankings",
      );
    });
  }
  return (
    <Modal wide title={keyword} close={close} pending={pending}>
      <p className="text-sm text-muted-foreground">
        {marketName(data)} · {data.domain}
      </p>
      {tracked?.reported && (
        <section className="grid gap-2">
          <h3>Reported by your agent · {time(tracked.reported.recordedAt)}</h3>
          <p className="text-sm">
            Monthly searches {amount(tracked.reported.volume ?? null)} ·
            Difficulty {amount(tracked.reported.kd ?? null)} · CPC{" "}
            {tracked.reported.cpc === undefined
              ? "—"
              : "$" + amount(tracked.reported.cpc)}{" "}
            · Intent {tracked.reported.intent ?? "—"}
          </p>
        </section>
      )}
      {measured && (
        <>
          <h3>DataForSEO measurements</h3>
          <Measurements
            entry={measured}
            rating={data.strength[0]?.rating ?? null}
          />
        </>
      )}
      {data.canManage && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant={tracked ? "outline" : "default"}
            disabled={pending || tracked?.pending}
            onClick={() =>
              !tracked && data.schedule.enabled
                ? request("track", [keyword])
                : toggle()
            }
          >
            {tracked ? "Stop tracking" : "Track keyword"}
          </Button>
          {tracked && (
            <Button
              disabled={
                pending || tracked.pending || data.readiness !== "ready"
              }
              onClick={() => request("rank", [keyword])}
            >
              Check rank
            </Button>
          )}
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => request("overview", [keyword])}
          >
            Research keyword
          </Button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {tracked?.pending && (
        <p role="status">
          Check pending. Only confirmed results appear in history.
        </p>
      )}
      {tracked && <RankHistory tracked={tracked} />}
    </Modal>
  );
}
