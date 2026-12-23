import {
  articleChecks,
  type ArticleRevision,
  type ContentBrief,
  type WritingReport,
  type WritingRun,
} from "@repo/contracts";
import { FileText, LoaderCircle, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Outside } from "../../insights/sources/common";
import { time, usd } from "../providers/format";
import { Section } from "./opportunity-evidence";
import { inFlight } from "./writing";

const methods = {
  managed: "OpenAI",
  batch: "OpenAI Batch",
  agent: "Connected agent",
};
const states = {
  planned: "Draft queued",
  sending: "Writing draft",
  batch: "Batch in progress",
  failed: "Writing failed",
  uncertain: "Charge unconfirmed",
  stopped: "Writing stopped",
  completed: "Draft saved",
};

export function draftFor(report: WritingReport, id: string) {
  const revisions = report.revisions
    .filter((row) => row.briefId === id)
    .sort((a, b) => b.revision - a.revision);
  const run = report.runs
    .filter((row) => row.briefId === id)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
  return { revisions, run, mode: report.mode, next: id === report.nextId };
}

type DraftData = ReturnType<typeof draftFor>;

export function DraftBadge({ draft }: { draft: DraftData }) {
  const { run, revisions } = draft;
  const last = revisions[0];
  if (run && inFlight(run))
    return (
      <Badge variant="secondary" className="text-chart-2">
        <LoaderCircle className="motion-safe:animate-spin" />
        {states[run.status]}
      </Badge>
    );
  if (last)
    return (
      <Badge
        variant="secondary"
        className={last.checks.length ? "text-chart-4" : "text-chart-3"}
      >
        <FileText />
        Draft v{last.revision}
      </Badge>
    );
  return (
    run && (
      <Badge variant="secondary" className="text-chart-4">
        {states[run.status]}
      </Badge>
    )
  );
}

function Empty({
  draft,
  brief,
  active,
}: {
  draft: DraftData;
  brief: ContentBrief;
  active: boolean;
}) {
  if (!active) return "No saved draft. This brief is inactive.";
  if (!["create", "improve", "refresh"].includes(brief.topic.action))
    return "This task does not require an article.";
  if (brief.research?.status !== "ready")
    return "This brief needs current research before writing can start.";
  if (draft.mode === "off")
    return "No draft yet. The workspace owner can enable writing in the queue’s writing settings.";
  if (draft.mode === "monthly")
    return draft.next
      ? "This brief is next in line, subject to the monthly budget."
      : "Waiting for the next eligible writing slot.";
  return "A connected agent with draft permission can submit an article for this brief.";
}

function Progress({ run }: { run: WritingRun }) {
  return (
    <Card role="status" className="gap-1 px-4" size="sm">
      <strong>
        {states[run.status]} · {methods[run.method]}
      </strong>
      {run.status === "uncertain" ? (
        <p>Check the provider receipt before approving another draft.</p>
      ) : run.error ? (
        <p>{run.error}</p>
      ) : (
        inFlight(run) && (
          <p>You can close this brief while writing continues.</p>
        )
      )}
      <span className="text-xs text-muted-foreground">
        {time(run.createdAt)}
        {run.receipt && " · " + usd(run.receipt.costMicros)}
      </span>
    </Card>
  );
}

function References({
  ids,
  pages,
  label,
}: {
  ids: number[];
  pages: ArticleRevision["sources"];
  label: string;
}) {
  const used = new Map<string, string>();
  for (const id of ids) {
    const page = pages[id - 1];
    if (page) used.set(page.url, page.title);
  }
  if (!used.size) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span>{label}</span>
      {Array.from(used, ([href, title]) => (
        <Outside
          key={href}
          href={href}
          label={
            label === "Sources"
              ? new URL(href).hostname.replace(/^www\./, "")
              : title || href
          }
        />
      ))}
    </div>
  );
}

