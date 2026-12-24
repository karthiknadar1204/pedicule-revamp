import {
  writingReport,
  type WritingReport,
  type WritingUpdate,
} from "@repo/contracts";
import { Bot, LoaderCircle, PenLine } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DetailBody,
  DetailContent,
  DetailHeader,
  DetailSheet,
} from "@/components/ui/detail-sheet";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMutation } from "../mutation";
import { suppliers, usd } from "../providers/format";

export type WritingConnection = {
  endpoint: string;
  onSave: (report: WritingReport) => void;
};
type Settings = WritingConnection & {
  scope: string;
  grantId: string;
  data: WritingReport;
  active: boolean;
  topic: string | undefined;
};
const errors = {
  WRITING_UNAVAILABLE:
    "Check the project’s automation settings or use a connected agent.",
  CONNECTION_UNAVAILABLE:
    "Verify the selected writing key in AI providers and reopen writing settings.",
  BATCH_UNAVAILABLE:
    "The writing model changed. Reopen writing settings and choose standard delivery.",
  NO_READY_BRIEF:
    "No eligible brief is ready. Refresh the queue to check the latest research.",
  WRITING_INTERVAL:
    "The next writing slot is not available yet. Refresh to check the schedule.",
  WRITING_ACTIVE:
    "A draft is already in progress. Wait for it to finish before starting another.",
  QUEUE_CHANGED: "The active queue changed. Refresh before trying again.",
  INVALID_EVIDENCE:
    "Choose evidence from the current research for each section.",
  STALE_DRAFT:
    "The draft or its research has changed. Refresh to see the latest revision.",
};

export function useSaveWriting({ endpoint, onSave }: WritingConnection) {
  const router = useRouter();
  const { pending, error, run } = useMutation();
  function submit(input: WritingUpdate, saved: () => void) {
    run(async (send) => {
      const response = await send(endpoint, "POST", input, errors);
      onSave(writingReport.parse(await response.json()));
      saved();
      router.refresh();
    });
  }
  return { pending, error, submit };
}

export function inFlight(run: WritingReport["runs"][number]) {
  return (
    run.status === "planned" ||
    run.status === "sending" ||
    run.status === "batch"
  );
}

export function writingStatus(data: WritingReport) {
  if (data.mode === "monthly" && data.pace?.awaitingReview)
    return "Waiting for draft approvals";
  if (data.mode === "monthly") return "Automatic writing on";
  if (data.runs.some(inFlight)) return "Draft in progress";
  if (data.mode === "agent" || data.mode === "once")
    return "Agent submissions on";
  return "Writing off";
}

const deliveries = [
  { value: "managed", label: "Standard" },
  { value: "batch", label: "Batch" },
] as const;
const frequencies = [
  { value: "once", label: "One draft" },
  { value: "monthly", label: "Ongoing" },
] as const;

