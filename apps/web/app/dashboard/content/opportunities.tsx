"use client";

import type {
  Opportunity,
  OpportunityAction,
  OpportunityReport,
} from "@repo/contracts";
import {
  ChevronRight,
  CircleDashed,
  FilePlus2,
  FilePenLine,
  Layers,
  Link2,
  RefreshCw,
  SquareArrowOutUpRight,
  Wrench,
  Puzzle,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DetailBody,
  DetailContent,
  DetailHeader,
  DetailSheet,
} from "@/components/ui/detail-sheet";
import {
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Country } from "./country";
import { Evidence } from "./opportunity-evidence";

export const topicActions = {
  create: ["New article", FilePlus2],
  improve: ["Improve page", FilePenLine],
  consolidate: ["Review overlap", Layers],
  refresh: ["Refresh article", RefreshCw],
  link: ["Internal links", Link2],
  tool: ["Evaluate tool", Wrench],
  external: ["External coverage", SquareArrowOutUpRight],
  gap: ["Product gap", Puzzle],
  defer: ["Deferred", CircleDashed],
} satisfies Record<OpportunityAction, [string, LucideIcon]>;

function recommended({ action }: Opportunity) {
  return action !== "gap" && action !== "defer";
}

function Topic({
  topic,
  scope,
  data,
}: {
  topic: Opportunity;
  scope: string;
  data: OpportunityReport;
}) {
  const [label, Icon] = topicActions[topic.action];
  const active = recommended(topic);
  const heading = useRef<HTMLHeadingElement>(null);
  const primary = topic.keywords[0];
  const count = topic.questions.length;
  const summary = [
    count && (count === 1 ? "1 buyer question" : count + " buyer questions"),
    primary &&
      primary.keyword.toLowerCase() !== topic.title.toLowerCase() &&
      (primary.volume != null || primary.difficulty != null) &&
      "“" + primary.keyword + "”",
    primary?.volume != null &&
      primary.volume.toLocaleString("en") + " monthly searches",
    primary?.difficulty != null && "Difficulty " + primary.difficulty + "/100",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <DetailSheet>
      <SheetTrigger
        render={
          <Button
            variant="ghost"
            aria-label={"Inspect " + topic.title}
            className="grid h-auto w-full grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2 rounded-none border-0 px-5 py-4 text-left font-normal whitespace-normal focus-visible:ring-inset md:grid-cols-[minmax(0,1fr)_10rem_5rem_auto]"
          />
        }
      >
        <span className="grid min-w-0 gap-1 wrap-anywhere max-md:col-span-2 max-md:row-start-2">
          <strong className="text-[15px] leading-5">{topic.title}</strong>
          <span className="line-clamp-2 text-[13px] leading-5 text-muted-foreground">
            {topic.reason}
          </span>
          {summary && (
            <span className="mt-0.5 text-xs text-muted-foreground">
              {summary}
            </span>
          )}
        </span>
        <span className="flex items-center gap-2 text-[13px]">
          <Icon
            aria-hidden
            className={
              active
                ? "text-chart-3"
                : topic.action === "gap"
                  ? "text-chart-4"
                  : "text-muted-foreground"
            }
          />
          {label}
        </span>
        <span className="text-right text-[13px] max-md:col-start-2 max-md:row-start-1">
          {active && (
            <>
              <strong>{topic.score.toLocaleString("en")}</strong>{" "}
              <span className="text-muted-foreground">pts</span>
            </>
          )}
        </span>
        <ChevronRight
          aria-hidden
          className="text-muted-foreground max-md:hidden"
        />
      </SheetTrigger>
      <DetailContent initialFocus={heading}>
        <DetailHeader>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">
              <Icon aria-hidden data-icon="inline-start" />
              {label}
            </Badge>
            <span className="text-xs text-muted-foreground">
              {data.country}
            </span>
          </div>
          <SheetTitle ref={heading} tabIndex={-1} className="outline-none">
            {topic.title}
          </SheetTitle>
        </DetailHeader>
        <DetailBody>
          <SheetDescription className="text-foreground">
            {topic.reason}
          </SheetDescription>
          <div className="grid gap-1 rounded-lg bg-muted px-4 py-3">
            <h3>Next step</h3>
            <p>{topic.nextStep}</p>
          </div>
          {topic.assessment && (
            <div className="grid gap-2 border-y py-4">
              <h3>Audience and coverage</h3>
              <p className="text-sm text-muted-foreground">
                {topic.assessment.audience} · {topic.assessment.intent}
              </p>
              <p>{topic.assessment.coverageGap}</p>
              {topic.assessment.competitor && (
                <p className="text-xs text-muted-foreground">
                  Compared with {topic.assessment.competitor}
                </p>
              )}
              <p className="text-xs tabular-nums text-muted-foreground">
                Audience fit {Math.round(topic.assessment.fit * 100)}% · Lasting
                relevance {Math.round(topic.assessment.evergreen * 100)}% ·
                Promotion risk {Math.round(topic.assessment.pitch * 100)}%
              </p>
            </div>
          )}
          <Evidence
            scope={scope}
            topic={topic}
            data={data}
            showScore={active}
          />
        </DetailBody>
      </DetailContent>
    </DetailSheet>
  );
}

