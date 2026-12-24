"use client";

import {
  contentBrief,
  type ContentBrief,
  type QueueItem,
  type WritingReport,
} from "@repo/contracts";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  DetailSheet,
  DetailContent,
  DetailHeader,
} from "@/components/ui/detail-sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Outside } from "../../insights/sources/common";
import { PagePreview } from "../page-preview";
import { time, usd } from "../providers/format";
import { topicActions } from "./opportunities";
import { Evidence, Section } from "./opportunity-evidence";
import { Research, ResearchBadge } from "./research";
import { Draft, DraftBadge, draftFor } from "./draft";
import type { WritingConnection } from "./writing";

function Plan({
  brief,
  estimate,
}: {
  brief: ContentBrief;
  estimate: WritingReport["estimate"];
}) {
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
  const plan =
    brief.research?.status === "ready" ? brief.research.details?.plan : null;
  return (
    <>
      <div className="grid gap-1 rounded-lg bg-muted px-4 py-3">
        <strong>Objective</strong>
        <p>{plan?.intent ?? topic.nextStep}</p>
      </div>
      <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2">
        <dt className="text-muted-foreground">Audience</dt>
        <dd>
          {plan?.reader || audience.join(", ") || "No audience identified"}
        </dd>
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
        <dd>{usd(brief.estimatedCostMicros)} · Saved evidence</dd>
        {estimate &&
          ["create", "refresh", "improve"].includes(topic.action) && (
            <>
              <dt className="text-muted-foreground">Draft estimate</dt>
              <dd>
                {estimate.model} · {usd(estimate.managed)} standard
                {estimate.batch !== undefined &&
                  " · " + usd(estimate.batch) + " batch"}
              </dd>
            </>
          )}
      </dl>
      {destination && (
        <PagePreview
          url={destination}
          scope={new URLSearchParams({
            workspace: brief.workspaceId,
            project: brief.projectId,
          }).toString()}
        />
      )}
      {plan?.passage && (
        <Section
          title="Passage to replace"
          caption="Matched to a single passage on the destination page."
        >
          <blockquote className="whitespace-pre-line border-l-2 pl-3 text-muted-foreground">
            {plan.passage}
          </blockquote>
        </Section>
      )}
      {plan ? (
        <Section
          title="Reviewed outline"
          caption={plan.format + " · About " + plan.targetWords + " words"}
        >
          <strong>{plan.title}</strong>
          <p>{plan.contribution}</p>
          {plan.contributionType && plan.contributionSection && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <Badge variant="outline" className="capitalize">{plan.contributionType.replaceAll("_"," ")}</Badge>
              <span>Section {plan.contributionSection} · Supporting quotes {plan.evidence.map(id=>"#"+id).join(", ")}</span>
            </div>
          )}
          <ol className="grid list-decimal gap-3 pl-5 marker:text-muted-foreground">
            {plan.sections.map((part) => (
              <li key={part.heading}>
                <strong>{part.heading}</strong>
                <p>{part.purpose}</p>
                <p className="text-xs text-muted-foreground">
                  Research · {part.factIds.map((id) => "#" + id).join(", ")}
                </p>
              </li>
            ))}
          </ol>
          <p className="text-muted-foreground">{plan.voice}</p>
        </Section>
      ) : (
        <Section title="Proposed outline">
          <ol className="grid list-decimal gap-2 pl-5 marker:text-muted-foreground">
            {outline.map((part, i) => (
              <li key={i}>{part}</li>
            ))}
          </ol>
        </Section>
      )}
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
        title="Brief authorization"
        caption={
          "Authorized by " +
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
  active,
  endpoint,
  item,
  scope,
  draft,
  connection,
}: {
  connection: WritingConnection;
  active: boolean;
  endpoint: string;
  item: QueueItem;
  scope: string;
  draft: ReturnType<typeof draftFor>;
}) {
  const [brief, setBrief] = useState<ContentBrief | null>(null);
  const [failed, setFailed] = useState(false);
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
      if (controller.signal.aborted) return;
      setBrief(snapshot);
      setFailed(false);
    }
    load().catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [endpoint, item.id, item.research]);

  if (failed)
    return (
      <SheetDescription role="alert" className="px-5 sm:px-7">
        Could not load this brief. Close it and try again.
      </SheetDescription>
    );
  if (!brief)
    return (
      <SheetDescription
        render={<div />}
        className="grid gap-3 px-5 sm:px-7"
        aria-label="Loading brief"
      >
        <Skeleton className="h-16" />
        <Skeleton className="h-28" />
        <Skeleton className="h-16" />
      </SheetDescription>
    );
  const panel =
    "min-h-0 overflow-y-auto overscroll-contain px-5 pt-5 pb-10 sm:px-7";
  return (
    <Tabs defaultValue="brief" className="min-h-0 flex-1 gap-0">
      <div className="flex flex-wrap items-center justify-between gap-1 border-b px-4 pb-1 sm:px-6">
        <TabsList
          aria-label="Brief view"
          variant="line"
          className="max-sm:[&>button]:px-1 max-sm:[&>button]:text-[13px]"
        >
          <TabsTrigger value="brief" className="px-2">
            Brief
          </TabsTrigger>
          <TabsTrigger value="evidence" className="px-2">
            Evidence
          </TabsTrigger>
          <TabsTrigger value="research" className="px-2">
            Research
          </TabsTrigger>
          <TabsTrigger value="draft" className="px-2">
            Draft
          </TabsTrigger>
        </TabsList>
        {item.state !== "dismissed" && (
          <Link
            className={buttonVariants({ variant: "ghost", size: "sm" })}
            title="Tracked action"
            prefetch={false}
            href={"/insights?" + scope + "&actions=1#action-" + item.actionId}
          >
            <span className="max-sm:sr-only">Tracked action</span>
            <ArrowUpRight aria-hidden />
          </Link>
        )}
      </div>
      <TabsContent value="brief" keepMounted className={panel}>
        <div className="grid grid-cols-1 gap-5">
          <SheetDescription className="text-foreground">
            {brief.topic.reason}
          </SheetDescription>
          <Plan brief={brief} estimate={draft.estimate} />
        </div>
      </TabsContent>
      <TabsContent value="evidence" keepMounted className={panel}>
        <div className="grid grid-cols-1 gap-5">
          <p>{brief.topic.reason}</p>
          <Evidence
            scope={scope}
            topic={brief.topic}
            data={brief.context}
            showScore
            period={brief}
          />
        </div>
      </TabsContent>
      <TabsContent value="research" keepMounted className={panel}>
        <Research active={active} item={item} sheet={brief.research} domain={brief.context.domain} />
      </TabsContent>
      <TabsContent value="draft" keepMounted className={panel}>
        <Draft
          draft={draft}
          brief={brief}
          connection={connection}
          researched={item.research === "ready"}
          active={active && item.state === "selected"}
        />
      </TabsContent>
    </Tabs>
  );
}

