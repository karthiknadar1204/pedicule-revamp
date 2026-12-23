"use client";

import {
  can,
  type KeywordResearch,
  type Project,
  type Workspace,
} from "@repo/contracts";
import { Database, LoaderCircle, Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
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
import { portfolio, workspacePath } from "../paths";
import { usd } from "../providers/format";
import { useRefresh } from "../refresh";
import { Country, countries } from "./country";
import { KeywordResults, ResearchStatus } from "./keyword-results";

function StartingTerms({ seeds }: Pick<KeywordResearch, "seeds">) {
  return (
    <ul className="grid gap-2 text-[13px]">
      {seeds.map(({ keyword, source, track }) => (
        <li key={keyword} className="flex flex-wrap items-center gap-2">
          <strong className="wrap-anywhere">{keyword}</strong>
          {track && <Badge variant="secondary">Rank check</Badge>}
          <span className="ml-auto text-xs text-muted-foreground">
            {source}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Prerequisite({
  reason,
  workspace,
  project,
}: {
  reason: NonNullable<KeywordResearch["blocked"]>;
  workspace: Workspace;
  project: Project;
}) {
  const settings = portfolio(workspace.id) + "&project=" + project.id;
  const providers = settings + "&view=providers&section=";
  const manage = can(workspace.role, "connections.manage");
  const setup = manage && {
    href:
      "/content?" +
      new URLSearchParams({ workspace: workspace.id, project: project.id }),
    label: "Content setup",
  };
  const reasons = {
    permission: {
      text: "Only the workspace owner can start paid research.",
      link: false,
    },
    connection: {
      text: "Connect and verify DataForSEO to research these keywords.",
      link: manage && {
        href: providers + "connections",
        label: "Manage connections",
      },
    },
    budget: {
      text: "This research exceeds the remaining budget.",
      link: can(workspace.role, "spend") && {
        href: providers + "budgets",
        label: "Review budget",
      },
    },
    website: {
      text: "Add and verify your website to discover keywords.",
      link: setup,
    },
    seeds: {
      text: "Complete your website profile to identify starting keywords.",
      link: setup,
    },
    uncertain: {
      text: "A previous charge is unconfirmed. Check your DataForSEO receipts before starting another run.",
      link: false,
    },
  } as const satisfies Record<
    NonNullable<KeywordResearch["blocked"]>,
    { text: string; link: false | { href: string; label: string } }
  >;
  const item = reasons[reason];
  return (
    <Card className="flex-row flex-wrap items-center justify-between px-5">
      <p role="status">{item.text}</p>
      {item.link && (
        <Link
          prefetch={false}
          className={buttonVariants({ variant: "outline" })}
          href={item.link.href}
        >
          {item.link.label}
        </Link>
      )}
    </Card>
  );
}

const errors = {
  BUDGET_EXCEEDED:
    "This run exceeds the remaining budget. Review your provider settings.",
  QUOTE_CHANGED:
    "The estimate changed. Refresh this page to review the new amount.",
  CONNECTION_UNAVAILABLE:
    "Check the DataForSEO connection in provider settings.",
  RESEARCH_UNCERTAIN:
    "A previous payment is unconfirmed. Check your DataForSEO receipts.",
  INVALID_INPUT:
    "The research request changed. Refresh the page and try again.",
};

function RunResearch({
  data,
  path,
  project,
}: {
  data: KeywordResearch;
  path: string;
  project: string;
}) {
  const [open, setOpen] = useState(false);
  const [reused, setReused] = useState(false);
  const { pending, error, run } = useMutation();
  const router = useRouter();
  const { country, quote, estimateMicros, tasks, cached } = data;
  const free = !tasks;
  function submit() {
    run(async (send) => {
      await send(path, "POST", { country, quote }, errors);
      setReused(free);
      setOpen(false);
      router.refresh();
    });
  }
  if (free)
    return (
      <>
        {reused && (
          <span role="status" className="text-[13px] text-chart-3">
            Reused {cached} cached {cached === 1 ? "result" : "results"} · $0.00
          </span>
        )}
        <Button variant="outline" disabled={pending} onClick={submit}>
          <Database /> Use cached results
        </Button>
        {error && <p role="alert">{error}</p>}
      </>
    );
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Search /> Review research
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!pending) setOpen(next);
        }}
      >
        <DialogContent className="max-h-[85dvh] grid-cols-1 overflow-y-auto sm:max-w-lg">
          <DialogTitle>Review keyword research</DialogTitle>
          <DialogDescription>
            {project} ·{" "}
            {countries.find((item) => item.value === country)?.label} ·{" "}
            {new Intl.DisplayNames(["en"], { type: "language" }).of(
              data.language,
            )}
          </DialogDescription>
          <StartingTerms seeds={data.seeds} />
          <div className="grid gap-1 border-t pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>One-time limit</span>
              <strong>{usd(estimateMicros)} USD</strong>
            </div>
            <p className="text-[13px] text-muted-foreground">
              DataForSEO will receive up to {tasks} new{" "}
              {tasks === 1 ? "task" : "tasks"}.{" "}
              {cached > 0 &&
                `Pedicule will reuse ${cached} cached ${cached === 1 ? "result" : "results"} at no charge. `}
              {data.rankDepth &&
                `Rank checks request up to ${data.rankDepth} results. `}
              {data.confirmation &&
                "This limit includes a top-100 check for possible ranking drops. "}
              No recurring checks.
            </p>
          </div>
          {error && (
            <p className="text-destructive" role="alert">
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
            <Button disabled={pending} onClick={submit}>
              {pending && <LoaderCircle className="motion-safe:animate-spin" />}
              Run research
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function KeywordDashboard({
  workspace,
  project,
  data,
}: {
  workspace: Workspace;
  project: Project;
  data: KeywordResearch;
}) {
  const { country, run, keywords, seeds, blocked, tasks, cached } = data;
  const busy = run?.status === "queued" || run?.status === "running";
  useRefresh(busy, 5000);
  const path =
    workspacePath(workspace.id) + "/projects/" + project.id + "/keywords";
  const ready =
    seeds.length > 0 &&
    (tasks > 0
      ? !blocked && can(workspace.role, "spend")
      : cached > 0 && keywords.length > 0);
  return (
    <div className="grid min-w-0 grid-cols-1 gap-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid gap-1">
          <h1>Keyword research</h1>
          <p className="text-[13px] text-muted-foreground">
            DataForSEO · Google ·{" "}
            {new Intl.DisplayNames(["en"], { type: "language" }).of(
              data.language,
            )}
            {data.domain && " · " + data.domain}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Country value={country} />
          {!busy && ready && (
            <RunResearch
              key={data.quote}
              data={data}
              path={path}
              project={project.name}
            />
          )}
        </div>
      </header>
      {run && <ResearchStatus run={run} />}
      {!busy && !ready && blocked && (
        <Prerequisite
          reason={blocked}
          workspace={workspace}
          project={project}
        />
      )}
      {keywords.length ? (
        <KeywordResults data={data} />
      ) : (
        seeds.length > 0 && (
          <Card className="px-5">
            <div className="grid gap-1 border-b pb-4">
              <h2>Starting keywords</h2>
              <p className="text-[13px] text-muted-foreground">
                Pedicule chose these terms for {project.name}. Research adds
                related searches, monthly volume, difficulty and intent.
              </p>
            </div>
            <StartingTerms seeds={seeds} />
          </Card>
        )
      )}
    </div>
  );
}
