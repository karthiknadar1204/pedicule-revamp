"use client";

import {
  contentQueue,
  type AnalysisReport,
  type ContentQueue,
  type QueueItem,
  type QueueUpdate,
  type WritingReport,
} from "@repo/contracts";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ListOrdered,
  LoaderCircle,
  Pause,
  Play,
  X,
} from "lucide-react";
import Link from "next/link";
import { AnalysisSettings } from "./intelligence";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import { useMutation } from "../mutation";
import { useRefresh } from "../refresh";
import { BriefSheet } from "./brief";
import { draftFor } from "./draft";
import { WritingSettings, writingStatus, inFlight } from "./writing";

type Change = (input: QueueUpdate) => void;

function Controls({
  item,
  last,
  change,
  busy,
}: {
  item: QueueItem;
  last: number;
  change: Change;
  busy: boolean;
}) {
  const { id, revision, title, priority, state } = item;
  const paused = state === "paused";
  if (!paused && state !== "selected") return null;
  return (
    <div className="flex items-center gap-1 pr-4 max-sm:justify-end max-sm:pb-3">
      {!paused && (
        <>
          <Button
            variant="ghost"
            size="icon-sm"
            title="Move up"
            aria-label={"Move up " + title}
            disabled={busy || priority <= 1}
            onClick={() => change({ op: "up", id, revision })}
          >
            <ArrowUp />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            title="Move down"
            aria-label={"Move down " + title}
            disabled={busy || priority >= last}
            onClick={() => change({ op: "down", id, revision })}
          >
            <ArrowDown />
          </Button>
        </>
      )}
      <Button
        variant="outline"
        size="sm"
        className="mx-1"
        disabled={busy}
        onClick={() =>
          change({ op: paused ? "resume" : "pause", id, revision })
        }
      >
        {paused ? <Play /> : <Pause />}
        {paused ? "Resume" : "Pause"}
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        title="Dismiss"
        aria-label={"Dismiss " + title}
        disabled={busy}
        onClick={() => change({ op: "dismiss", id, revision })}
      >
        <X />
      </Button>
    </div>
  );
}

