import type { ActionReport, TrackedAction } from "@repo/contracts";
import { CalendarDays, ListChecks, UserRound } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { localDate } from "../../dashboard/providers/format";
import { EvidenceDialog } from "../recommendation-controls";
import { periodName } from "../links";
import { Refresh } from "../sources/controls";
import { Outside } from "../sources/common";
import { Controls } from "./controls";
import { Outcomes } from "./outcomes";
import { outcomeNames } from "./comparison";

type Props = {
  actions: TrackedAction[];
  assignment: Pick<ActionReport, "actorId" | "members">;
  scope: string;
  proposalId: string | undefined;
  endpoint: string | null;
  canInspect: boolean;
};

const status = {
  accepted: "Accepted",
  verified: "Deployment verified",
  tracking: "Tracking",
  paused: "Tracking paused",
  closed: "Closed",
  returned: "Returned to review",
};

function Inspection({
  action,
  canInspect,
}: {
  action: TrackedAction;
  canInspect: boolean;
}) {
  const { inspection, deployments, timeZone } = action;
  if (
    action.status === "closed" ||
    (action.status === "paused" && !deployments.length)
  )
    return null;
  if (!inspection && deployments.length === 0)
    return (
      <p className="text-[13px] text-muted-foreground">
        {canInspect
          ? "Inspect the page before editing it, then inspect the same URL after publication."
          : "Ask a project administrator to inspect the page before and after publication."}
      </p>
    );
  if (!inspection) return null;
  const message = {
    pending: "Inspecting page…",
    missing: "Page missing. Inspect again when the new page is live.",
    failed: inspection.directUrl
      ? "This URL redirects. Inspect the destination directly before verifying publication."
      : "Inspection failed. Check the URL and inspect the page again.",
    ready:
      "Page inspected. If the update is now live, confirm the publication time.",
  };
  return (
    <div role="status" className="grid gap-1 text-[13px]">
      <p
        className={
          inspection.state === "ready" ? "text-chart-3" : "text-chart-4"
        }
      >
        {message[inspection.state]}
      </p>
      <p className="text-muted-foreground">
        <Outside href={inspection.url} />
        {inspection.directUrl && (
          <>
            {" "}
            → <Outside href={inspection.directUrl} />
          </>
        )}
        {inspection.observedAt &&
          " · " + localDate(inspection.observedAt, timeZone)}
      </p>
    </div>
  );
}

export function ActionBoard({
  actions,
  scope,
  proposalId,
  endpoint,
  canInspect,
  assignment,
}: Props) {
  if (!actions.length)
    return (
      <Card>
        <CardContent className="grid justify-items-center gap-2 py-10 text-center">
          <ListChecks aria-hidden className="mb-1 text-muted-foreground" />
          <h2>No actions yet</h2>
          <p className="text-[13px] text-muted-foreground">
            Accept an insight to assign the work and track its outcome.
          </p>
        </CardContent>
      </Card>
    );
  return (
    <>
      <Refresh
        active={actions.some((a) => a.inspection?.state === "pending")}
      />
      {actions.map((action) => {
        const { proposal, timeZone, deployments, dueDate, promptIds } = action;
        const latest = deployments[0];
        const reading = latest?.readings[0];
        const brief = proposal.key.startsWith("content:")
          ? proposal.key.slice("content:".length)
          : null;
        return (
          <Card
            key={action.id}
            id={"action-" + action.id}
            className="scroll-mt-24 gap-0 p-0 target:ring-2 target:ring-ring"
          >
            <article
              aria-labelledby={action.id}
              className="grid min-w-0 grid-cols-1 gap-4 p-4 wrap-anywhere sm:p-5"
            >
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-muted-foreground">
                <Badge
                  variant="secondary"
                  className={action.status === "tracking" ? "text-chart-3" : ""}
                >
                  {brief && !latest && action.status === "paused"
                    ? "Work paused"
                    : status[action.status]}
                </Badge>
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <UserRound size={14} aria-hidden />
                  {action.ownerName}
                </span>
                {dueDate && (
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarDays size={14} aria-hidden />
                    Due {periodName(dueDate, dueDate)}
                  </span>
                )}
                <span className="sm:ml-auto">
                  Accepted by {action.acceptedBy} ·{" "}
                  {localDate(action.acceptedAt, timeZone)}
                </span>
              </div>
              <div className="grid gap-1.5">
                <h2 id={action.id}>{proposal.title}</h2>
                <p className="whitespace-pre-line">{action.scope}</p>
                <p className="whitespace-pre-line text-muted-foreground">
                  Success criteria · {action.criteria}
                </p>
              </div>
              <div className="grid gap-2 border-t pt-3">
                <p className="text-[13px] text-muted-foreground">
                  {promptIds.length}{" "}
                  {promptIds.length === 1 ? "question" : "questions"} ·{" "}
                  {action.windowDays} days before and after publication
                </p>
                {!latest &&
                  !action.inspection &&
                  action.pages.map((url) => <Outside key={url} href={url} />)}
                {latest && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
                    <span>
                      {latest.rollback ? "Rolled back" : "Published"}{" "}
                      {localDate(latest.publishedAt, timeZone)}
                    </span>
                    <Outside href={latest.url} />
                    {reading && (
                      <Badge variant="outline">
                        {action.status === "accepted" && "Previous · "}
                        {outcomeNames[reading.status]}
                      </Badge>
                    )}
                  </div>
                )}
                <Inspection action={action} canInspect={canInspect} />
                {action.status === "verified" && (
                  <p className="text-[13px] text-muted-foreground">
                    Tracking uses saved and scheduled checks. Starting it
                    creates no new AI requests.
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {brief && (
                  <Link
                    href={
                      "/content?" +
                      scope +
                      "&view=queue&brief=" +
                      encodeURIComponent(brief)
                    }
                    prefetch={false}
                    className={buttonVariants({
                      size: "sm",
                      variant: "outline",
                    })}
                  >
                    View brief
                  </Link>
                )}
                <EvidenceDialog
                  item={proposal}
                  scope={scope}
                  timeZone={timeZone}
                  tab="actions"
                  selected={proposalId === proposal.id}
                  endpoint={null}
                  choices={[]}
                  linked={false}
                />
                {latest && (
                  <Outcomes key={latest.id} action={action} scope={scope} />
                )}
                {endpoint && (
                  <Controls
                    key={action.revision}
                    action={action}
                    assignment={assignment}
                    endpoint={endpoint}
                    canInspect={canInspect}
                  />
                )}
              </div>
            </article>
          </Card>
        );
      })}
    </>
  );
}
