"use client";

import type { ArticleCommand, ArticleDetail } from "@repo/contracts";
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  Check,
  FileText,
  History,
  Link2,
  ClipboardCheck,
  Pencil,
  PanelsTopLeft,
  ListTree,
  Search,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMutation } from "../mutation";
import { time, usd } from "../providers/format";
import { dateLabel } from "../search/performance";
import { active, modes } from "./article-controls";
import {
  Draft,
  Evidence,
  Plan,
  Receipts,
  Reference,
  stepTitle,
} from "./article-reader";
import { ArticleStatus } from "./articles";
import { Confirm } from "./controls";
import { Checks, Revisions } from "./editorial-report";
import { building, WebsitePreview } from "./native-preview";
import { ArticleEditor, type Edit } from "./article-editor";

const sections = [
  { key: "draft", name: "Draft", icon: FileText },
  { key: "review", name: "Review", icon: ClipboardCheck },
  { key: "preview", name: "Preview", icon: PanelsTopLeft },
  { key: "plan", name: "Plan", icon: ListTree },
  { key: "evidence", name: "Evidence", icon: BookOpen },
  { key: "activity", name: "Activity", icon: History },
] as const;

type Action = Exclude<Extract<ArticleCommand, { id: string }>, Edit>;
const prompts = {
  verify: [
    "Verify draft",
    "Run editorial checks and repair supported issues. Additional AI requests can use your provider credits.",
  ],
  implement: [
    "Build preview",
    "Build and check the article in isolation. Your AI provider may receive selected website code and screenshots and use provider credits. The repository and live website stay unchanged.",
  ],
  approve: [
    "Approve draft",
    "Approve this revision. With a connected repository, Pedicule can build an isolated preview and send selected website code and screenshots to your AI provider. This may use credits. The live website stays unchanged.",
  ],
  discard: [
    "Discard draft",
    "Remove this article from review and dismiss its topic. Its history stays available.",
  ],
  restore: [
    "Restore revision",
    "Save this version as a new revision. Verification and approval must be repeated.",
  ],
  resume: [
    "Resume article",
    "Continue from the last saved step. Further provider calls may use credits.",
  ],
  cancel: [
    "Cancel article",
    "Stop this article and pause automation. Provider requests already sent may still incur charges.",
  ],
} as const;
type Props = {
  id: string;
  path: string;
  list: string;
  editable: boolean;
  errors: Record<string, string>;
};

function CopyLink() {
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(""), 2500);
    return () => clearTimeout(timer);
  }, [message]);
  return (
    <Button
      size="sm"
      variant="outline"
      aria-live="polite"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(location.href);
          setMessage("Copied");
        } catch {
          setMessage("Copy the address in your browser");
        }
      }}
    >
      {message === "Copied" ? <Check /> : <Link2 />}
      <span className={message ? "" : "max-sm:sr-only"}>
        {message || "Copy link"}
      </span>
    </Button>
  );
}

