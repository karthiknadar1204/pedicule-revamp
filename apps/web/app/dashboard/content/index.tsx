"use client";

import type {
  ArticleDashboard,
  ArticleCommand,
  ContentCommand,
  ContentDashboard,
  ContentItem,
} from "@repo/contracts";
import {
  ArrowUpRight,
  CalendarCheck2,
  ChevronRight,
  History,
  FileText,
  ListOrdered,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Settings2,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMutation } from "../mutation";
import { time } from "../providers/format";
import { Choice } from "../search/keywords/market";
import { amount, dateLabel } from "../search/performance";
import dynamic from "next/dynamic";
import { ArticleStart, WritingSettings, active } from "./article-controls";
import { Calendar } from "./calendar";
import { Automation, Confirm, Suggest } from "./controls";
import { Idea, IdeaRow, statuses } from "./idea";

const Articles = dynamic(() => import("./articles").then((m) => m.Articles), {
  loading: () => <Skeleton className="h-36" />,
});
const ArticlePage = dynamic(() => import("./article-page"), {
  loading: () => <Skeleton className="h-60" aria-label="Loading article" />,
});
const errors = {
  WORKFLOW_UNAVAILABLE:
    "The automation worker is unavailable. Refresh before trying again.",
  ARTICLE_ACTIVE:
    "An article is in progress. Open it to view or cancel the current run.",
  BATCH_CANCELLATION_PENDING:
    "The provider has not confirmed cancellation yet. Check the batch status before trying again.",
  CONTENT_CHANGED: "This idea changed. Refresh the queue and try again.",
  TOPIC_DUPLICATE:
    "A similar topic is already in the inventory or on your website.",
  TOPIC_BLOCKED: "This topic is excluded from research.",
  TOPIC_LIMIT:
    "The topic suggestion limit has been reached. Try again tomorrow.",
  CONTENT_NOT_READY:
    "Check your website profile and provider connections before continuing.",
  RESEARCH_NOT_READY: "Review your research settings and provider connections.",
  INVALID_INPUT: "Check the details and try again.",
};
type Panel =
  "automation" | "suggest" | "check" | "resume" | "writing" | { id: string };
type Props = { path: string; base: string };

