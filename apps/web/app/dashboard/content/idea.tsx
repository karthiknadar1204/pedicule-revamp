import type { ContentItem, ContentStatus } from "@repo/contracts";
import { Archive, ArrowUpToLine, ChevronRight, RotateCcw } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Modal } from "../modal";
import { time } from "../providers/format";
import { amount, dateLabel, rate } from "../search/performance";
import { SignalEvidence } from "../search/research/evidence";
import { Facts } from "../search/research/history";
import { Confirm, type Controls } from "./controls";

export const statuses = {
  approved: "Approved",
  checking: "Checking",
  failed: "Check failed",
  pending: "Reserve",
  scheduled: "Scheduled",
  parked: "Parked",
  rejected: "Rejected",
  review: "In review",
  published: "Published",
} satisfies Record<ContentStatus, string>;
const sources = {
  owner: "Your suggestion",
  agent: "Agent",
  search: "Search Console",
  discovery: "Keyword research",
};

export function IdeaRow({
  item,
  next,
  order,
  inspect,
}: {
  item: ContentItem;
  next: boolean;
  order: number | null;
  inspect: () => void;
}) {
  return (
    <li>
      <Button
        variant="ghost"
        aria-label={item.title}
        className="group grid h-auto w-full grid-cols-[auto_1fr_auto] gap-x-3 gap-y-1.5 rounded-none px-3 py-4 text-left whitespace-normal sm:grid-cols-[auto_1fr_auto_auto] sm:gap-x-5 sm:px-5"
        onClick={inspect}
      >
        <span
          className={cn(
            "row-span-2 grid size-8 place-content-center rounded-lg bg-muted text-muted-foreground sm:row-span-1",
            next && "bg-chart-1/15 text-chart-1",
          )}
        >
          {order ?? <Archive />}
        </span>
        <span className="grid min-w-0 gap-1.5 wrap-anywhere">
          <span className="flex flex-wrap items-center gap-2 text-[15px]">
            {item.title}
            {next && (
              <Badge
                variant="outline"
                className="border-chart-1/30 text-chart-1"
              >
                Up next
              </Badge>
            )}
            {item.status !== "approved" && (
              <Badge variant="secondary">{statuses[item.status]}</Badge>
            )}
          </span>
          <span className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] font-normal text-muted-foreground">
            <span>
              {item.volume === null
                ? "Volume unknown"
                : amount(item.volume) + " searches/mo"}
            </span>
            <span>
              {item.difficulty === null
                ? "Difficulty unknown"
                : "Difficulty " + amount(item.difficulty)}
            </span>
            {item.source !== "discovery" && <span>{sources[item.source]}</span>}
          </span>
          {item.blocked && (
            <span className="text-xs font-normal text-chart-4">
              {item.blocked}
            </span>
          )}
          {!item.blocked &&
            ["rejected", "parked", "failed"].includes(item.status) &&
            item.reason && (
              <span className="text-xs font-normal text-muted-foreground">
                {item.reason}
              </span>
            )}
        </span>
        <span className="col-start-2 text-xs font-normal text-muted-foreground sm:col-start-auto sm:text-right">
          {item.startedAt
            ? "Started " + dateLabel(item.startedAt)
            : item.expectedAt && dateLabel(item.expectedAt)}
        </span>
        <ChevronRight className="col-start-3 row-span-2 row-start-1 text-muted-foreground group-hover:text-foreground sm:col-start-4 sm:row-span-1" />
      </Button>
    </li>
  );
}

const confirmations = {
  dismiss: [
    "Dismiss topic",
    "This topic will move to Rejected and leave the active inventory. You cannot restore it from this queue.",
  ],
  retry: [
    "Retry check",
    "Your connected AI and DataForSEO accounts may incur charges for checking the topic again.",
  ],
  release: [
    "Return to queue",
    "This releases the scheduled start and pauses scheduling until you resume.",
  ],
} as const;

