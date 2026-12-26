"use client";

import { ArrowUpRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogDescription } from "@/components/ui/dialog";
import { Modal } from "../dashboard/modal";
import { useMutation } from "../dashboard/mutation";

export function SlackConnection({
  workspaceId,
  projectId,
  team,
}: {
  workspaceId: string;
  projectId: string;
  team: string | null;
}) {
  const { run, pending, error } = useMutation();
  const [confirm, setConfirm] = useState(false);
  const router = useRouter();
  const scope = { workspaceId, projectId };

  function connect() {
    run(async (send) => {
      const response = await send(
        "/api/integrations/slack/authorize",
        "POST",
        scope,
      );
      const { url } = await response.json();
      if (
        typeof url !== "string" ||
        new URL(url).origin !== "https://slack.com"
      )
        throw new Error("Slack authorization is unavailable.");
      window.location.assign(url);
    });
  }

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={pending}
        onClick={team ? () => setConfirm(true) : connect}
      >
        {team ? (
          "Disconnect Slack"
        ) : (
          <>
            Connect Slack <ArrowUpRight aria-hidden />
          </>
        )}
      </Button>
      {!team && error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {team && confirm && (
        <Modal
          confirmation
          pending={pending}
          title="Disconnect Slack?"
          close={() => setConfirm(false)}
        >
          <DialogDescription>
            Disconnecting {team} will stop Slack delivery for everyone on this
            project.
          </DialogDescription>
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => setConfirm(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={pending}
              onClick={() =>
                run(async (send) => {
                  await send(
                    "/api/integrations/slack/disconnect",
                    "POST",
                    scope,
                  );
                  setConfirm(false);
                  router.refresh();
                })
              }
            >
              Disconnect
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