export function BriefSheet({
  active,
  item,
  scope,
  endpoint,
  open,
  writing,
  connection,
}: {
  connection: WritingConnection;
  item: QueueItem;
  writing: WritingReport;
  scope: string;
  endpoint: string;
  active: boolean;
  open: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [label, Icon] = topicActions[item.category];
  const selected = item.state === "selected";
  const draft = draftFor(writing, item.id);
  const latest = draft.revisions[0];
  const phase =
    selected && latest
      ? (latest.review?.status ?? "checking")
      : item.phase && item.phase !== "other"
        ? item.phase
        : item.state;
  return (
    <DetailSheet
      open={open}
      onOpenChange={(visible) => {
        const url = new URL(window.location.href);
        if (visible) url.searchParams.set("brief", item.id);
        else url.searchParams.delete("brief");
        window.history.replaceState(null, "", url);
      }}
    >
      <SheetTrigger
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
            {draft.run || draft.revisions.length ? (
              <DraftBadge
                draft={draft}
                active={active && selected && item.research === "ready"}
              />
            ) : (
              selected &&
              item.research && (
                <ResearchBadge status={item.research} active={active} />
              )
            )}
            {!selected && (
              <Badge className="capitalize" variant="secondary">
                {item.state}
              </Badge>
            )}
          </span>
        </span>
        <ChevronRight aria-hidden className="text-muted-foreground" />
      </SheetTrigger>
      <DetailContent initialFocus={heading}>
        <DetailHeader className="gap-3 border-b-0 pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">
              <Icon aria-hidden data-icon="inline-start" />
              {label}
            </Badge>
            <span className="text-xs text-muted-foreground first-letter:uppercase">
              {phase} · {item.score} pts
            </span>
          </div>
          <SheetTitle ref={heading} tabIndex={-1}>
            {item.title}
          </SheetTitle>
        </DetailHeader>
        <BriefBody
          active={active}
          item={item}
          endpoint={endpoint}
          scope={scope}
          draft={draft}
          connection={connection}
        />
      </DetailContent>
    </DetailSheet>
  );
}
