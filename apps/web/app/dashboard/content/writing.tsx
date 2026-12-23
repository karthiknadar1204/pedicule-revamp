import {
  writingReport,
  writingCost,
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
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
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
import { decimal, usd } from "../providers/format";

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
type Approval = Extract<WritingUpdate, { method: string }>;

const errors = {
  WRITING_UNAVAILABLE:
    "OpenAI writing is unavailable. Connect an agent or try again later.",
  NO_READY_BRIEF:
    "No eligible brief is ready. Refresh the queue to check the latest research.",
  BUDGET_EXCEEDED:
    "There is not enough budget for this draft. Check your provider limits.",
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
  if (data.mode === "monthly")
    return "Monthly writing · " + usd(data.limitMicros) + " limit";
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
  const [method, setMethod] = useState(data.method ?? "managed");
  const [frequency, setFrequency] = useState<"once" | "monthly">(
    data.mode === "monthly" ? "monthly" : "once",
  );
  const [amount, setAmount] = useState(
    data.mode === "monthly" ? decimal(data.limitMicros) : "",
  );
  const [approval, setApproval] = useState<Approval | null>(null);
  const monthly = frequency === "monthly";
  const cost = writingCost[method];
  const limit = monthly ? Math.round(Number(amount) * 1_000_000) : cost;
  const invalid =
    monthly &&
    (!/^\d{1,2}(\.\d{1,6})?$/.test(amount) ||
      limit < cost ||
      limit > 25_000_000);
  const busy = data.runs.some(inFlight);

  function save(input: WritingUpdate) {
    submit(input, () => {
      setApproval(null);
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
            {usd(data.spentMicros)} spent · {usd(data.reservedMicros)} reserved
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
          A draft is in progress. You can stop new requests. OpenAI can still
          charge for work already sent.
        </p>
      )}
      {active ? (
        <Tabs
          defaultValue={
            data.mode === "agent" || !data.available ? "agent" : "openai"
          }
          className="gap-5"
        >
          <TabsList aria-label="Writing provider" className="w-full">
            <TabsTrigger value="openai">OpenAI</TabsTrigger>
            <TabsTrigger value="agent">Your agent</TabsTrigger>
          </TabsList>
          <TabsContent value="openai" className="grid gap-4">
            {!data.available ? (
              <p>
                OpenAI writing is unavailable. You can still write through a
                connected agent.
              </p>
            ) : (
              <>
                <div className="grid gap-1">
                  <span className="text-xs text-muted-foreground">
                    Next eligible brief
                  </span>
                  <strong>
                    {topic ?? "Waiting for a brief with current research"}
                  </strong>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="grid gap-2">
                    <Label htmlFor="delivery">Delivery</Label>
                    <Select
                      items={deliveries}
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
                {monthly && (
                  <div className="grid gap-2">
                    <Label htmlFor="writing-limit">Monthly limit (USD)</Label>
                    <Input
                      id="writing-limit"
                      inputMode="decimal"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      aria-invalid={!!amount && invalid}
                      aria-describedby="limit-help"
                    />
                    <span
                      id="limit-help"
                      className="text-xs text-muted-foreground"
                    >
                      Enter {usd(cost)} to $25.00. This limit renews each month
                      until stopped.
                    </span>
                  </div>
                )}
                <p className="text-[13px] text-muted-foreground">
                  {method === "batch"
                    ? "Batch requests can take up to 24 hours."
                    : "Standard requests start as soon as possible."}{" "}
                  Each draft reserves up to {usd(cost)}.
                </p>
                <Button
                  className="w-fit"
                  disabled={pending || busy || invalid || (!monthly && !topic)}
                  onClick={() =>
                    setApproval({
                      op: frequency,
                      grantId,
                      method,
                      limitMicros: limit,
                      requestId: crypto.randomUUID(),
                    })
                  }
                >
                  Review spend
                </Button>
              </>
            )}
          </TabsContent>
          <TabsContent value="agent" className="grid gap-4">
            <div className="grid gap-1">
              <strong>Write with Claude Code or Codex</strong>
              <p>
                Connect your client through MCP and allow it to submit drafts.
                Your client handles generation. Pedicule makes no paid model
                calls in this mode.
              </p>
            </div>
            <p className="text-[13px] text-muted-foreground">
              Ask the agent to use <code>get_writing_task</code> for the next
              brief and <code>submit_article_draft</code> to save a revision.
            </p>
            {data.mode === "monthly" && (
              <p>Switching to agent writing stops new paid drafts.</p>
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
      {!approval && error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {approval && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !pending) setApproval(null);
          }}
        >
          <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-md">
            <DialogTitle>
              {monthly ? "Approve monthly writing?" : "Approve one draft?"}
            </DialogTitle>
            <DialogDescription>
              {monthly
                ? "OpenAI will draft eligible briefs in queue order. This limit renews each month until stopped."
                : "OpenAI will draft the first eligible brief in queue order. No recurring charges."}
            </DialogDescription>
            <div className="grid gap-1">
              <strong>
                {method === "batch" ? "OpenAI Batch" : "OpenAI"} · {usd(cost)}{" "}
                maximum per draft
              </strong>
              <span className="text-[13px] text-muted-foreground">
                Connected agents with draft permission can also submit revisions
                until you stop writing. Publishing stays off.
              </span>
            </div>
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
            <DialogFooter>
              <DialogClose
                disabled={pending}
                render={<Button variant="outline" />}
              >
                Cancel
              </DialogClose>
              <Button disabled={pending || busy} onClick={() => save(approval)}>
                {pending && (
                  <LoaderCircle className="motion-safe:animate-spin" />
                )}
                Approve up to {usd(approval.limitMicros)}
                {monthly && "/month"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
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
            Pedicule picks the first eligible brief without a draft. Nothing is
            published or pushed to GitHub.
          </SheetDescription>
        </DetailHeader>
        <WritingForm {...props} close={() => setOpen(false)} />
      </DetailContent>
    </DetailSheet>
  );
}
