"use client";

import {
  contentBrief,
  type ContentBrief,
  type QueueItem,
} from "@repo/contracts";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Outside } from "../../insights/sources/common";
import { time, usd } from "../providers/format";
import { topicActions } from "./opportunities";
import { Evidence, Section } from "./opportunity-evidence";

function Plan({ brief }: { brief: ContentBrief }) {
  const {
    topic,
    audience,
    destination,
    outline,
    measurement,
    internalLinks,
    recentGuides,
    policy,
  } = brief;
  return (
    <>
      <div className="grid gap-1 rounded-lg bg-muted px-4 py-3">
        <strong>Objective</strong>
        <p>{topic.nextStep}</p>
      </div>
      <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2">
        <dt className="text-muted-foreground">Audience</dt>
        <dd>{audience.join(", ") || "No audience identified"}</dd>
        {topic.keywords.length > 0 && (
          <>
            <dt className="text-muted-foreground">Target keyword</dt>
            <dd>
              {topic.keywords[0]!.keyword} · {brief.country}
            </dd>
          </>
        )}
        <dt className="text-muted-foreground">Destination</dt>
        <dd>{destination ? <Outside href={destination} /> : "New page"}</dd>
        <dt className="text-muted-foreground">Brief cost</dt>
        <dd>{usd(brief.estimatedCostMicros)} · Saved research</dd>
      </dl>
      <Section title="Proposed outline">
        <ol className="grid list-decimal gap-2 pl-5 marker:text-muted-foreground">
          {outline.map((part, i) => (
            <li key={i}>{part}</li>
          ))}
        </ol>
      </Section>
      <Section title="Measurement plan">
        <p>{measurement}</p>
      </Section>
      {!!internalLinks.length && (
        <Section title="Suggested internal links">
          {internalLinks.map(({ url, title }) => (
            <div key={url}>
              <Outside href={url} label={title} />
            </div>
          ))}
        </Section>
      )}
      {!!recentGuides.length && (
        <Section
          title="Recent guides"
          caption="Check existing openings and headings for overlap."
        >
          {recentGuides.map(({ url, title, opening, headings }) => (
            <div key={url} className="grid gap-1">
              <div>
                <Outside href={url} label={title} />
              </div>
              {!!opening && <p>{opening}…</p>}
              {!!headings.length && (
                <p className="text-muted-foreground">{headings.join(" · ")}</p>
              )}
            </div>
          ))}
        </Section>
      )}
      <Section
        title="Automation policy"
        caption={
          "Briefs only · Authorized by " +
          policy.authorizedBy +
          " · " +
          time(policy.authorizedAt)
        }
      >
        <p>
          <Outside
            href={
              "https://github.com/" + policy.repository + "/tree/" + policy.sha
            }
            label={policy.repository}
          />{" "}
          · {policy.branch} · {policy.sha.slice(0, 8)}
        </p>
        <p className="text-xs text-muted-foreground">
          Saved {time(brief.createdAt)} · Policy v{policy.version}
        </p>
      </Section>
    </>
  );
}