export function ContentQueueView({
  scope,
  endpoint,
  data,
  writing: initialWriting,
  analysis,
}: {
  scope: string;
  endpoint: string;
  data: ContentQueue;
  writing: WritingReport;
  analysis: AnalysisReport;
}) {
  const [updated, setUpdated] = useState<{
    initial: WritingReport;
    report: WritingReport;
  } | null>(null);
  const writing =
    updated?.initial === initialWriting ? updated.report : initialWriting;
  const [saved, setSaved] = useState<{
    initial: ContentQueue;
    queue: ContentQueue;
  } | null>(null);
  const current = saved?.initial === data ? saved.queue : data;
  const router = useRouter();
  const linked = useSearchParams().get("brief");
  const { pending, run, error } = useMutation();
  const [confirm, setConfirm] = useState<QueueUpdate | null>(null);
  const { items, automation, control, manage, grantId, repository } = current;
  const active = automation === "active";
  const selected = items.filter((i) => i.state === "selected");
  const count = active ? selected.length : items.length;
  const researching = selected.some(
    ({ research }) =>
      research === "pending" ||
      research === "researching" ||
      research === "expired",
  );
  const setup = "/content?" + scope;
  const writingNow = writing.runs.some(inFlight);
  const watching = writing.mode !== "off";
  const checking =
    active &&
    selected.some((item) => {
      const latest = draftFor(writing, item.id).revisions[0];
      return (
        item.research === "ready" &&
        latest &&
        (!latest.review || latest.review.status === "checking")
      );
    });
  const connection = {
    endpoint: endpoint + "/writing",
    onSave: (report: WritingReport) =>
      setUpdated({ initial: initialWriting, report }),
  };
  useRefresh(
    !pending &&
      (checking ||
        writingNow ||
        (active && (!items.length || researching || watching))),
    checking ? 3000 : writingNow || researching ? 7000 : 15000,
  );

  function save(update: QueueUpdate) {
    setConfirm(null);
    run(async (send) => {
      const response = await send(endpoint + "/queue", "POST", update);
      setSaved({
        initial: data,
        queue: contentQueue.parse(await response.json()),
      });
      router.refresh();
    });
  }
  function change(update: QueueUpdate) {
    if (update.op === "dismiss" || update.op === "revoke") setConfirm(update);
    else save(update);
  }

  return (
    <div className="grid min-w-0 grid-cols-1 gap-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid gap-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1>Content queue</h1>
            <Badge
              variant="secondary"
              className={active ? "text-chart-3" : "text-muted-foreground"}
            >
              {analysis.pausedReason
                ? "Automation paused"
                : active
                  ? "Automation on"
                  : "Automation off"}
            </Badge>
            {pending && (
              <LoaderCircle
                aria-label="Saving changes"
                className="size-4 motion-safe:animate-spin"
              />
            )}
          </div>
          <p className="text-[13px] wrap-anywhere text-muted-foreground">
            {repository && repository + " · "}
            {count} {count === 1 ? "brief" : "briefs"}{" "}
            {active ? "selected" : "saved"}
            {active && watching && " · " + writingStatus(writing)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(((active || analysis.pausedReason) && grantId) || analysis.id) && (
            <AnalysisSettings
              scope={scope}
              data={analysis}
              grantId={active || analysis.pausedReason ? grantId : null}
              endpoint={endpoint}
              manage={writing.manage}
            />
          )}
          {writing.manage && grantId && (active || watching) && (
            <WritingSettings
              {...connection}
              scope={scope}
              grantId={grantId}
              data={writing}
              active={active}
              topic={items.find((item) => item.id === writing.nextId)?.title}
            />
          )}
          {!analysis.pausedReason &&
            control &&
            grantId &&
            automation !== "inactive" && (
              <Button
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() =>
                  change({ op: active ? "revoke" : "enable", grantId })
                }
              >
                {active ? "Turn off automation" : "Enable automation"}
              </Button>
            )}
        </div>
      </header>
      {error && <p role="alert">{error}</p>}
      {linked && !items.some((item) => item.id === linked) && (
        <p role="alert">This brief is unavailable in this project.</p>
      )}
      {(!active || !items.length) && (
        <Card className="flex-row flex-wrap items-center justify-between gap-3 px-5">
          <div className="min-w-0 flex-[1_1_240px]">
            <h2 className="text-sm">
              {active
                ? "Waiting for eligible topics"
                : automation === "revoked"
                  ? "Automation is off"
                  : "Finish content setup"}
            </h2>
            <p className="mt-1 text-[13px] text-muted-foreground">
              {active
                ? "New briefs appear automatically when a topic has enough evidence."
                : automation === "revoked"
                  ? "Saved briefs remain available. New work is on hold until an administrator enables automation."
                  : "Verify your website, connect GitHub and Search Console, then activate Autopilot."}
            </p>
          </div>
          <Link
            prefetch={false}
            className={buttonVariants({ variant: "outline", size: "sm" })}
            href={
              automation === "inactive" ? setup : setup + "&view=opportunities"
            }
          >
            {automation === "inactive" ? "Content setup" : "View opportunities"}{" "}
            <ArrowRight />
          </Link>
        </Card>
      )}
      {!!items.length && (
        <Card className="min-w-0 gap-0 py-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 sm:px-5">
            <h2 className="flex items-center gap-2 text-sm">
              <ListOrdered
                aria-hidden
                className="size-4 text-muted-foreground"
              />{" "}
              Briefs
            </h2>
            <Link
              prefetch={false}
              href={setup + "&view=opportunities"}
              className={buttonVariants({ variant: "ghost", size: "sm" })}
            >
              Opportunities <ArrowRight />
            </Link>
          </div>
          <ol
            aria-label="Content briefs"
            className="divide-y"
            aria-busy={pending}
          >
            {items.map((item) => (
              <li
                key={item.id}
                className="grid min-w-0 grid-cols-1 items-center sm:grid-cols-[minmax(0,1fr)_auto]"
              >
                <BriefSheet
                  scope={scope}
                  item={item}
                  endpoint={endpoint + "/queue"}
                  writing={writing}
                  connection={connection}
                  active={active}
                  open={linked === item.id}
                />
                {active && manage && (
                  <Controls
                    item={item}
                    last={selected.length}
                    change={change}
                    busy={pending}
                  />
                )}
              </li>
            ))}
          </ol>
          <p className="border-t px-5 py-3 text-xs leading-5 text-muted-foreground">
            Research uses public pages. Open a draft to review its sources and
            editorial checks.
          </p>
        </Card>
      )}
      {confirm && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setConfirm(null);
          }}
        >
          <DialogContent>
            <DialogTitle>
              {confirm.op === "revoke"
                ? "Turn off automation?"
                : "Dismiss this brief?"}
            </DialogTitle>
            <DialogDescription>
              {confirm.op === "revoke"
                ? "Stop creating briefs, checking sources and starting drafts. Saved work stays available. Requests already sent may still incur charges."
                : "This topic will leave the active queue. Pause it instead if you plan to resume it later."}
            </DialogDescription>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>
                Cancel
              </DialogClose>
              <Button variant="destructive" onClick={() => save(confirm)}>
                {confirm.op === "revoke"
                  ? "Turn off automation"
                  : "Dismiss brief"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
