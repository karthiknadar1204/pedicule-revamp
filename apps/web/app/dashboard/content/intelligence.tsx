import { type AnalysisReport, type AnalysisUpdate } from "@repo/contracts";
import { ScanSearch, LoaderCircle, ArrowUpRight } from "lucide-react";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import {
  DetailSheet,
  DetailContent,
  DetailBody,
  DetailHeader,
} from "@/components/ui/detail-sheet";
import {
  SheetTitle,
  SheetTrigger,
  SheetDescription,
} from "@/components/ui/sheet";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useMutation } from "../mutation";
import { usd, time } from "../providers/format";
import { useRefresh } from "../refresh";
import { ResearchStart, ResearchResults } from "./keyword-cycle";

const phases = {
  discovery: "Finding buyer searches",
  measuring: "Measuring keywords",
  evaluating: "Reviewing opportunities",
  evidence: "Researching the selected brief",
  waiting: "Research scheduled",
  complete: "Research complete",
  blocked: "Needs attention",
};

const states = {
  queued: "Queued",
  profiling: "Reading website",
  discovery: "Evaluating topics",
  ready: "Profile and topics reviewed",
  stale: "Research out of date",
  blocked: "Needs attention",
  stopped: "Stopped",
  off: "Off",
};

function analysisStatus(data: AnalysisReport, grantId: string | null) {
  if (data.pausedReason) return "Search visibility pause";
  if (data.status === "stopped") return states.stopped;
  if (data.status === "blocked") return states.blocked;
  if (data.active && !grantId) return "Automation paused";
  if (data.status === "stale" || !data.research) return states[data.status];
  return phases[data.research.phase];
}