function BriefBody({
  endpoint,
  item,
  scope,
}: {
  endpoint: string;
  item: QueueItem;
  scope: string;
}) {
  const [brief, setBrief] = useState<ContentBrief | null>(null);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState("Brief");
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const response = await fetch(endpoint + "/" + item.id, {
        cache: "no-store",
        redirect: "error",
        signal: controller.signal,
      });
      if (!response.ok) throw new Error();
      const snapshot = contentBrief.parse(await response.json());
      if (!controller.signal.aborted) setBrief(snapshot);
    }
    load().catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [endpoint, item.id]);

  if (failed)
    return (
      <DialogDescription role="alert">
        Could not load this brief. Close it and try again.
      </DialogDescription>
    );
  if (!brief)
    return (
      <DialogDescription
        render={<div />}
        className="grid gap-3"
        aria-label="Loading brief"
      >
        <Skeleton className="h-16" />
        <Skeleton className="h-28" />
        <Skeleton className="h-16" />
      </DialogDescription>
    );
  return (
    <div className="grid min-h-0 grid-cols-1 grid-rows-[auto_minmax(0,1fr)] gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
        <div role="group" aria-label="Brief view" className="flex gap-1">
          {["Brief", "Evidence"].map((label) => (
            <Button
              key={label}
              size="sm"
              variant={view === label ? "secondary" : "ghost"}
              aria-pressed={view === label}
              onClick={() => setView(label)}
            >
              {label}
            </Button>
          ))}
        </div>
        {item.state !== "dismissed" && (
          <Link
            className={buttonVariants({ variant: "ghost", size: "sm" })}
            prefetch={false}
            href={"/insights?" + scope + "&actions=1#action-" + item.actionId}
          >
            Tracked action <ArrowUpRight />
          </Link>
        )}
      </div>
      <div
        key={view}
        className="grid grid-cols-1 gap-4 overflow-y-auto overscroll-contain pr-1"
      >
        <DialogDescription>{brief.topic.reason}</DialogDescription>
        {view === "Brief" ? (
          <Plan brief={brief} />
        ) : (
          <Evidence
            scope={scope}
            topic={brief.topic}
            data={brief.context}
            showScore
            period={brief}
          />
        )}
      </div>
    </div>
  );
}

export function BriefDialog({
  item,
  scope,
  endpoint,
  open,
}: {
  item: QueueItem;
  scope: string;
  endpoint: string;
  open: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [label, Icon] = topicActions[item.category];
  const selected = item.state === "selected";
  return (
    <Dialog
      open={open}
      onOpenChange={(visible) => {
        const url = new URL(window.location.href);
        if (visible) url.searchParams.set("brief", item.id);
        else url.searchParams.delete("brief");
        window.history.replaceState(null, "", url);
      }}
    >
      <DialogTrigger
        render={
          <Button
            variant="ghost"
            aria-label={"Open brief for " + item.title}
            className="grid h-auto w-full min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] gap-3 rounded-none border-0 px-4 py-4 text-left whitespace-normal focus-visible:ring-inset sm:px-5"
          />
        }
      >
        <span className="grid size-8 place-items-center rounded-lg border bg-background/50 text-[13px] font-medium tabular-nums text-muted-foreground">
          {selected ? item.priority : <Icon aria-hidden />}
        </span>
        <span className="grid min-w-0 gap-1 wrap-anywhere">
          <strong className="text-[15px] leading-5">{item.title}</strong>
          <span className="flex flex-wrap items-center gap-1.5 text-xs font-normal text-muted-foreground">
            <Icon aria-hidden className="size-3.5" />
            {label} · {item.country} · {item.score} pts
            {!selected && (
              <Badge className="capitalize" variant="secondary">
                {item.state}
              </Badge>
            )}
          </span>
        </span>
        <ChevronRight aria-hidden className="text-muted-foreground" />
      </DialogTrigger>
      <DialogContent
        initialFocus={heading}
        className="max-h-[88dvh] grid-cols-1 grid-rows-[auto_minmax(0,1fr)] gap-3 p-5 text-[13px] leading-5 wrap-anywhere sm:max-w-2xl"
      >
        <div className="grid gap-3 pr-6">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">
              <Icon aria-hidden data-icon="inline-start" />
              {label}
            </Badge>
            <span className="capitalize text-muted-foreground">
              {item.state} · {item.score} pts
            </span>
          </div>
          <DialogTitle
            ref={heading}
            tabIndex={-1}
            className="text-xl leading-snug tracking-tight outline-none"
          >
            {item.title}
          </DialogTitle>
        </div>
        {open && <BriefBody item={item} endpoint={endpoint} scope={scope} />}
      </DialogContent>
    </Dialog>
  );
}
