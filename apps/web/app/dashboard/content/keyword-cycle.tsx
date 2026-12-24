import {
  type AnalysisReport,
  type AnalysisUpdate,
  type ResearchCycle,
} from "@repo/contracts";
import { ArrowUpRight, LoaderCircle } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { time } from "../providers/format";

const modes = [
  { value: "analysis", label: "AI analysis only" },
  { value: "saved", label: "Review saved keywords" },
  { value: "once", label: "One-time keyword research" },
  { value: "continuous", label: "Ongoing keyword research" },
] as const;

const actions = {
  analysis: "Start analysis",
  saved: "Review saved keywords",
  once: "Run research once",
  continuous: "Enable ongoing research",
};

export function ResearchStart({
  grantId,
  data,
  scope,
  pending,
  update,
}: {
  grantId: string;
  data: AnalysisReport;
  scope: string;
  pending: boolean;
  update: (body: AnalysisUpdate) => void;
}) {
  const [mode, setMode] = useState<(typeof modes)[number]["value"]>("analysis");
  const [weekly, setWeekly] = useState(String(data.articlesPerWeek ?? 3));
  const connection = data.keywordConnection;
  const keywords = mode !== "analysis";
  const needsKey = !data.available || (keywords && !connection);
  function start() {
    if (needsKey) return;
    update({
      op: "start",
      grantId,
      requestId: crypto.randomUUID(),
      ...(mode !== "analysis" &&
        connection && {
          research: {
            mode: mode === "saved" ? "once" : mode,
            ...(mode === "saved" && { savedOnly: true as const }),
            ...(mode === "continuous" && { articlesPerWeek: Number(weekly) }),
            connectionId: connection.id,
            version: connection.version,
          },
        }),
    });
  }
  return (
    <div className="grid gap-3">
      <div className="grid gap-2">
        <Label htmlFor="research-mode">Research mode</Label>
        <Select
          value={mode}
          items={modes}
          disabled={pending}
          onValueChange={(next) => next && setMode(next)}
        >
          <SelectTrigger id="research-mode" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {modes.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {mode === "continuous" && (
        <div className="grid gap-2">
          <Label htmlFor="weekly-articles">Weekly article target</Label>
          <Select
            value={weekly}
            disabled={pending}
            onValueChange={(value) => value && setWeekly(value)}
          >
            <SelectTrigger id="weekly-articles" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Array.from({ length: 7 }, (_, i) => (
                <SelectItem key={i} value={String(i + 1)}>
                  {i + 1}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            Keep up to {Math.max(6, 2 * Number(weekly))} briefs in the queue and{" "}
            {8 * Number(weekly)} ideas in total. Writing and publishing have
            separate controls.
          </p>
        </div>
      )}
      {mode === "saved" ? (
        <p className="text-muted-foreground">
          Review existing keyword and ranking results with your AI model and add
          qualifying briefs. Only AI usage is charged. This ends before writing
          or publishing.
        </p>
      ) : keywords ? (
        <>
          <p>
            {mode === "once"
              ? "Find buyer searches, measure demand and prepare one evidence-backed plan. If a topic lacks sources, try up to two more. No writing or publishing."
              : "Check inventory daily and refresh research every 4–7 days. After two empty cycles, wait 28 days for paid keyword lookups. AI can still reassess saved results."}
          </p>
          <p className="text-xs text-muted-foreground">
            Your AI models and DataForSEO
            {connection && " " + connection.masked} charge for usage. Research
            reuses saved data, then measures new terms and checks the first page
            for shortlisted searches. Web research and planning use your AI key.
          </p>
        </>
      ) : (
        <p className="text-muted-foreground">
          Use the selected models for website analysis, topic discovery, article
          planning and draft checks until you stop analysis.
        </p>
      )}
      {needsKey && (
        <div>
          {!data.available ? "Verify model access" : "Verify DataForSEO"} in{" "}
          <Link
            className="text-primary hover:underline"
            href={"/dashboard?" + scope + "&view=providers&section=connections"}
          >
            Connections
          </Link>{" "}
          to start.
        </div>
      )}
      <Button disabled={pending || needsKey} onClick={start}>
        {pending && <LoaderCircle className="motion-safe:animate-spin" />}
        {actions[mode]}
      </Button>
    </div>
  );
}

export function ResearchResults({
  research,
  scope,
  active,
}: {
  research: ResearchCycle;
  scope: string;
  active: boolean;
}) {
  const { market, nextAt, assessedAt, round, phase } = research;
  const stages = {
    overview: "Measuring demand",
    difficulty: "Checking missing difficulty scores",
    suggestions: "Finding related buyer searches",
    wider: "Exploring nearby topics",
    rank: "Checking Google’s first page",
  };
  const href = "/content?" + scope + "&country=" + encodeURIComponent(market);
  return (
    <div className="grid gap-3 border-y py-3">
      <span className="font-medium">
        {research.savedOnly
          ? "Saved keyword review"
          : research.mode === "once"
            ? "One-time research"
            : "Ongoing research"}{" "}
        · {market}
        {round > 0 && " · " + round + (round === 1 ? " batch" : " batches")}
        {active && phase === "measuring" && research.purchaseStage && (
          <span className="block text-xs font-normal text-muted-foreground">
            {stages[research.purchaseStage]}
          </span>
        )}
      </span>
      {active && phase === "measuring" && !!research.pendingRankings && (
        <p role="status" className="text-xs text-muted-foreground">
          Waiting for {research.pendingRankings} Google ranking{" "}
          {research.pendingRankings === 1 ? "result" : "results"}. You can close
          this drawer.
        </p>
      )}
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ["Measured", research.measured],
          ["Newly qualified", research.qualified],
          ["In reserve", research.backlogCount ?? "—"],
          ["Briefs added", research.added],
        ].map(([label, count]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-xl font-medium tabular-nums">{count}</dd>
          </div>
        ))}
      </dl>
      {!!research.qualifiedKeywords?.length && (
        <details className="text-xs">
          <summary className="cursor-pointer font-medium">
            Qualified searches
          </summary>
          <ul className="mt-2 grid gap-1 text-muted-foreground">
            {research.qualifiedKeywords.map((k) => (
              <li key={k}>{k}</li>
            ))}
          </ul>
        </details>
      )}
      {research.planStatus && (
        <div className="grid gap-1 rounded-lg bg-muted/50 p-3">
          <p className="font-medium">
            {
              {
                researching: "Gathering sources",
                ready: "Plan verified",
                insufficient: "More evidence needed",
                empty: "No eligible brief needs a plan",
              }[research.planStatus]
            }
          </p>
          {research.attempts?.length ? (
            <ul className="divide-y">
              {research.attempts.map((item) => (
                <li key={item.briefId} className="grid gap-1 py-2 last:pb-0">
                  <Link
                    className="inline-flex w-fit items-center gap-1 hover:underline"
                    href={href + "&view=queue&brief=" + item.briefId}
                  >
                    {item.title} <ArrowUpRight className="size-3 shrink-0" />
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    {item.pending
                      ? "Checking sources…"
                      : `${item.facts} supported ${item.facts === 1 ? "fact" : "facts"} · ${item.sources} supporting ${item.sources === 1 ? "page" : "pages"}`}
                  </p>
                  {!item.pending && item.reason && (
                    <p className="text-xs text-muted-foreground">
                      {item.reason}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <>
              {research.planTitle && <p>{research.planTitle}</p>}
              {research.plannedFacts !== undefined && (
                <p className="text-xs text-muted-foreground">
                  {research.plannedFacts} supported facts ·{" "}
                  {research.plannedSources} supporting pages
                </p>
              )}
              {research.planReason && (
                <p className="text-xs text-muted-foreground">
                  {research.planReason}
                </p>
              )}
            </>
          )}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Briefs can also come from Search Console and buyer questions. Saved
        ideas move into the queue as room opens.
      </p>
      <div className="grid gap-1 text-xs text-muted-foreground">
        <p>
          Minimum monthly searches {research.minVolume} · Maximum difficulty{" "}
          {research.maxDifficulty}
        </p>
        <p>Keyword counts include saved results from the past 30 days.</p>
        {assessedAt && (
          <p>
            {research.reviewedTopics !== undefined && (
              <>
                {research.reviewedTopics}{" "}
                {research.reviewedTopics === 1 ? "topic" : "topics"} reviewed
                ·{" "}
              </>
            )}
            {time(assessedAt)}
          </p>
        )}
        {active && nextAt && phase === "waiting" && (
          <p>Next research cycle {time(nextAt)}</p>
        )}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs font-medium">
        <Link
          className="inline-flex items-center gap-1 hover:underline"
          href={href + "&view=keywords"}
        >
          Keyword results <ArrowUpRight className="size-3" />
        </Link>
        <Link
          className="inline-flex items-center gap-1 hover:underline"
          href={href + "&view=opportunities"}
        >
          Opportunities <ArrowUpRight className="size-3" />
        </Link>
      </div>
    </div>
  );
}
