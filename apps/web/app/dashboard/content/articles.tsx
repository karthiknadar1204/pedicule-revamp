import type {
  ArticleCommand,
  ArticleDashboard,
  ArticleDetail,
  ArticleSummary,
} from "@repo/contracts";
import { ChevronRight, FileText, LoaderCircle, Settings2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Modal } from "../modal";
import { time, usd } from "../providers/format";
import { active, modes, type ArticleActions } from "./article-controls";
import {
  Draft,
  Evidence,
  Plan,
  Receipts,
  Reference,
  stepTitle,
} from "./article-reader";
import { Confirm } from "./controls";

const stages = { research: "Research", plan: "Planning", write: "Writing" };
function label(a: ArticleSummary) {
  if (a.status === "completed") return "Draft ready";
  if (a.status === "uncertain") return "Check provider";
  if (a.taskId) return "Awaiting agent";
  if (a.status === "running") return stages[a.stage];
  return a.status.charAt(0).toUpperCase() + a.status.slice(1);
}

export function Articles({
  data,
  show,
  settings,
}: {
  data: ArticleDashboard;
  show: (id: string) => void;
  settings: () => void;
}) {
  return (
    <div className="grid min-w-0 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {modes.find((m) => m.value === data.settings.mode)?.label} · Drafts
          stay in review
        </p>
        {data.editable && (
          <Button size="sm" variant="outline" onClick={settings}>
            <Settings2 />
            Writing settings
          </Button>
        )}
      </div>
      {data.articles.length ? (
        <Card className="py-0">
          <ol className="divide-y" aria-label="Articles">
            {data.articles.map((a) => {
              const Icon = a.status === "running" ? LoaderCircle : FileText;
              return (
                <li key={a.id}>
                  <Button
                    variant="ghost"
                    className="grid h-auto w-full grid-cols-[auto_1fr_auto] items-center gap-3 rounded-none px-3 py-4 text-left whitespace-normal sm:gap-4 sm:px-5"
                    onClick={() => show(a.id)}
                  >
                    <span className="grid size-8 place-items-center rounded-lg bg-muted text-muted-foreground">
                      <Icon
                        className={a.status === "running" ? "animate-spin" : ""}
                      />
                    </span>
                    <span className="grid min-w-0 gap-1.5 wrap-anywhere">
                      <span className="flex flex-wrap items-center gap-2 text-[15px]">
                        {a.title || a.keyword}
                        <Badge variant="secondary">{label(a)}</Badge>
                      </span>
                      <span className="text-[13px] font-normal text-muted-foreground">
                        {a.target ? "Page update" : "New article"} ·{" "}
                        {time(a.updatedAt)} · {a.facts} facts · {a.sources}{" "}
                        sources · {usd(a.costMicros)} recorded
                      </span>
                      {a.reason && (
                        <span className="text-xs font-normal text-chart-4">
                          {a.reason}
                        </span>
                      )}
                    </span>
                    <ChevronRight className="text-muted-foreground" />
                  </Button>
                </li>
              );
            })}
          </ol>
        </Card>
      ) : (
        <Card className="items-center gap-2 px-5 py-9 text-center">
          <h3>No articles yet</h3>
          <p className="max-w-md text-sm text-muted-foreground">
            Check the next idea to research and draft a new article. To improve
            an existing page, open a topic in the queue and select the page.
          </p>
        </Card>
      )}
    </div>
  );
}

