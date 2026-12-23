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
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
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
  const [amount, setAmount] = useState("0.50");
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const { run, pending, error } = useMutation();
  const { profile, active, calls, id } = data;
  const spent = calls.reduce((sum, c) => sum + c.spentMicros, 0);
  const used = calls.filter((call) => call.status !== "rejected").length;
  const exhausted = active && used >= data.limitUnits;
  const held = calls.reduce((sum, c) => sum + c.reservedMicros, 0);
  const limitMicros = Math.round(Number(amount) * 1000000);
  useRefresh(
    active && (held > 0 || (!exhausted && (open || data.status !== "ready"))),
    open ? 5000 : 12000,
  );
  function update(body: AnalysisUpdate) {
    run(async (send) => {
      await send(endpoint + "/intelligence", "POST", body, {
        BUDGET_EXCEEDED:
          "This exceeds the available project budget. Choose a lower amount.",
        SETUP_INCOMPLETE: "Check the project connections and OpenAI access.",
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
                OpenAI · GPT-5.4 mini
              </span>
            </div>
            {id && (
              <>
                <div className="flex items-baseline gap-2 tabular-nums">
                  <strong className="text-xl">{usd(spent)}</strong>
                  <span className="text-muted-foreground">
                    of {usd(data.limitMicros)} · {used} of {data.limitUnits}{" "}
                    requests
                  </span>
                </div>
                {held > 0 && (
                  <span>
                    {usd(held)} reserved for requests awaiting confirmation
                  </span>
                )}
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
                  {exhausted ? (
                    "Request limit reached."
                  ) : (
                    <>
                      Analysis runs through{" "}
                      {data.expiresAt && time(data.expiresAt)} or until the
                      limit is reached.
                    </>
                  )}{" "}
                  Stopping releases unused funds.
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
                <form
                  className="grid gap-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    update({
                      op: "start",
                      grantId,
                      requestId: crypto.randomUUID(),
                      limitMicros,
                    });
                  }}
                >
                  <Label htmlFor="analysis-limit">
                    One-time spending limit (USD)
                  </Label>
                  <Input
                    id="analysis-limit"
                    type="number"
                    step="0.01"
                    min="0.10"
                    max="25"
                    required
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                  <p className="text-muted-foreground">
                    Reserves up to {usd(limitMicros || 0)} from your project
                    budget for up to 24 hours and 50 requests. Includes public
                    website analysis, web research, article planning and
                    verified draft repairs. Writing new drafts is billed
                    separately. Nothing is published.
                  </p>
                  <Button
                    type="submit"
                    disabled={
                      pending || limitMicros < 100000 || limitMicros > 25000000
                    }
                  >
                    {pending && <LoaderCircle className="animate-spin" />} Start
                    analysis · {usd(limitMicros || 0)} max
                  </Button>
                </form>
              ) : (
                <p>OpenAI access is unavailable.</p>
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
                    </p>
                  </div>
                  <span className="tabular-nums">
                    {c.reservedMicros
                      ? usd(c.reservedMicros) + " held"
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