function Review({
  data,
  path,
  editable,
  confirm,
  edit,
}: {
  edit: () => void;
  path: string;
  data: ArticleDetail;
  editable: boolean;
  confirm: (action: Action) => void;
}) {
  const params = useSearchParams();
  const { id, status, taskId, reason, nextAt, draft, plan, evidence } = data;
  const { implementation } = data;
  const inProgress = building(implementation);
  const approved = data.review === "approved" && !data.superseded;
  const showPreview = approved || !!implementation;
  const verifying = data.stage === "verify";
  const canChange =
    editable &&
    !inProgress &&
    status === "completed" &&
    !!draft &&
    !!plan &&
    !data.superseded &&
    data.review !== "discarded";
  const build =
    approved && canChange
      ? () => confirm({ action: "implement", id, updatedAt: data.updatedAt })
      : null;
  const visible = sections.filter(
    ({ key }) => key !== "preview" || showPreview,
  );
  const available = visible.filter(({ key }) =>
    key === "review"
      ? !!draft
      : key === "activity" || key === "preview" || data[key],
  );
  const tab =
    available.find((s) => s.key === params.get("tab"))?.key ??
    (approved && implementation ? "preview" : available[0]!.key);
  const panel = useRef<HTMLDivElement>(null);
  const offsets = useRef(new Map<string, number>());
  const title = data.title || data.keyword;
  const { preview } = data;
  const modified = preview?.modified ?? data.updatedAt;
  function change(value: string) {
    const url = new URL(location.href);
    url.searchParams.set("tab", value);
    offsets.current.set(tab, window.scrollY);
    window.history.replaceState(null, "", url);
    requestAnimationFrame(() =>
      window.scrollTo({
        top: offsets.current.get(value) ?? 0,
        behavior: "instant",
      }),
    );
  }
  return (
    <>
      <header className="grid gap-3">
        <h1 className="max-w-[40ch] text-[clamp(1.6rem,3vw,2.15rem)] leading-[1.2] font-semibold tracking-[-0.035em] text-balance">
          {title}
        </h1>
        <div
          aria-live="polite"
          className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-muted-foreground"
        >
          <ArticleStatus article={data} />
          {implementation && tab !== "preview" && (
            <Button
              variant="link"
              size="xs"
              className="h-auto px-0"
              onClick={() => change("preview")}
            >
              <PanelsTopLeft />{" "}
              {inProgress ? "Building preview" : "Website preview"}
            </Button>
          )}
          {data.revision && <span>Revision {data.revision}</span>}
          {data.score != null && (
            <Button
              size="xs"
              variant="link"
              className="h-auto px-0"
              onClick={() => change("review")}
            >
              Score {data.score}/100
            </Button>
          )}
          {title !== data.keyword && (
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <Search size={14} className="shrink-0" />
              {data.keyword}
            </span>
          )}
          {preview && (
            <span>
              {preview.words.toLocaleString("en")} words · {preview.minutes} min
              read
            </span>
          )}
          <time title={time(modified)} dateTime={modified}>
            Updated {dateLabel(modified)}
          </time>
        </div>
      </header>
      {(active(data) ||
        (reason &&
          !(tab === "review" && data.editorial?.revisions.at(-1)?.report))) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/30 p-4">
          <div className="grid min-w-0 flex-1 basis-60 gap-1">
            {active(data) && (
              <p className="font-medium">{stepTitle(data.step)}</p>
            )}
            {reason && <p className="text-muted-foreground">{reason}</p>}
            {status === "waiting" && nextAt && (
              <p>
                {taskId ? "Task expires" : "Next check"} · {time(nextAt)}
              </p>
            )}
            {taskId && (
              <p>
                Continue with CLI or MCP task <code>{taskId}</code>.
              </p>
            )}
          </div>
          {active(data) && editable && (
            <div className="flex flex-wrap gap-2">
              {(status === "failed" || status === "paused") && (
                <Button
                  size="sm"
                  onClick={() => confirm({ action: "resume", id })}
                >
                  {verifying ? "Resume verification" : "Resume article"}
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => confirm({ action: "cancel", id })}
              >
                {verifying ? "Stop verification" : "Cancel article"}
              </Button>
            </div>
          )}
        </div>
      )}
      <Tabs value={tab} onValueChange={change} className="min-w-0 gap-6">
        <div className="z-9 flex min-w-0 flex-wrap items-center justify-between gap-x-2 border-b bg-background sticky top-0 min-[801px]:top-[52px]">
          <TabsList
            aria-label="Article details"
            variant="line"
            className="-ml-1 w-full min-w-0 justify-between gap-0 overflow-x-auto px-0 group-data-horizontal/tabs:h-11 sm:w-auto lg:gap-1"
          >
            {visible.map(({ key, name, icon: Icon }) => (
              <TabsTrigger
                key={key}
                value={key}
                disabled={!available.some((s) => s.key === key)}
                className="min-w-fit flex-none px-0.5 text-xs group-data-horizontal/tabs:after:bottom-[-3px] group-data-[variant=line]/tabs-list:after:bg-chart-1 sm:px-2 sm:text-[13px]"
              >
                <Icon className="hidden sm:block" />
                {name}
              </TabsTrigger>
            ))}
          </TabsList>
          {canChange && (
            <div className="ml-auto flex gap-2 py-2">
              <Button size="sm" variant="outline" onClick={edit}>
                <Pencil /> Edit draft
              </Button>
              {build && !implementation && tab !== "preview" && (
                <Button size="sm" onClick={build}>
                  <PanelsTopLeft /> Build preview
                </Button>
              )}
              {data.review === "ready" ? (
                <Button
                  size="sm"
                  onClick={() =>
                    confirm({
                      action: "approve",
                      id,
                      updatedAt: data.updatedAt,
                    })
                  }
                >
                  <Check /> Approve draft
                </Button>
              ) : (
                data.review !== "approved" && (
                  <Button
                    size="sm"
                    onClick={() =>
                      confirm({
                        action: "verify",
                        id,
                        updatedAt: data.updatedAt,
                      })
                    }
                  >
                    <ClipboardCheck /> Verify draft
                  </Button>
                )
              )}
            </div>
          )}
        </div>
        {showPreview && (
          <TabsContent value="preview" className="min-w-0">
            {tab === "preview" && (
              <WebsitePreview
                key={implementation?.id}
                preview={implementation}
                base={path + "/" + id + "/implementation"}
                build={build}
              />
            )}
          </TabsContent>
        )}
        {tab !== "preview" && (
          <div className="grid min-w-0 items-start gap-8 min-[1100px]:grid-cols-[minmax(0,1fr)_15rem] min-[1300px]:gap-14">
            <div className="min-w-0" ref={panel}>
              <TabsContent value="draft">
                {tab === "draft" && draft && (
                  <Draft draft={draft} sheet={evidence} />
                )}
              </TabsContent>
              <TabsContent value="review">
                {tab === "review" && (
                  <Checks data={data} confirm={canChange ? confirm : null} />
                )}
              </TabsContent>
              <TabsContent value="plan">
                {tab === "plan" && plan && (
                  <Plan plan={plan} sheet={evidence} />
                )}
              </TabsContent>
              <TabsContent value="evidence">
                {tab === "evidence" && evidence && (
                  <Evidence sheet={evidence} />
                )}
              </TabsContent>
              <TabsContent value="activity">
                {tab === "activity" && (
                  <>
                    <Revisions
                      data={data}
                      restore={canChange ? confirm : null}
                    />
                    <Receipts article={data} />
                  </>
                )}
              </TabsContent>
            </div>
            <aside className="grid min-w-0 gap-6 text-[13px] min-[1100px]:sticky min-[1100px]:top-32 min-[1100px]:max-h-[calc(100dvh-9rem)] min-[1100px]:overflow-y-auto">
              {(tab === "draft" || tab === "plan") && (
                <Outline key={tab} panel={panel} />
              )}
              <section className="grid gap-3" aria-label="Article details">
                <h2 className="text-sm font-medium tracking-tight">
                  Article details
                </h2>
                <dl className="grid gap-2.5">
                  {[
                    ["Type", data.target ? "Page update" : "New article"],
                    [
                      "Writing mode",
                      modes.find((m) => m.value === data.mode)?.label,
                    ],
                    ["Verified facts", data.facts],
                    ["Sources", data.sources],
                    [
                      "Recorded cost",
                      data.receipts.length ? usd(data.costMicros) : "—",
                    ],
                  ].map(([key, value]) => (
                    <div className="flex justify-between gap-3" key={key}>
                      <dt className="text-muted-foreground">{key}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              </section>
              {plan && preview && (
                <section
                  className="grid min-w-0 gap-2 border-t pt-4"
                  aria-label="Search preview"
                >
                  <h2 className="text-sm font-medium">Search preview</h2>
                  <p className="break-all text-xs text-muted-foreground">
                    {preview.url}
                  </p>
                  <p className="text-sm font-medium text-chart-1">
                    {plan.title}
                  </p>
                  <p className="text-muted-foreground">{preview.excerpt}</p>
                  <p className="break-words">
                    By{" "}
                    {preview.author.url ? (
                      <Reference url={preview.author.url}>
                        {preview.author.name}
                      </Reference>
                    ) : (
                      preview.author.name
                    )}
                  </p>
                  <details className="min-w-0 border-t pt-3">
                    <summary className="cursor-pointer text-sm font-medium">
                      Structured data
                    </summary>
                    <p className="mt-2 text-muted-foreground">
                      Preview only. Dates reflect the first draft and latest
                      revision. The website sets the publication date.
                    </p>
                    <pre className="mt-3 overflow-x-auto rounded-md bg-muted p-3 text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">
                      {JSON.stringify(preview.schema, null, 2)}
                    </pre>
                  </details>
                </section>
              )}
            </aside>
          </div>
        )}
      </Tabs>
    </>
  );
}

function Outline({ panel }: { panel: React.RefObject<HTMLDivElement | null> }) {
  const [headings, setHeadings] = useState<HTMLElement[]>([]);
  const [selected, select] = useState<HTMLElement>();
  useEffect(() => {
    if (!panel.current) return;
    const nodes = Array.from(
      panel.current.querySelectorAll<HTMLElement>("[data-article-heading]"),
    );
    const reversed = [...nodes].reverse();
    const observer = new IntersectionObserver(
      () => {
        setHeadings(nodes);
        select(
          reversed.find((node) => node.getBoundingClientRect().top <= 152),
        );
      },
      { rootMargin: "-150px 0px 0px", threshold: [0, 1] },
    );
    nodes.forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, [panel]);
  if (!headings.length) return null;
  return (
    <nav aria-label="On this page" className="hidden gap-3 min-[1100px]:grid">
      <h2 className="text-sm font-medium tracking-tight">On this page</h2>
      <div className="flex flex-col">
        {headings.map((node, i) => (
          <button
            key={i}
            type="button"
            className="border-l-2 py-1.5 pl-3 text-left leading-5 text-muted-foreground hover:text-foreground aria-[current=location]:border-chart-1 aria-[current=location]:text-foreground"
            aria-current={node === selected ? "location" : undefined}
            onClick={() => {
              node.scrollIntoView({ block: "start" });
              node.focus({ preventScroll: true });
            }}
          >
            {node.textContent}
          </button>
        ))}
      </div>
      <Separator className="mt-2" />
    </nav>
  );
}

export default function ArticlePage({
  id,
  path,
  list,
  editable,
  errors,
}: Props) {
  const [article, setArticle] = useState<ArticleDetail>();
  const [failed, fail] = useState(false);
  const [version, refresh] = useState(0);
  const [editing, edit] = useState<ArticleDetail>();
  const [command, confirm] = useState<Action | null>(null);
  const { run, pending, error, clearError } = useMutation();
  useEffect(() => {
    if (pending) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const result = await fetch(path + "/" + id, {
          cache: "no-store",
          redirect: "error",
          signal,
        });
        if (signal.aborted) return;
        if (!result.ok) {
          if ([401, 403, 404, 409].includes(result.status))
            setArticle(undefined);
          throw new Error();
        }
        const detail: ArticleDetail = await result.json();
        if (signal.aborted) return;
        setArticle(detail);
        fail(false);
        if (active(detail) || building(detail.implementation))
          timer = setTimeout(
            load,
            building(detail.implementation) ||
              ["running", "queued", "waiting"].includes(detail.status)
              ? 4000
              : 60000,
          );
      } catch {
        if (!signal.aborted) fail(true);
      }
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [id, path, version, pending]);
  function submit(value: Action | Edit) {
    run(async (send) => {
      await send(path, "POST", value, {
        ...errors,
        NATIVE_REPOSITORY:
          "Connect the GitHub repository for this website and recheck it before building the preview.",
        NATIVE_ROUTE:
          "The proposed article address conflicts with an existing route or cannot be confirmed. Recheck the repository in website settings.",
        CONTENT_CHANGED:
          "This draft changed. Reload the latest revision before trying again.",
        INVALID_INPUT:
          "Check your links and article structure. Use a single title, safe links and Markdown without raw HTML or JSX.",
      });
      if (value.action === "implement") {
        const url = new URL(location.href);
        url.searchParams.set("tab", "preview");
        window.history.replaceState(null, "", url);
      }
      confirm(null);
      edit(undefined);
      setArticle(undefined);
      refresh((v) => v + 1);
      window.scrollTo({ top: 0 });
    });
  }
  if (editing)
    return (
      <ArticleEditor
        data={editing}
        error={error}
        pending={pending}
        submit={submit}
        close={() => {
          clearError();
          edit(undefined);
          window.scrollTo({ top: 0 });
        }}
      />
    );
  return (
    <div
      data-article-review
      className="mx-auto grid max-w-[68rem] min-w-0 gap-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          prefetch={false}
          href={list}
          className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft size={15} />
          Back to articles
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          {article?.target && /^https?:\/\//i.test(article.target) && (
            <a
              href={article.target}
              rel="noopener noreferrer"
              target="_blank"
              className={buttonVariants({ variant: "ghost", size: "sm" })}
            >
              <span className="max-sm:sr-only">View live page</span>
              <ArrowUpRight />
            </a>
          )}
          {article && <CopyLink />}
        </div>
      </div>
      {failed && (
        <p role="alert">
          {article
            ? "Refresh failed. Showing the last saved version."
            : "This article is unavailable."}{" "}
          <Button variant="link" onClick={() => refresh((v) => v + 1)}>
            Retry
          </Button>
        </p>
      )}
      {article ? (
        <Review
          data={article}
          path={path}
          editable={editable}
          confirm={confirm}
          edit={() => {
            clearError();
            edit(article);
            window.scrollTo({ top: 0 });
          }}
        />
      ) : (
        !failed && <Skeleton className="h-64" aria-label="Loading article" />
      )}
      {command && (
        <Confirm
          title={
            article?.stage === "verify" && command.action === "cancel"
              ? "Stop verification"
              : article?.stage === "verify" && command.action === "resume"
                ? "Resume verification"
                : prompts[command.action][0]
          }
          detail={
            article?.stage === "verify" && command.action === "cancel"
              ? "Keep this revision and stop checking it. Provider requests already sent may still incur charges."
              : prompts[command.action][1]
          }
          command={command}
          pending={pending}
          error={error}
          submit={submit}
          close={() => {
            clearError();
            confirm(null);
          }}
        />
      )}
    </div>
  );
}