function Reader({ data }: { data: ArticleDetail }) {
  const { draft, plan, evidence } = data;
  const [tab, select] = useState<string | null>(null);
  return (
    <Tabs
      value={
        tab ??
        (draft ? "draft" : plan ? "plan" : evidence ? "evidence" : "activity")
      }
      onValueChange={select}
      className="grid min-w-0 gap-5"
    >
      <div className="sticky -top-5 z-10 -mx-1 overflow-x-auto border-b bg-background px-1 py-2">
        <TabsList aria-label="Article details">
          <TabsTrigger value="draft" disabled={!draft}>
            Draft
          </TabsTrigger>
          <TabsTrigger value="plan" disabled={!plan}>
            Plan
          </TabsTrigger>
          <TabsTrigger value="evidence" disabled={!evidence}>
            Evidence
          </TabsTrigger>
          <TabsTrigger value="activity">Activity</TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="draft" className="min-w-0">
        {draft && <Draft draft={draft} sheet={evidence} />}
      </TabsContent>
      <TabsContent value="plan">
        {plan && <Plan plan={plan} sheet={evidence} />}
      </TabsContent>
      <TabsContent value="evidence">
        {evidence && <Evidence sheet={evidence} />}
      </TabsContent>
      <TabsContent value="activity" className="min-w-0">
        <Receipts article={data} />
      </TabsContent>
    </Tabs>
  );
}

export function Article({
  path,
  summary,
  editable,
  pending,
  submit,
  error,
  close,
}: ArticleActions & {
  path: string;
  summary: ArticleSummary;
  editable: boolean;
  close: () => void;
}) {
  const [data, setData] = useState<ArticleDetail>();
  const [failed, fail] = useState(false);
  const [version, refresh] = useState(0);
  const [command, confirm] = useState<Extract<
    ArticleCommand,
    { id: string }
  > | null>(null);
  const { id, updatedAt, status, reason, stage, step, taskId } = summary;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const result = await fetch(path + "/articles/" + id, {
          cache: "no-store",
          redirect: "error",
          signal,
        });
        if (!result.ok) throw new Error();
        const detail: ArticleDetail = await result.json();
        if (signal.aborted) return;
        setData(detail);
        fail(false);
      } catch {
        if (!signal.aborted) fail(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [id, path, updatedAt, status, step, version]);
  const running = active(summary);
  return (
    <Modal title={summary.keyword} pending={pending} close={close} wide>
      <div className="grid gap-2">
        <div
          className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"
          role="status"
        >
          <Badge variant="secondary">{label(summary)}</Badge>
          {modes.find((m) => m.value === summary.mode)?.label} · {summary.facts}{" "}
          facts · {summary.sources} sources · {usd(summary.costMicros)} recorded
        </div>
        {summary.target && (
          <Reference url={summary.target}>{summary.target}</Reference>
        )}
        {running && (
          <p className="text-sm">
            {stages[stage]} · {stepTitle(step)}
          </p>
        )}
        {reason && <p>{reason}</p>}
        {status === "waiting" && summary.nextAt && (
          <p className="text-sm text-muted-foreground">
            {taskId ? "Task expires" : "Next check"} · {time(summary.nextAt)}
          </p>
        )}
        {taskId && (
          <p className="text-sm text-muted-foreground">
            Continue with CLI or MCP task <code>{taskId}</code>.
          </p>
        )}
        {editable && running && (
          <div className="flex gap-2">
            {["failed", "paused"].includes(status) && (
              <Button
                size="sm"
                onClick={() => confirm({ action: "resume", id })}
              >
                Resume article
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => confirm({ action: "cancel", id })}
            >
              Cancel article
            </Button>
          </div>
        )}
      </div>
      {failed ? (
        <p role="alert">
          Unable to load article.{" "}
          <Button variant="link" onClick={() => refresh((v) => v + 1)}>
            Retry
          </Button>
        </p>
      ) : data ? (
        <Reader data={data} />
      ) : (
        <Skeleton className="h-36" aria-label="Loading article" />
      )}
      {command && (
        <Confirm
          title={
            command.action === "resume" ? "Resume article" : "Cancel article"
          }
          detail={
            command.action === "resume"
              ? "Continue from the last saved step. Further provider calls may use credits."
              : "Stop this article and pause automation. Provider requests already sent may still incur charges."
          }
          command={command}
          pending={pending}
          error={error}
          submit={submit}
          close={() => confirm(null)}
        />
      )}
    </Modal>
  );
}
