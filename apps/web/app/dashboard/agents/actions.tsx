"use client";

import { Check, Copy, LoaderCircle, Terminal } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { DialogDescription } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Modal } from "../modal";
import { useMutation } from "../mutation";

function subscribe() {
  return () => {};
}

function Command({ command }: { command: string }) {
  const [status, setStatus] = useState<"ready" | "copied" | "failed">("ready");
  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setStatus("copied");
      setTimeout(() => setStatus("ready"), 2000);
    } catch {
      setStatus("failed");
    }
  }

  return (
    <div className="grid gap-1">
      <div className="flex min-w-0 items-center gap-2 rounded-lg border bg-background py-2 pr-2 pl-3">
        <Terminal
          size={15}
          className="shrink-0 text-muted-foreground"
          aria-hidden
        />
        <code className="min-w-0 flex-1 text-[13px] wrap-anywhere whitespace-pre-wrap select-all">
          {command}
        </code>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={copy}
          aria-label={status === "copied" ? "Copied" : "Copy command"}
        >
          {status === "copied" ? <Check className="text-chart-3" /> : <Copy />}
        </Button>
      </div>
      <span
        role="status"
        className={status === "failed" ? "text-xs text-destructive" : "sr-only"}
      >
        {status === "failed"
          ? "Select the text and copy it manually."
          : status === "copied"
            ? "Copied."
            : ""}
      </span>
    </div>
  );
}

const clients = ["Claude Code", "Codex", "Pedicule CLI", "REST API"] as const;

export function Setup() {
  const router = useRouter();
  useEffect(() => {
    const refresh = () => router.refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [router]);
  const [client, select] = useState<(typeof clients)[number]>("Claude Code");
  const origin = useSyncExternalStore(
    subscribe,
    () => window.location.origin,
    () => "",
  );
  const login = "bun run pedicule login --url " + origin;
  const mcp = origin + "/api/mcp";
  const setup = {
    "Claude Code": {
      command: "claude mcp add --transport http pedicule " + mcp,
      instructions:
        "Run this in your terminal, then run claude mcp login pedicule and follow the browser prompt.",
    },
    Codex: {
      command: "codex mcp add pedicule --url " + mcp,
      instructions:
        "Run this in your terminal and follow the browser prompt. If prompted to sign in later, run codex mcp login pedicule.",
    },
    "Pedicule CLI": {
      command: login,
      instructions: (
        <>
          Run this from the Pedicule repository. After signing in, use{" "}
          <code>bun run pedicule get_project</code> to verify access.
        </>
      ),
    },
    "REST API": {
      command: origin + "/api/v1/agent",
      instructions: `Request the read scope for ${origin}/api/v1 using OAuth. Send a GET request with your bearer token to the URL below to list operations.`,
    },
  }[client];
  return (
    <Card>
      <CardContent className="grid min-w-0 grid-cols-1 gap-3">
        <div
          role="group"
          aria-label="Choose a client"
          className="flex flex-wrap items-center gap-1"
        >
          {clients.map((name) => (
            <Button
              key={name}
              aria-pressed={name === client}
              onClick={() => select(name)}
              size="sm"
              variant={client === name ? "secondary" : "ghost"}
              className={client === name ? "" : "text-muted-foreground"}
            >
              {name}
            </Button>
          ))}
        </div>
        <p className="text-[13px] text-muted-foreground">
          {setup.instructions}
        </p>
        {origin ? (
          <Command key={client} command={setup.command} />
        ) : (
          <Skeleton className="h-11" />
        )}
        <p className="text-[13px] text-muted-foreground">
          Choose the project in your browser. Read access is included. Grant
          check access only to clients you trust to use your project keys.
        </p>
        <p className="text-[13px] wrap-anywhere text-muted-foreground">
          To write with your own agent, grant “Submit article drafts” when
          connecting. Ask the agent to load <code>get_writing_task</code> and
          return the article with <code>submit_article_draft</code>.
        </p>
      </CardContent>
    </Card>
  );
}

export function Revoke({
  id,
  workspaceId,
  projectId,
  name,
}: {
  id: string;
  workspaceId: string;
  projectId: string;
  name: string;
}) {
  const router = useRouter();
  const { run, pending, error } = useMutation();
  const [open, setOpen] = useState(false);
  function revoke() {
    run(async (send) => {
      await send("/api/v1/agents/revoke", "POST", {
        workspaceId,
        projectId,
        id,
      });
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Revoke
      </Button>
      {open && (
        <Modal
          confirmation
          title="Revoke access?"
          pending={pending}
          close={() => setOpen(false)}
        >
          <DialogDescription className="wrap-anywhere">
            <bdi className="text-foreground">{name}</bdi> will lose access to
            this project immediately. Reconnect to grant access again.
          </DialogDescription>
          {error && <p role="alert">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              disabled={pending}
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button variant="destructive" disabled={pending} onClick={revoke}>
              {pending && <LoaderCircle className="motion-safe:animate-spin" />}
              Revoke access
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
