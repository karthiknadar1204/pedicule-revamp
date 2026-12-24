import { routeSupplier } from "@repo/contracts";
import type {
  ArticleReceipt,
  ArticleRevision,
  ContentBrief,
  ResearchSheet,
  WritingReport,
  WritingRun,
} from "@repo/contracts";
import {
  Check,
  CircleCheck,
  Columns2,
  Eye,
  FileText,
  LoaderCircle,
  PenLine,
  RotateCw,
  TriangleAlert,
} from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ArticleEditor, Inline } from "./article-editor";
import { NativePage } from "./native-page";
import {
  ArticleComparison,
  RevisionSelect,
  PageComparison,
} from "./article-comparison";
import { Outside } from "../../insights/sources/common";
import { suppliers, time, usd } from "../providers/format";
import { Section } from "./opportunity-evidence";
import { inFlight, useSaveWriting, type WritingConnection } from "./writing";

const methods = {
  managed: "Standard",
  batch: "Batch",
  agent: "Connected agent",
  manual: "Manual edit",
  repair: "Automatic repair",
};
function receiptLabel(receipt: ArticleReceipt) {
  const provider = routeSupplier.safeParse(receipt.supplier);
  const label = provider.success ? suppliers[provider.data] : receipt.supplier;
  return [label, receipt.model, usd(receipt.costMicros)]
    .filter(Boolean)
    .join(" · ");
}
const reviews = {
  checking: ["Checking draft", LoaderCircle, "text-chart-2"],
  blocked: ["Blocked", TriangleAlert, "text-chart-4"],
  ready: ["Ready to publish", CircleCheck, "text-chart-3"],
  approval: ["Needs approval", FileText, "text-chart-2"],
  approved: ["Approved", CircleCheck, "text-chart-3"],
} as const;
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
  return {
    revisions,
    run,
    mode: report.mode,
    estimate:
      report.mode === "monthly" ? report.activeEstimate : report.estimate,
    next: id === report.nextId,
    manage: report.manage,
  };
}

type DraftData = ReturnType<typeof draftFor>;