export function AnalysisSettings({
  data,
  scope,
  grantId,
  endpoint,
  manage,
}: {
  data: AnalysisReport;
  scope: string;
  grantId: string | null;
  endpoint: string;
  manage: boolean;
}) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const { run, pending, error } = useMutation();
  const { profile, active, calls, id, research } = data;
  const problem =
    data.status === "stopped" ? null : research?.error || data.error;
  const underway =
    active &&
    grantId &&
    research &&
    ["discovery", "measuring", "evaluating", "evidence"].includes(
      research.phase,
    );
  const status = analysisStatus(data, grantId);
  const spent = calls.reduce((sum, c) => sum + c.spentMicros, 0);
  const used = calls.filter((call) => call.status !== "rejected").length;
  const held = calls.reduce((sum, c) => sum + c.reservedMicros, 0);
  useRefresh(
    active &&
      (open ||
        underway ||
        held > 0 ||
        ["queued", "profiling", "discovery"].includes(data.status)),
    open ? 5000 : 12000,
  );
  function update(body: AnalysisUpdate) {
    run(async (send) => {
      await send(endpoint + "/intelligence", "POST", body, {
        CONNECTION_UNAVAILABLE:
          "Verify the selected AI models and DataForSEO account in Connections.",
        QUOTE_CHANGED:
          "The selected account changed. Refresh to review the current connection.",
        RESEARCH_UNCERTAIN:
          "Check the DataForSEO receipts in Keyword results before starting a new run.",
        QUEUE_CHANGED:
          "Check for active research, writing or publishing jobs before starting another run.",
        SETUP_INCOMPLETE: "Check the project connections and model access.",
      });
      router.refresh();
    });
  }
  return (
    <DetailSheet open={open} onOpenChange={setOpen}>
      <SheetTrigger render={<Button variant="outline" size="sm" />}>
        <ScanSearch /> AI analysis{" "}
        {active && (
          <span
            aria-label={status}
            className={
              problem
                ? "size-1.5 rounded-full bg-chart-4"
                : "size-1.5 rounded-full bg-chart-3"
            }
          />
        )}
      </SheetTrigger>
      <DetailContent className="data-[side=right]:sm:max-w-xl">
        <DetailHeader>
          <SheetTitle>AI analysis</SheetTitle>
          <SheetDescription>
            Review your business profile, discover keywords and prioritize
            topics for your content queue.
          </SheetDescription>
        </DetailHeader>
        <DetailBody className="text-[13px]">
          <Card className="gap-3 p-4" size="sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Badge variant="secondary" role="status">
                {underway && !problem && (
                  <LoaderCircle className="motion-safe:animate-spin" />
                )}
                {status}
              </Badge>
              {id && (
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums text-muted-foreground">
                  <span>
                    AI estimate {usd(spent)} · {used}{" "}
                    {used === 1 ? "request" : "requests"}
                  </span>
                  {research && (
                    <span>DataForSEO {usd(research.spentMicros)} recorded</span>
                  )}
                </div>
              )}
            </div>
            {held > 0 && (
              <p className="text-xs text-muted-foreground">
                Pending AI estimate {usd(held)} · Awaiting provider confirmation
              </p>
            )}
            {data.pausedReason && (
              <div className="grid gap-2">
                <p role="alert" className="text-chart-4">
                  {data.pausedReason}
                </p>
                {manage && grantId && (
                  <Button
                    variant="outline"
                    disabled={pending}
                    onClick={() => update({ op: "resume", grantId })}
                  >
                    Resume after review
                  </Button>
                )}
              </div>
            )}
            {problem && (
              <p role="alert" className="text-chart-4">
                {problem}
              </p>
            )}
            {research && (
              <ResearchResults
                research={research}
                active={active && !!grantId}
                scope={scope}
              />
            )}
            {data.models.length > 0 && (
              <p className="text-xs text-muted-foreground">
                {data.models.join(" / ")}
              </p>
            )}
            {active && id && (
              <>
                {!research && grantId && (
                  <p className="text-muted-foreground">
                    Analysis uses the selected models until you stop it.
                  </p>
                )}
                {manage && (
                  <Button
                    variant="outline"
                    disabled={pending}
                    onClick={() => update({ op: "stop", requestId: id })}
                  >
                    {research ? "Stop research" : "Stop analysis"}
                  </Button>
                )}
              </>
            )}
            {!grantId && manage && (
              <p className="text-muted-foreground">
                Enable automation in the queue to run analysis.
              </p>
            )}
            {!active && manage && grantId && !data.pausedReason && (
              <ResearchStart
                data={data}
                grantId={grantId}
                scope={scope}
                pending={pending}
                update={update}
              />
            )}
            {error && <p role="alert">{error}</p>}
          </Card>
          <Tabs defaultValue="profile">
            <TabsList>
              <TabsTrigger value="profile">Business profile</TabsTrigger>
              <TabsTrigger value="history">
                AI requests ({calls.length})
              </TabsTrigger>
            </TabsList>
            <TabsContent value="profile" className="mt-4 grid gap-4">
              {profile ? (
                <>
                  <h3 className="text-base font-medium">
                    {profile.positioning}
                  </h3>
                  <p>{profile.voice}</p>
                  <div className="flex flex-wrap gap-1">
                    {profile.topics.map((t) => (
                      <Badge key={t} variant="secondary">
                        {t}
                      </Badge>
                    ))}
                  </div>
                  <h3>Verified passages · {profile.facts.length}</h3>
                  {profile.facts.map((f, i) => (
                    <div className="grid gap-1.5 border-t pt-3" key={i}>
                      <span className="text-xs text-muted-foreground capitalize">
                        {f.kind}
                      </span>
                      <p className="font-medium">{f.value}</p>
                      <blockquote className="border-l-2 pl-3 text-muted-foreground">
                        {f.quote}
                      </blockquote>
                      <a
                        href={f.source}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-fit text-xs text-primary hover:underline"
                      >
                        {new URL(f.source).pathname}{" "}
                        <ArrowUpRight className="inline size-3" />
                      </a>
                    </div>
                  ))}
                </>
              ) : (
                <p className="text-muted-foreground">
                  The profile will appear here once the first website passages
                  are verified.
                </p>
              )}
            </TabsContent>
            <TabsContent value="history" className="mt-3 divide-y">
              {!calls.length && (
                <p className="text-muted-foreground">No requests yet.</p>
              )}
              {calls.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between gap-3 py-3"
                >
                  <div>
                    <div className="capitalize">
                      {c.stage.replaceAll("_", " ")}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {time(c.createdAt)} · {c.status}
                      {c.model && (
                        <>
                          {" "}
                          · {[c.supplier, c.model].filter(Boolean).join(" · ")}
                        </>
                      )}
                    </p>
                  </div>
                  <span className="tabular-nums">
                    {c.reservedMicros
                      ? usd(c.reservedMicros) + " estimated"
                      : usd(c.spentMicros) + " estimated"}
                  </span>
                </div>
              ))}
            </TabsContent>
          </Tabs>
        </DetailBody>
      </DetailContent>
    </DetailSheet>
  );
}