function Preview({
  value,
  brief,
}: {
  value: ArticleRevision;
  brief: ContentBrief;
}) {
  const { article, plan, receipt, sources, links, researchAt } = value;
  const outdated =
    brief.research?.createdAt !== researchAt ||
    brief.research.status !== "ready";
  const checks = outdated ? value.checks : articleChecks(brief, article);
  return (
    <>
      <div className="grid gap-1.5 text-[13px]">
        {outdated && (
          <p className="text-chart-4">
            This revision uses earlier research. Recheck its sources before
            publishing.
          </p>
        )}
        {checks.length ? (
          <>
            <strong className="flex items-center gap-1.5 text-chart-4">
              <TriangleAlert size={15} /> Needs review
            </strong>
            {checks.map((issue) => (
              <p key={issue}>{issue}</p>
            ))}
          </>
        ) : (
          !outdated && (
            <p className="text-muted-foreground">
              Initial checks passed. Editorial review is pending.
            </p>
          )
        )}
      </div>
      <article className="grid min-w-0 grid-cols-1 gap-6 border-t pt-5 text-[15px] leading-7">
        <header className="grid gap-3">
          <h2 className="text-xl leading-tight tracking-tight sm:text-2xl">
            {article.title}
          </h2>
          <p>{article.introduction}</p>
        </header>
        {article.sections.map(
          ({ heading, paragraphs, factIds, linkIds }, index) => (
            <section className="grid min-w-0 grid-cols-1 gap-3" key={index}>
              <h3 className="text-lg leading-snug">{heading}</h3>
              {paragraphs.map((text, i) => (
                <p key={i}>{text}</p>
              ))}
              <References label="Sources" ids={factIds} pages={sources} />
              <References label="Internal links" ids={linkIds} pages={links} />
            </section>
          ),
        )}
      </article>
      <Section title="Page metadata">
        <p>{article.description}</p>
        <p className="text-[13px] text-muted-foreground">
          {brief.destination ? (
            <>
              Existing page · <Outside href={brief.destination} />
            </>
          ) : (
            <>
              Suggested slug · <code>{article.slug}</code>
            </>
          )}
        </p>
      </Section>
      <Section
        title="Writing plan"
        caption={plan.format + " · Research from " + time(researchAt)}
      >
        <p>{plan.intent}</p>
        <ol className="grid list-decimal gap-1 pl-5 marker:text-muted-foreground">
          {plan.sections.map((text, i) => (
            <li key={i}>{text}</li>
          ))}
        </ol>
        <p>{plan.contribution}</p>
      </Section>
      {receipt && (
        <Section
          title="Provider receipt"
          caption={receipt.model + " · " + usd(receipt.costMicros)}
        >
          <p className="text-[13px]">
            {receipt.inputTokens} input tokens · {receipt.cachedTokens} cached ·{" "}
            {receipt.outputTokens} output tokens
          </p>
          <code className="text-xs text-muted-foreground">
            {receipt.responseId}
          </code>
        </Section>
      )}
    </>
  );
}

export function Draft({
  draft,
  brief,
  active,
}: {
  draft: DraftData;
  brief: ContentBrief;
  active: boolean;
}) {
  const { revisions, run } = draft;
  const [selected, select] = useState<string | null>(null);
  const current =
    revisions.find((item) => item.id === selected) ?? revisions[0];
  const options = revisions.map((item) => ({
    value: item.id,
    label: "Revision " + item.revision,
  }));
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4">
      {run && run.status !== "completed" && <Progress run={run} />}
      {current ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            {options.length > 1 ? (
              <Select items={options} value={current.id} onValueChange={select}>
                <SelectTrigger size="sm" aria-label="Draft revision">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {options.map(({ value, label }) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Badge variant="outline">Revision {current.revision}</Badge>
            )}
            <span className="text-xs text-muted-foreground">
              {methods[current.method]} · {time(current.createdAt)} ·{" "}
              {usd(current.receipt?.costMicros ?? 0)}
            </span>
          </div>
          <Preview value={current} brief={brief} />
        </>
      ) : (
        !run && (
          <p className="text-muted-foreground">
            <Empty draft={draft} brief={brief} active={active} />
          </p>
        )
      )}
    </div>
  );
}