function WritingForm({
  endpoint,
  scope,
  grantId,
  data,
  onSave,
  topic,
  active,
  close,
}: Settings & { close: () => void }) {
  const { pending, error, submit } = useSaveWriting({ endpoint, onSave });
  const [delivery, setMethod] = useState(data.method ?? "managed");
  const [frequency, setFrequency] = useState<"once" | "monthly">(
    data.mode === "monthly" ? "monthly" : "once",
  );
  const monthly = frequency === "monthly";
  const { estimate, activeEstimate } = data;
  const canBatch = data.batchAvailable && estimate?.batch !== undefined;
  const method = canBatch ? delivery : "managed";
  const providers = "/dashboard?" + scope + "&view=providers";
  const busy = data.runs.some(inFlight);

  function save(input: WritingUpdate) {
    submit(input, () => {
      if (input.op !== "policy") close();
    });
  }

  return (
    <DetailBody>
      <Card
        className="flex-row flex-wrap items-center justify-between gap-2 px-4"
        size="sm"
      >
        <div className="grid gap-1">
          <strong>{writingStatus(data)}</strong>
          <span className="text-xs text-muted-foreground">
            {activeEstimate &&
              activeEstimate.model +
                " · " +
                suppliers[activeEstimate.supplier] +
                " · "}
            {usd(data.spentMicros)} provider usage
          </span>
        </div>
        {data.mode !== "off" && (
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => save({ op: "stop", grantId })}
          >
            Stop writing
          </Button>
        )}
      </Card>
      {active && (
        <div className="grid gap-1.5">
          <Label>
            <Checkbox
              checked={data.requireApproval}
              disabled={pending}
              onCheckedChange={(requireApproval) =>
                save({ op: "policy", requireApproval })
              }
            />
            Require approval before publishing
          </Label>
          <p className="pl-6 text-[13px] text-muted-foreground">
            All drafts are checked automatically. Turn this on to require the
            owner’s approval for each new revision in this project.
          </p>
        </div>
      )}
      {busy && (
        <p role="status" className="text-[13px] text-muted-foreground">
          A draft is in progress. Stopping new requests won’t cancel charges for
          work already sent.
        </p>
      )}
      {active ? (
        <Tabs
          defaultValue={data.mode === "agent" ? "agent" : "api"}
          className="gap-5"
        >
          <TabsList aria-label="Writing provider" className="w-full">
            <TabsTrigger value="api">API key</TabsTrigger>
            <TabsTrigger value="agent">Your agent</TabsTrigger>
          </TabsList>
          <TabsContent value="api" className="grid gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="grid gap-1">
                <span className="text-xs text-muted-foreground">
                  Writing model
                </span>
                <strong>
                  {estimate
                    ? estimate.model + " · " + suppliers[estimate.supplier]
                    : "No verified model"}
                </strong>
              </div>
              <Link
                className={buttonVariants({ variant: "outline", size: "sm" })}
                prefetch={false}
                href={providers}
              >
                AI providers
              </Link>
            </div>
            {!data.available || !estimate ? (
              <p>
                Verify a provider key and select an article writing model in AI
                providers.
              </p>
            ) : (
              <>
                <div className="grid gap-1">
                  <span className="text-xs text-muted-foreground">
                    Next eligible brief
                  </span>
                  <strong>
                    {topic ?? "Waiting for a reviewed article plan"}
                  </strong>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="grid gap-2">
                    <Label htmlFor="delivery">Delivery</Label>
                    <Select
                      items={deliveries}
                      disabled={!canBatch}
                      value={method}
                      onValueChange={(v) => v && setMethod(v)}
                    >
                      <SelectTrigger id="delivery" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {deliveries.map(({ value, label }) => (
                          <SelectItem key={value} value={value}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="frequency">Frequency</Label>
                    <Select
                      items={frequencies}
                      value={frequency}
                      onValueChange={(v) => v && setFrequency(v)}
                    >
                      <SelectTrigger id="frequency" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {frequencies.map(({ value, label }) => (
                          <SelectItem key={value} value={value}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <p className="text-[13px] text-muted-foreground">
                  {method === "batch"
                    ? "Batch requests can take up to 24 hours."
                    : "Standard requests start in the next available slot."}{" "}
                  {!canBatch &&
                    "Batch delivery is unavailable for this model. "}
                  Estimated provider cost per draft ·{" "}
                  {usd(estimate[method] ?? estimate.managed)}. Actual usage may
                  vary. Editorial checks are separate.
                  {monthly &&
                    " Eligible briefs are drafted in queue order until you stop writing."}
                </p>
                {data.pace && (
                  <Card size="sm" className="grid gap-1 px-4 text-[13px]">
                    <strong>
                      {data.pace.quota
                        ? `${data.pace.count} of ${data.pace.quota} drafts this week`
                        : "Writing paused"}
                    </strong>
                    {monthly && data.pace.awaitingReview ? (
                      <span>
                        Review the {data.pace.reviews} pending drafts before
                        automatic writing continues.
                      </span>
                    ) : (
                      data.pace.nextAt && (
                        <span>
                          Next slot ·{" "}
                          {new Date(data.pace.nextAt).toLocaleDateString(
                            "en-US",
                            {
                              weekday: "short",
                              month: "short",
                              day: "numeric",
                              timeZone: "UTC",
                            },
                          )}{" "}
                          at midnight UTC
                        </span>
                      )
                    )}
                    {data.pace.reason && (
                      <span className="text-muted-foreground">
                        {data.pace.reason}
                      </span>
                    )}
                  </Card>
                )}
                <Button
                  className="w-fit"
                  disabled={
                    pending ||
                    busy ||
                    (!monthly && (!topic || data.pace?.available === false))
                  }
                  onClick={() =>
                    save({
                      op: frequency,
                      grantId,
                      method,
                      requestId: crypto.randomUUID(),
                    })
                  }
                >
                  {pending && (
                    <LoaderCircle className="motion-safe:animate-spin" />
                  )}
                  {monthly ? "Enable automatic writing" : "Write next draft"}
                </Button>
              </>
            )}
          </TabsContent>
          <TabsContent value="agent" className="grid gap-4">
            <div className="grid gap-1">
              <strong>Write with Claude Code or Codex</strong>
              <p>
                Connect your client through MCP and allow it to submit drafts.
                Your client handles generation. AI analysis uses the project key
                when enabled.
              </p>
            </div>
            <p className="text-[13px] text-muted-foreground">
              Ask the agent to use <code>get_writing_task</code> for the next
              brief and <code>submit_article_draft</code> to save a revision.
            </p>
            {data.mode === "monthly" && (
              <p>Switching to agent writing stops automatic drafting.</p>
            )}
            <div className="flex flex-wrap gap-2">
              {data.mode !== "agent" && (
                <Button
                  disabled={pending || busy}
                  onClick={() => save({ op: "agent", grantId })}
                >
                  <Bot /> Enable agent writing
                </Button>
              )}
              <Link
                className={buttonVariants({ variant: "outline" })}
                prefetch={false}
                href={"/settings/agents?" + scope}
              >
                Agent settings
              </Link>
            </div>
          </TabsContent>
        </Tabs>
      ) : (
        <p>Enable automation to start new drafts.</p>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </DetailBody>
  );
}

export function WritingSettings(props: Settings) {
  const [open, setOpen] = useState(false);
  return (
    <DetailSheet open={open} onOpenChange={setOpen}>
      <SheetTrigger render={<Button size="sm" variant="outline" />}>
        <PenLine /> Writing settings
      </SheetTrigger>
      <DetailContent className="data-[side=right]:sm:max-w-lg">
        <DetailHeader>
          <SheetTitle>Writing settings</SheetTitle>
          <SheetDescription>
            Pedicule picks the first eligible brief without a draft. Configure
            GitHub publishing separately.
          </SheetDescription>
        </DetailHeader>
        <WritingForm {...props} close={() => setOpen(false)} />
      </DetailContent>
    </DetailSheet>
  );
}
