"use client";

import type {
  ActionReport,
  ActionUpdate,
  TrackedAction,
} from "@repo/contracts";
import { LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useMutation } from "../../dashboard/mutation";
import { actionErrors } from "./errors";
import { ActionForm } from "./form";

const names = {
  start: "Start tracking",
  pause: "Pause tracking",
  resume: "Resume tracking",
  measure: "Update outcome",
  close: "Close action",
  reopen: "Reopen action",
  return: "Return to review",
} satisfies Record<
  Exclude<ActionUpdate["op"], "assign" | "verify" | "inspect">,
  string
>;

export function Controls({
  action,
  assignment,
  endpoint,
  canInspect,
}: {
  action: TrackedAction;
  assignment: Pick<ActionReport, "actorId" | "members">;
  endpoint: string;
  canInspect: boolean;
}) {
  const { pending, run, error } = useMutation();
  const router = useRouter();
  const { inspection, deployments, status, revision } = action;
  const closed = status === "closed";
  const queued =
    !deployments.length && action.proposal.key.startsWith("content:");
  const paused = queued && status === "paused";
  function command(
    op: keyof typeof names,
    variant: "default" | "ghost" | "outline",
  ) {
    return (
      <Button
        variant={variant}
        size="sm"
        disabled={pending}
        onClick={() =>
          run(async (send) => {
            await send(
              endpoint + "/" + action.id,
              "POST",
              { revision, op },
              actionErrors,
            );
            router.refresh();
          })
        }
      >
        {queued && op === "pause"
          ? "Pause work"
          : queued && op === "resume"
            ? "Resume work"
            : names[op]}
      </Button>
    );
  }
  return (
    <>
      {status === "verified" && command("start", "default")}
      {status === "tracking" && command("measure", "default")}
      {(status === "tracking" || (queued && status === "accepted")) &&
        command("pause", "outline")}
      {status === "paused" && command("resume", "default")}
      {!closed && !paused && inspection?.state === "ready" && (
        <ActionForm mode="verify" endpoint={endpoint} action={action} />
      )}
      {!closed && !paused && canInspect && inspection?.state !== "pending" && (
        <ActionForm mode="inspect" endpoint={endpoint} action={action} />
      )}
      <span className="ml-auto" />
      {!closed && (
        <ActionForm
          mode="assign"
          endpoint={endpoint}
          assignment={assignment}
          action={action}
        />
      )}
      {!queued &&
        status === "accepted" &&
        !deployments.length &&
        command("return", "ghost")}
      {!queued &&
        (closed ? command("reopen", "outline") : command("close", "ghost"))}
      {pending && (
        <LoaderCircle
          className="motion-safe:animate-spin"
          size={15}
          aria-label="Saving"
        />
      )}
      {error && (
        <p role="alert" className="w-full text-destructive">
          {error}
        </p>
      )}
    </>
  );
}