type Props = Controls & {
  item: ContentItem;
  article: ReactNode;
  canRelease: boolean;
  approved: ContentItem[];
  canManage: boolean;
  path: string;
  base: string;
};

export function Idea({
  item,
  article,
  canRelease,
  approved,
  canManage,
  path,
  base,
  pending,
  error,
  submit,
  close,
}: Props) {
  const [confirm, ask] = useState<keyof typeof confirmations | null>(null);
  const { id, status } = item;
  const index = approved.findIndex((row) => row.id === id);
  const reposition = (to: number) => {
    const ids = approved.map((row) => row.id);
    ids.splice(index, 1);
    ids.splice(to, 0, id);
    submit({ action: "order", ids });
  };
  return (
    <Modal title={item.title} pending={pending} close={close} wide>
      <section className="grid gap-2">
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <Badge variant="secondary">{statuses[status]}</Badge>
          {sources[item.source]} · {dateLabel(item.createdAt)}
        </div>
        {item.keyword !== item.title && <p>{item.keyword}</p>}
        {item.rationale && <p>{item.rationale}</p>}
        {item.reason && item.reason !== item.rationale && (
          <p className="text-sm text-muted-foreground">{item.reason}</p>
        )}
        {item.blocked && <p className="text-chart-4">{item.blocked}</p>}
      </section>
      {article}
      {canManage && (
        <div className="grid gap-3">
          <fieldset className="flex flex-wrap gap-2" disabled={pending}>
            {status === "approved" && (
              <>
                <Button
                  disabled={index === 0}
                  onClick={() => submit({ action: "front", id })}
                >
                  <ArrowUpToLine />
                  Move to front
                </Button>
                <Button
                  variant="outline"
                  disabled={index === 0}
                  onClick={() => reposition(index - 1)}
                >
                  Move up
                </Button>
                <Button
                  variant="outline"
                  disabled={index === approved.length - 1}
                  onClick={() => reposition(index + 1)}
                >
                  Move down
                </Button>
                <Button
                  variant="outline"
                  onClick={() => submit({ action: "park", id })}
                >
                  <Archive />
                  Park topic
                </Button>
              </>
            )}
            {status === "parked" && (
              <Button onClick={() => submit({ action: "restore", id })}>
                <RotateCcw />
                Restore to queue
              </Button>
            )}
            {status === "pending" && (
              <Button onClick={() => submit({ action: "approve", id })}>
                Approve topic
              </Button>
            )}
            {status === "failed" && (
              <Button onClick={() => ask("retry")}>Retry check</Button>
            )}
            {status === "scheduled" && canRelease && (
              <Button variant="outline" onClick={() => ask("release")}>
                Return to queue
              </Button>
            )}
            {["pending", "approved", "parked", "failed"].includes(status) && (
              <Button variant="ghost" onClick={() => ask("dismiss")}>
                Dismiss
              </Button>
            )}
          </fieldset>
          {!confirm && error && <p role="alert">{error}</p>}
        </div>
      )}
      <Facts
        rows={[
          ["Monthly searches", amount(item.volume)],
          ["Difficulty", amount(item.difficulty)],
          ["Audience fit", rate(item.fit)],
          ["Intent", item.intent],
          ["Topic", item.cluster],
          ["Demand score", amount(item.score)],
          ["Research rank", amount(item.rank)],
          ["Queue position", index === -1 ? null : index + 1],
          item.startedAt
            ? ["Started", time(item.startedAt)]
            : [
                "Projected start",
                item.expectedAt && dateLabel(item.expectedAt),
              ],
        ]}
      />
      <SignalEvidence
        items={item.signals}
        path={path.replace(/\/content$/, "/research")}
        base={base}
      />
      {confirm && (confirm !== "release" || canRelease) && (
        <Confirm
          title={confirmations[confirm][0]}
          detail={confirmations[confirm][1]}
          command={{ action: confirm, id }}
          submit={submit}
          error={error}
          pending={pending}
          close={() => ask(null)}
        />
      )}
    </Modal>
  );
}