function Activity({
  data,
  inspect,
}: {
  data: ContentDashboard;
  inspect: (item: ContentItem) => void;
}) {
  const lookup = new Map(data.items.map((item) => [item.id, item]));
  if (!data.activity.length)
    return (
      <p className="text-sm text-muted-foreground">
        Updates will appear here as research and scheduling progress.
      </p>
    );
  return (
    <ol aria-label="Content activity" className="divide-y">
      {data.activity.map((entry, i) => {
        const idea = entry.ideaId && lookup.get(entry.ideaId);
        return (
          <li
            key={i}
            className="grid min-w-0 items-start gap-2 py-4 sm:grid-cols-[12rem_1fr]"
          >
            <time
              dateTime={entry.at}
              className="text-[13px] text-muted-foreground"
            >
              {time(entry.at)}
            </time>
            <div className="grid min-w-0 gap-1 text-sm wrap-anywhere">
              {entry.text}
              {idea && (
                <Button
                  className="h-auto w-fit max-w-full justify-start px-0 text-left whitespace-normal text-chart-1"
                  variant="link"
                  onClick={() => inspect(idea)}
                >
                  {idea.title}
                  <ChevronRight />
                </Button>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function Board({
  writing,
  write,
  data,
  base,
  path,
  pending,
  error,
  clear,
  commit,
  refresh,
}: Props & {
  writing: ArticleDashboard | null;
  write: (
    command: ArticleCommand,
    done: (updated: ArticleDashboard) => void,
  ) => void;
  data: ContentDashboard;
  pending: boolean;
  error: string;
  clear: () => void;
  commit: (
    command: ContentCommand,
    done: (updated: ContentDashboard) => void,
  ) => void;
  refresh: () => void;
}) {
  const { items, schedule, counts, canManage } = data;
  const router = useRouter();
  const params = useSearchParams();
  const section = params.get("section");
  const tab =
    section && ["articles", "calendar", "activity"].includes(section)
      ? section
      : "queue";
  const articlesUrl = base + "&view=content&section=articles";
  const [panel, open] = useState<Panel | null>(null);
  const [choice, choose] = useState("upcoming");
  const [followId, follow] = useState<string | null>(null);
  const followed = items.find((i) => i.id === followId);
  const filter =
    followed && followed.status !== "approved" ? followed.status : choice;
  const [notice, notify] = useState("");
  const current = writing?.articles.find(active);
  const awaiting =
    writing?.articles
      .filter(
        (article) =>
          article.review === "ready" && !article.superseded && !active(article),
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt)) ?? [];
  const next = items.find((item) => item.id === data.nextId);
  const approved = items.filter((item) => item.status === "approved");
  const selected =
    typeof panel === "object" &&
    panel &&
    "id" in panel &&
    items.find((item) => item.id === panel.id);
  const groups = [
    { value: "upcoming", label: "Queue", items: approved },
    ...Object.entries(statuses)
      .filter(([key]) => key !== "approved")
      .map(([key, label]) => ({
        value: key,
        label,
        items: items.filter((i) => i.status === key),
      })),
  ];
  const rows = groups.find((group) => group.value === filter)!.items;
  const choices = groups
    .filter(
      (group) =>
        group.items.length ||
        ["upcoming", "pending", "parked", filter].includes(group.value),
    )
    .map((group) => ({
      value: group.value,
      label: group.label + " · " + group.items.length,
    }));
  function display(value: Panel | null) {
    clear();
    notify("");
    open(value);
  }
  const inspect = (item: ContentItem) => display({ id: item.id });
  function show(id: string) {
    display(null);
    router.push(articlesUrl + "&article=" + encodeURIComponent(id));
  }
  const actions = {
    pending,
    error,
    submit: (command: ArticleCommand) =>
      write(command, (updated) => {
        if (command.action === "start") {
          const started = updated.articles.find(
            (a) => a.ideaId === command.ideaId,
          );
          if (started) {
            show(started.id);
            return;
          }
        }
        display(null);
        follow(null);
        notify(
          command.action === "settings"
            ? "Writing settings saved."
            : command.action === "resume"
              ? "Article resumed."
              : "Article updated.",
        );
      }),
  };
  function submit(command: ContentCommand) {
    commit(command, (updated) => {
      open(null);
      const id = "id" in command ? command.id : null;
      const changed = updated.items.find((row) => row.id === id);
      follow(changed?.id ?? null);
      if (changed) {
        choose("upcoming");
        notify("");
      } else if (command.action === "check") {
        notify(updated.schedule.reason ?? "Schedule check requested.");
      } else if (command.action === "settings") {
        notify("Automation settings saved.");
      } else if (command.action === "order") {
        notify("Queue order updated.");
      } else notify("Queue updated.");
    });
  }
  const controls = { pending, error, submit, close: () => display(null) };
  const research = base + "&view=search&section=research";
  const nextDate = next?.startedAt
    ? null
    : (next?.expectedAt ?? schedule.nextAt);
  const waiting = items.filter(
    (item) => item.status === "checking" || item.status === "failed",
  );
  return (
    <div className="grid min-w-0 gap-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid gap-2">
          <h1>Content queue</h1>
          <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
            <Badge variant="secondary">
              {schedule.paused
                ? "Paused"
                : schedule.enabled
                  ? "Scheduling on"
                  : "Scheduling off"}
            </Badge>
            <span>
              {counts.approved} of {counts.target} approved · {counts.total} of{" "}
              {counts.backlog} total
              {counts.measured > 0 && (
                <>
                  {" "}
                  · {amount(counts.monthlySearches)} monthly searches across{" "}
                  {counts.measured} measured{" "}
                  {counts.measured === 1 ? "topic" : "topics"}
                </>
              )}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Refresh queue"
            onClick={refresh}
            disabled={pending}
          >
            <RefreshCw />
          </Button>
          <Button variant="outline" onClick={() => display("automation")}>
            <Settings2 />
            Automation
          </Button>
          {canManage && (
            <Button onClick={() => display("suggest")}>
              <Plus />
              Suggest topic
            </Button>
          )}
        </div>
      </header>
      {!panel && error && <p role="alert">{error}</p>}
      {(notice || followed) && (
        <p className="text-sm wrap-anywhere" role="status">
          {followed
            ? followed.title + " · " + statuses[followed.status]
            : notice}
        </p>
      )}
      {tab !== "articles" && (
        <section className="grid gap-4" aria-label="Schedule">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="grid min-w-0 gap-1 wrap-anywhere">
              <h2 className="flex flex-wrap items-center gap-1.5">
                {current
                  ? "Current article"
                  : schedule.paused
                    ? "Scheduling paused"
                    : next?.status === "scheduled"
                      ? "Scheduled"
                      : next
                        ? "Next idea"
                        : "Waiting for a topic"}
                {(current || (next && !schedule.paused)) && (
                  <Button
                    variant="link"
                    className="h-auto max-w-full gap-0 p-0 text-left text-base whitespace-normal text-chart-1"
                    onClick={() =>
                      current ? show(current.id) : next && inspect(next)
                    }
                  >
                    {current?.title ?? current?.keyword ?? next?.title}
                    <ChevronRight />
                  </Button>
                )}
              </h2>
              <p className="text-sm text-muted-foreground">
                {schedule.paused
                  ? [
                      schedule.pauseReason,
                      schedule.refill &&
                        "Recurring research will restart when you resume.",
                    ]
                      .filter(Boolean)
                      .join(" ")
                  : [
                      !current &&
                        nextDate &&
                        (schedule.enabled
                          ? "Projected start "
                          : "Earliest start ") + dateLabel(nextDate),
                      current
                        ? current.reason
                        : (schedule.reason ?? schedule.blockers[0]),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
              </p>
            </div>
            {canManage && (
              <div className="flex flex-wrap gap-1">
                {schedule.paused ? (
                  <Button
                    variant="outline"
                    onClick={() => display("resume")}
                    disabled={pending}
                  >
                    <Play />
                    Resume
                  </Button>
                ) : (
                  <>
                    <Button
                      variant="ghost"
                      onClick={() => submit({ action: "pause" })}
                      disabled={pending}
                    >
                      <Pause />
                      Pause
                    </Button>
                    <Button
                      variant="outline"
                      disabled={
                        pending ||
                        !!current ||
                        !next ||
                        schedule.busy ||
                        next.status !== "approved"
                      }
                      onClick={() => display("check")}
                    >
                      <CalendarCheck2 />
                      {schedule.busy ? "Checking…" : "Check now"}
                    </Button>
                  </>
                )}
              </div>
            )}
          </div>
        </section>
      )}
      {awaiting[0] && writing?.editable && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-chart-3/20 bg-chart-3/5 px-4 py-3 text-sm"
        >
          <p className="min-w-0 flex-1 basis-48">
            <span className="font-medium">
              {awaiting.length}{" "}
              {awaiting.length === 1 ? "article needs" : "articles need"}{" "}
              approval
            </span>
            <span className="mt-0.5 block truncate text-muted-foreground">
              {awaiting[0].title || awaiting[0].keyword}
            </span>
          </p>
          <Link
            prefetch={false}
            className={buttonVariants({ size: "sm", variant: "outline" })}
            href={
              articlesUrl +
              "&article=" +
              encodeURIComponent(awaiting[0].id) +
              "&tab=review"
            }
          >
            {awaiting.length === 1 ? "Review draft" : "Review oldest"}{" "}
            <ChevronRight />
          </Link>
        </div>
      )}
      <Tabs
        value={tab}
        onValueChange={(value) => {
          const url = new URL(window.location.href);
          if (value === "queue") url.searchParams.delete("section");
          else url.searchParams.set("section", value);
          window.history.replaceState(null, "", url);
        }}
        className="min-w-0 gap-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="max-w-full overflow-x-auto">
            <TabsList
              aria-label="Content views"
              className="max-sm:[&_svg]:hidden max-sm:[&_button]:text-[13px]"
            >
              <TabsTrigger value="queue">
                <ListOrdered />
                Queue
              </TabsTrigger>
              <TabsTrigger value="articles">
                <FileText />
                Articles
                {current && (
                  <span
                    aria-label="In progress"
                    className="size-1.5 rounded-full bg-chart-1"
                  />
                )}
              </TabsTrigger>
              <TabsTrigger value="calendar">
                <CalendarCheck2 />
                Calendar
              </TabsTrigger>
              <TabsTrigger value="activity">
                <History />
                Activity
              </TabsTrigger>
            </TabsList>
          </div>
          <Link
            href={research}
            prefetch={false}
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            <span className="max-sm:sr-only">Topic research</span>
            <ArrowUpRight />
          </Link>
        </div>
        <TabsContent value="queue" className="grid min-w-0 gap-4">
          <Calendar data={data} inspect={inspect} month={false} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Choice
              title="Filter topics"
              value={filter}
              choose={(value) => {
                follow(null);
                choose(value);
                notify("");
              }}
              options={choices}
            />
            <span className="text-[13px] text-muted-foreground">
              {counts.available} available · {counts.pending} in reserve
            </span>
          </div>
          {!!waiting.length && filter === "upcoming" && (
            <div className="flex flex-wrap gap-2">
              {waiting.map((item) => (
                <Button
                  variant="outline"
                  size="sm"
                  key={item.id}
                  onClick={() => inspect(item)}
                  className="max-w-full"
                >
                  <span className="truncate">{item.title}</span>
                  <Badge variant="secondary">{statuses[item.status]}</Badge>
                </Button>
              ))}
            </div>
          )}
          {rows.length ? (
            <Card className="py-0">
              <ol aria-label="Topics" className="divide-y">
                {rows.map((item, i) => (
                  <IdeaRow
                    key={item.id}
                    item={item}
                    next={item.id === data.nextId}
                    order={filter === "upcoming" ? i + 1 : null}
                    inspect={() => inspect(item)}
                  />
                ))}
              </ol>
            </Card>
          ) : (
            <Card className="items-center gap-2 px-5 py-9 text-center">
              <h3>
                {filter === "upcoming"
                  ? "No topics waiting"
                  : "No topics in this view"}
              </h3>
              <p className="max-w-md text-sm text-muted-foreground">
                {filter === "upcoming"
                  ? "Research finds topics from your website and search data. Approved ideas will appear here."
                  : "Change the filter to see the rest of your inventory."}
              </p>
            </Card>
          )}
        </TabsContent>
        <TabsContent value="articles" className="min-w-0">
          {writing ? (
            <Articles
              path={path}
              data={writing}
              href={articlesUrl}
              settings={() => display("writing")}
            />
          ) : (
            <p role="alert">
              Unable to load articles.{" "}
              <Button variant="link" onClick={refresh}>
                Refresh
              </Button>
            </p>
          )}
        </TabsContent>
        <TabsContent value="calendar">
          <Calendar data={data} inspect={inspect} month />
        </TabsContent>
        <TabsContent value="activity">
          <Activity data={data} inspect={inspect} />
        </TabsContent>
      </Tabs>
      {panel === "suggest" && <Suggest {...controls} />}
      {panel === "automation" && <Automation {...controls} data={data} />}
      {panel === "check" && (
        <Confirm
          {...controls}
          title="Check next idea"
          command={{ action: "check" }}
          detail="If the next idea qualifies, this check automatically researches search results and creates a draft. DataForSEO and AI charges may apply. Weekly limits and quiet days still apply."
        />
      )}
      {panel === "resume" && (
        <Confirm
          {...controls}
          title="Resume scheduling"
          command={{ action: "resume" }}
          detail="Existing automation settings will apply again. Enabled checks can use DataForSEO and AI credits for research and draft generation. Other scheduling limits still apply."
        />
      )}
      {panel === "writing" && writing && (
        <WritingSettings
          {...actions}
          initial={writing.settings}
          close={controls.close}
        />
      )}
      {selected && (
        <Idea
          {...controls}
          key={selected.id}
          canRelease={!!writing && !current}
          article={
            writing && (
              <ArticleStart
                item={selected}
                dashboard={writing}
                show={show}
                {...actions}
              />
            )
          }
          item={selected}
          path={path}
          base={base}
          approved={approved}
          canManage={canManage}
        />
      )}
    </div>
  );
}

export function Content({
  path,
  base,
  article,
  owner,
}: Props & { article?: string; owner: boolean }) {
  if (article)
    return (
      <ArticlePage
        key={article}
        id={article}
        path={path + "/articles"}
        list={base + "&view=content&section=articles"}
        editable={owner}
        errors={errors}
      />
    );
  return <Queue path={path} base={base} />;
}

function Queue({ path, base }: Props) {
  const [data, setData] = useState<ContentDashboard | null>();
  const [writing, setWriting] = useState<ArticleDashboard | null>(null);
  const [stale, markStale] = useState(false);
  const [version, update] = useState(0);
  const { run, pending, error, clearError } = useMutation();
  const refresh = () => update((v) => v + 1);
  useEffect(() => {
    if (pending) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const options = {
          cache: "no-store",
          redirect: "error",
          signal,
        } as const;
        const [response, articles] = await Promise.all([
          fetch(path, options),
          fetch(path + "/articles", options),
        ]);
        if (signal.aborted) return;
        if ([401, 403, 404].includes(response.status)) {
          setData(null);
          markStale(false);
          return;
        }
        if (!response.ok) throw new Error();
        const fresh: ContentDashboard = await response.json();
        const updated: ArticleDashboard | null = articles.ok
          ? await articles.json()
          : null;
        if (signal.aborted) return;
        setWriting(updated);
        setData(fresh);
        markStale(false);
        const busy =
          updated?.articles.some((a) =>
            ["queued", "running", "waiting"].includes(a.status),
          ) ||
          fresh.schedule.busy ||
          fresh.items.some((item) => item.status === "checking");
        timer = setTimeout(load, busy ? 4000 : 60_000);
      } catch {
        if (signal.aborted) return;
        markStale(true);
        timer = setTimeout(load, 15000);
      }
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [path, version, pending]);
  if (!data && !stale && data !== null)
    return (
      <Skeleton
        className="h-36"
        role="status"
        aria-label="Loading content queue"
      />
    );
  return (
    <>
      {(stale || !data) && (
        <p role="alert" className="mb-4">
          {data
            ? "Refresh failed. Showing the last saved queue."
            : "Unable to load the content queue."}{" "}
          <Button variant="link" onClick={refresh}>
            Refresh
          </Button>
        </p>
      )}
      {data && (
        <Board
          writing={writing}
          write={(command, done) =>
            run(async (send) => {
              const response = await send(
                path + "/articles",
                "POST",
                command,
                errors,
              );
              const updated: ArticleDashboard = await response.json();
              setWriting(updated);
              done(updated);
              refresh();
            })
          }
          path={path}
          base={base}
          data={data}
          refresh={refresh}
          pending={pending}
          error={error}
          clear={clearError}
          commit={(command, done) =>
            run(async (send) => {
              const response = await send(path, "POST", command, errors);
              const fresh: ContentDashboard = await response.json();
              setData(fresh);
              done(fresh);
              refresh();
            })
          }
        />
      )}
    </>
  );
}
