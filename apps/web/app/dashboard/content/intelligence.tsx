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

const states = {
  queued: "Queued",
  profiling: "Reading website",
  discovery: "Evaluating topics",
  ready: "Profile and topics reviewed",
  blocked: "Needs attention",
  stopped: "Stopped",
  off: "Off",
};

export function AnalysisSettings({
  data,
  grantId,
  endpoint,
  manage,
}: {
  data: AnalysisReport;
  grantId: string;
  endpoint: string;
  manage: boolean;
}) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const { run, pending, error } = useMutation();
  const { profile, active, calls, id } = data;
  const spent = calls.reduce((sum, c) => sum + c.spentMicros, 0);
  const used = calls.filter((call) => call.status !== "rejected").length;
  const held = calls.reduce((sum, c) => sum + c.reservedMicros, 0);
  useRefresh(
    active && (held > 0 || open || !["ready", "blocked"].includes(data.status)),
    open ? 5000 : 12000,
  );
  function update(body: AnalysisUpdate) {
    run(async (send) => {
      await send(endpoint + "/intelligence", "POST", body, {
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
            aria-label={states[data.status]}
            className="size-1.5 rounded-full bg-chart-3"
          />
        )}
      </SheetTrigger>
      <DetailContent className="data-[side=right]:sm:max-w-xl">
        <DetailHeader>
          <SheetTitle>AI analysis</SheetTitle>
          <SheetDescription>
            Review the business, prioritize topics and check drafts against
            their sources.
          </SheetDescription>
        </DetailHeader>
        <DetailBody className="text-[13px]">
          <Card className="gap-3 p-4" size="sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Badge variant="secondary">{states[data.status]}</Badge>
              <span className="text-muted-foreground">
                {data.models.join(" / ")}
              </span>
            </div>
            {id && (
              <>
                <div className="flex items-baseline gap-2 tabular-nums">
                  <strong className="text-xl">{usd(spent)}</strong>
                  <span className="text-muted-foreground">
                    · {used} requests
                  </span>
                </div>
                {held > 0 && <span>Awaiting provider confirmation</span>}
              </>
            )}
            {data.error && (
              <p role="alert" className="text-chart-4">
                {data.error}
              </p>
            )}
            {active && id && (
              <>
                <p className="text-muted-foreground">
                  Analysis uses the selected models until you stop it.
                </p>
                {manage && (
                  <Button
                    variant="outline"
                    disabled={pending}
                    onClick={() => update({ op: "stop", requestId: id })}
                  >
                    Stop analysis
                  </Button>
                )}
              </>
            )}
            {!active &&
              manage &&
              (data.available ? (
                <>
                  <p className="text-muted-foreground">
                    Use the selected models for website analysis, topic
                    discovery, research, article planning and draft checks.
                  </p>
                  <Button
                    disabled={pending}
                    onClick={() =>
                      update({
                        op: "start",
                        grantId,
                        requestId: crypto.randomUUID(),
                      })
                    }
                  >
                    {pending && <LoaderCircle className="animate-spin" />} Start
                    analysis
                  </Button>
                </>
              ) : (
                <p>Verify model access in Connections to start analysis.</p>
              ))}
            {error && <p role="alert">{error}</p>}
          </Card>
          <Tabs defaultValue="profile">
            <TabsList>
              <TabsTrigger value="profile">Business profile</TabsTrigger>
              <TabsTrigger value="history">
                Requests ({calls.length})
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
                      : usd(c.spentMicros)}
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