export function DraftBadge({
  draft,
  active,
}: {
  draft: DraftData;
  active: boolean;
}) {
  const { run, revisions } = draft;
  const last = revisions[0];
  if (run && inFlight(run))
    return (
      <Badge variant="secondary" className="text-chart-2">
        <LoaderCircle className="motion-safe:animate-spin" />
        {states[run.status]}
      </Badge>
    );
  if (last) {
    const [label, Icon, color] = active
      ? reviews[last.review?.status ?? "checking"]
      : (["Draft", FileText, "text-muted-foreground"] as const);
    return (
      <Badge variant="secondary" className={color}>
        <Icon />
        {label} · v{last.revision}
      </Badge>
    );
  }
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
      ? "This brief is next in the writing queue."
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
        <p>Check the provider receipt before starting another draft.</p>
      ) : run.error ? (
        <p>{run.error}</p>
      ) : (
        inFlight(run) && (
          <p>You can close this brief while writing continues.</p>
        )
      )}
      <span className="text-xs text-muted-foreground">
        {time(run.createdAt)}
        {run.receipt && " · " + receiptLabel(run.receipt)}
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
  const selected = ids.flatMap((id) => pages[id - 1] ?? []);
  const used = new Map(selected.map(({ url, title }) => [url, title]));
  const quotes = selected.filter((page) => page.quote);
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
      {!!quotes.length && (
        <details className="basis-full">
          <summary>Supporting quotes ({quotes.length})</summary>
          {quotes.map(({ quote, url }, i) => (
            <blockquote
              key={i}
              className="mt-2 border-l-2 pl-3 text-[13px] leading-5"
            >
              <p className="text-foreground">{quote}</p>
              <cite className="text-xs not-italic">
                {new URL(url).hostname}
              </cite>
            </blockquote>
          ))}
        </details>
      )}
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
  const pages = sources.map((source, i) => ({
    ...source,
    quote:
      source.quote ??
      (brief.research?.createdAt === researchAt
        ? brief.research.facts[i]?.quote
        : undefined),
  }));
  return (
    <>
      {brief.destination && (
        <PageComparison value={value} brief={brief} url={brief.destination} />
      )}
      <article className="grid min-w-0 grid-cols-1 gap-6 border-t pt-5 text-[15px] leading-7">
        <header className="grid gap-3">
          <h2 className="text-xl leading-tight tracking-tight sm:text-2xl">
            {article.title}
          </h2>
          <p>
            <Inline text={article.introduction} />
          </p>
        </header>
        {article.sections.map(
          ({ heading, paragraphs, factIds, linkIds }, index) => (
            <section className="grid min-w-0 grid-cols-1 gap-3" key={index}>
              <h3 className="text-lg leading-snug">{heading}</h3>
              {paragraphs.map((text, i) => (
                <p key={i}>
                  <Inline text={text} />
                </p>
              ))}
              <References label="Sources" ids={factIds} pages={pages} />
              <References label="Internal links" ids={linkIds} pages={links} />
            </section>
          ),
        )}
      </article>
      <Section title="Page metadata">
        <p>{article.description}</p>
        <p className="text-[13px] text-muted-foreground">
          {value.review?.canonical ? (
            <>
              Canonical URL ·{" "}
              {brief.destination ? (
                <Outside href={value.review.canonical} />
              ) : (
                value.review.canonical
              )}
            </>
          ) : brief.destination ? (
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
        <Section title="Provider receipt" caption={receiptLabel(receipt)}>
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

function Review({
  value,
  active,
  latest,
  fresh,
  children,
}: {
  value: ArticleRevision;
  active: boolean;
  latest: boolean;
  fresh: boolean;
  children: ReactNode;
}) {
  const { review, checks } = value;
  const history = !latest || !active;
  const status = review?.status ?? "checking";
  const [label, Icon, color] = reviews[status];
  const previous = review?.passes.slice(0, -1) ?? [];
  const issues =
    status === "blocked" && review
      ? [...new Set(review.passes.flat())]
      : (review?.passes.at(-1) ?? checks);
  const historical = !latest ? "Earlier revision" : "Inactive brief";
  return (
    <Card size="sm" className="gap-2 px-4 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="status" className="grid gap-1">
          {history ? (
            <strong>
              {historical}
              {review?.checkedAt &&
                (status === "blocked" ? " · Blocked" : " · Checks passed")}
            </strong>
          ) : !fresh ? (
            <strong className="text-chart-4">Current sources required</strong>
          ) : (
            <strong className={"flex items-center gap-1.5 " + color}>
              <Icon
                className={
                  status === "checking" ? "motion-safe:animate-spin" : ""
                }
                size={15}
              />
              {label}
            </strong>
          )}
          {review?.checkedAt && (
            <span className="text-xs text-muted-foreground">
              Checked {time(review.checkedAt)}
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5">{children}</div>
      </div>
      {!fresh && !history && (
        <p>
          Use the latest research to update this draft before it can proceed.
        </p>
      )}
      {issues.map((issue, i) => (
        <p key={i}>{issue}</p>
      ))}
      {review?.evidence && (
        <details className="group border-t pt-3">
          <summary className="cursor-pointer font-medium">
            Evidence review · {review.evidence.claims.length} statements
          </summary>
          <p className="mt-3">{review.evidence.summary}</p>
          <p className="mb-3 mt-1 text-xs text-muted-foreground">
            {review.evidence.model}
          </p>
          {review.evidence.claims.map((claim, i) => (
            <div className="grid gap-1.5 border-t py-3" key={i}>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <Badge variant="secondary">
                  {claim.verdict === "advice" ? "Guidance" : claim.verdict}
                </Badge>
                {claim.location}
              </div>
              <p className="font-medium">{claim.statement}</p>
              <p className="text-muted-foreground">{claim.reason}</p>
              {claim.sources.map((source, j) => (
                <blockquote key={j} className="border-l-2 pl-3">
                  {source.quote}
                  <div>
                    <Outside href={source.url} />
                  </div>
                </blockquote>
              ))}
            </div>
          ))}
        </details>
      )}
      {!!previous.length && (
        <details className="text-muted-foreground">
          <summary className="cursor-pointer">
            Repair history · {previous.length + 1} passes
          </summary>
          {previous.map((list, i) => (
            <div key={i} className="mt-2 grid gap-1 border-l-2 pl-3">
              <strong>Pass {i + 1}</strong>
              {list.map((issue, j) => (
                <p key={j}>{issue}</p>
              ))}
            </div>
          ))}
        </details>
      )}
    </Card>
  );
}

export function Draft({
  draft,
  brief,
  active,
  researched,
  connection,
}: {
  draft: DraftData;
  brief: ContentBrief;
  active: boolean;
  researched: boolean;
  connection: WritingConnection;
}) {
  const { revisions, run, manage } = draft;
  const [selected, select] = useState<string | null>(null);
  const [compare, setCompare] = useState(false);
  const [edit, setEdit] = useState<{
    value: ArticleRevision;
    research: ResearchSheet;
  } | null>(null);
  const { pending, error, submit } = useSaveWriting(connection);
  const top = useRef<HTMLDivElement>(null);
  const current =
    revisions.find((item) => item.id === selected) ?? revisions[0];
  if (!current)
    return run ? (
      <Progress run={run} />
    ) : (
      <p className="text-muted-foreground">
        <Empty draft={draft} brief={brief} active={active} />
      </p>
    );
  const latest = current === revisions[0];
  const previous = revisions.filter((r) => r.revision < current.revision);
  const research =
    researched && brief.research?.status === "ready" ? brief.research : null;
  const writable = manage && active && latest ? research : null;
  const head = revisions[0];
  const status = current.review?.status;
  function reset() {
    select(null);
    setCompare(false);
    setEdit(null);
    top.current?.scrollIntoView({ block: "start" });
  }

  if (edit)
    return (
      <div ref={top} className="scroll-mt-5">
        <ArticleEditor
          value={edit.value}
          research={edit.research}
          pending={pending}
          stale={
            edit.value.id !== current.id ||
            edit.research.createdAt !== writable?.createdAt
          }
          error={error}
          save={(article) =>
            submit(
              {
                op: "edit",
                article,
                revisionId: edit.value.id,
                researchAt: edit.research.createdAt,
              },
              reset,
            )
          }
          cancel={reset}
        />
      </div>
    );

  function act(op: "approve" | "recheck") {
    if (current) submit({ op, revisionId: current.id }, reset);
  }

  return (
    <div ref={top} className="grid min-w-0 scroll-mt-5 grid-cols-1 gap-4">
      {run && run.status !== "completed" && <Progress run={run} />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {revisions.length > 1 ? (
            <RevisionSelect
              label="Draft revision"
              revisions={revisions}
              value={current}
              select={(id) => {
                select(id === revisions[0]?.id ? null : id);
                setCompare(false);
              }}
            />
          ) : (
            <Badge variant="outline">Revision {current.revision}</Badge>
          )}
          {!!previous.length && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setCompare(!compare)}
            >
              {compare ? (
                <>
                  <Eye />
                  Preview
                </>
              ) : (
                <>
                  <Columns2 />
                  Compare
                </>
              )}
            </Button>
          )}
        </div>
        <span className="text-xs wrap-anywhere text-muted-foreground">
          {methods[current.method]} · {time(current.createdAt)}
          {current.receipt && " · " + receiptLabel(current.receipt)}
        </span>
      </div>
      {compare && previous.length ? (
        <ArticleComparison current={current} previous={previous} />
      ) : (
        <>
          <Review
            value={current}
            active={active}
            latest={latest}
            fresh={!!research}
          >
            {manage &&
              active &&
              !latest &&
              head &&
              research?.createdAt === current.researchAt && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() =>
                    submit(
                      {
                        op: "edit",
                        revisionId: head.id,
                        researchAt: current.researchAt,
                        article: current.article,
                      },
                      reset,
                    )
                  }
                >
                  <RotateCw /> Restore as new revision
                </Button>
              )}
            {writable && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() =>
                    setEdit({ value: current, research: writable })
                  }
                >
                  <PenLine />
                  Edit draft
                </Button>
                {(status === "blocked" || status === "ready") && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() => act("recheck")}
                  >
                    <RotateCw />
                    Recheck
                  </Button>
                )}
                {status === "approval" && (
                  <Button
                    size="sm"
                    disabled={pending}
                    onClick={() => act("approve")}
                  >
                    <Check />
                    Approve revision
                  </Button>
                )}
              </>
            )}
          </Review>
          {error && (
            <p role="alert" className="text-chart-4">
              {error}
            </p>
          )}
          {active && latest && (
            <NativePage
              key={current.id + status}
              revisionId={current.id}
              workspaceId={brief.workspaceId}
              projectId={brief.projectId}
            />
          )}
          <Preview value={current} brief={brief} />
        </>
      )}
    </div>
  );
}