export function Opportunities({
  scope,
  data,
}: {
  scope: string;
  data: OpportunityReport;
}) {
  const [selected, setSelected] = useState(
    data.topics.some(recommended) ? "Recommended" : "All topics",
  );
  const { topics, country, domain, questionCount, keywordCount } = data;
  const updates = topics.filter(recommended);
  const gaps = topics.filter((topic) => topic.action === "gap");
  const deferred = topics.filter((topic) => topic.action === "defer");
  const groups = [
    { name: "All topics", items: [...updates, ...gaps, ...deferred] },
    { name: "Recommended", items: updates },
    { name: "Product gaps", items: gaps },
    { name: "Deferred", items: deferred },
  ];
  const visible =
    groups.find((group) => group.name === selected)?.items ?? topics;
  const setup = "/content?" + scope;
  const research = setup + "&view=keywords&country=" + country;
  return (
    <div className="grid min-w-0 grid-cols-1 gap-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid gap-1">
          <h1>Opportunities</h1>
          <p className="text-[13px] wrap-anywhere text-muted-foreground">
            {domain && domain + " · "}
            {questionCount} buyer{" "}
            {questionCount === 1 ? "question" : "questions"} · {keywordCount}{" "}
            {keywordCount === 1 ? "keyword" : "keywords"} · {data.pages}{" "}
            {data.pages === 1 ? "page" : "pages"}
          </p>
        </div>
        <Country value={country} />
      </header>
      {(!data.crawledAt || !data.researchedAt || !topics.length) && (
        <Card className="flex-row flex-wrap items-center justify-between gap-3 px-5">
          <p className="min-w-0 flex-[1_1_240px] text-[13px] text-muted-foreground">
            {!data.crawledAt
              ? "Finish website setup and scan your pages to check what they already cover."
              : !data.researchedAt
                ? "Research keywords in this country to include search demand and difficulty."
                : "No matching topics yet. Review your active buyer questions and keyword research."}
          </p>
          <Link
            prefetch={false}
            className={buttonVariants({ variant: "outline" })}
            href={!data.crawledAt ? setup : research}
          >
            {!data.crawledAt ? "Content setup" : "Keyword research"}
          </Link>
        </Card>
      )}
      {!!topics.length && (
        <Card className="min-w-0 gap-0 py-0">
          <div
            role="group"
            aria-label="Topic filters"
            className="flex flex-wrap items-center gap-1 border-b p-3"
          >
            {groups.map(({ name, items }) => (
              <Button
                key={name}
                size="sm"
                variant={selected === name ? "secondary" : "ghost"}
                aria-pressed={selected === name}
                disabled={!items.length}
                onClick={() => setSelected(name)}
              >
                {name}
                <span aria-hidden className="text-xs text-muted-foreground">
                  {items.length}
                </span>
              </Button>
            ))}
          </div>
          <ul aria-label={selected} className="divide-y">
            {visible.map((topic) => (
              <li key={topic.id}>
                <Topic topic={topic} scope={scope} data={data} />
              </li>
            ))}
          </ul>
          <p className="border-t px-5 py-3 text-xs leading-5 text-muted-foreground">
            Higher scores come first. Open a topic to inspect the evidence
            behind its recommendation.
          </p>
        </Card>
      )}
    </div>
  );
}
