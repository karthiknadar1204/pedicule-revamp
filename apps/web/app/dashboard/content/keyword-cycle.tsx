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
              ? "Find buyer searches, measure demand and add briefs to the queue. This run ends before writing or publishing."
              : "Keep AI analysis on and refresh research every 4–7 days. After two cycles without new briefs, the next check runs in 28 days."}
          </p>
          <p className="text-xs text-muted-foreground">
            Your AI models and DataForSEO
            {connection && " " + connection.masked} charge for usage. Each cycle
            has up to 3 rounds, with up to 30 seed phrases and 6 tracked
            rankings per round.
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
        {round > 0 && " · Round " + round}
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
          ["Qualified", research.qualified],
          ["Skipped phrases", research.exhausted],
          ["Briefs added", research.added],
        ].map(([label, count]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-xl font-medium tabular-nums">{count}</dd>
          </div>
        ))}
      </dl>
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
