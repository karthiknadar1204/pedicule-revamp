import {
  can,
  insightReport,
  actionReport,
  type InsightReport,
  type Project,
  type Proposal,
  type Workspace,
} from "@repo/contracts";
import {
  ArrowRight,
  ArrowUpRight,
  CircleAlert,
  Eye,
  FileSearch,
  Lightbulb,
  ListChecks,
} from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { read } from "../dashboard/api";
import { localDate } from "../dashboard/providers/format";
import { EvidenceDialog, RefreshInsights } from "./recommendation-controls";
import { insightsPath, periodName } from "./links";
import { Outside } from "./sources/common";
import { ActionBoard } from "./actions/board";
import { ActionForm } from "./actions/form";
import ui from "./insights.module.css";

type Context = { path: string; workspace: Workspace; project: Project };

const levels = {
  action: {
    name: "Recommended action",
    icon: ListChecks,
    color: "text-chart-3",
  },
  review: {
    name: "Needs verification",
    icon: FileSearch,
    color: "text-chart-1",
  },
  watch: { name: "Watchlist", icon: Eye, color: "text-chart-2" },
  warning: { name: "Evidence gap", icon: CircleAlert, color: "text-chart-4" },
};

function open(item: Proposal) {
  return item.status === "open" || item.status === "reopened";
}

function count(n: number, label: string) {
  return n.toLocaleString("en") + " " + label + (n === 1 ? "" : "s");
}

function summary(report: InsightReport) {
  if (report.state === "pending") return "Analyzing";
  if (report.state === "failed") return "Analysis failed";
  if (report.state === "empty") return "Waiting for data";
  const current = report.proposals.filter(open);
  const actions = current.filter((p) => p.level === "action");
  if (actions.length) return count(actions.length, "action");
  const reviews = current.filter((p) => p.level === "review");
  if (reviews.length) return reviews.length + " to verify";
  if (current.some((p) => p.level === "warning")) return "Evidence gaps";
  return current.length ? current.length + " on watch" : "Up to date";
}

export async function InsightStatus({ path, workspace, project }: Context) {
  const report = await read(path + "/reports/insights", insightReport);
  return (
    <Link
      href={insightsPath(workspace.id, project.id)}
      prefetch={false}
      className="inline-flex items-center gap-1.5 text-chart-1"
    >
      <Lightbulb aria-hidden size={14} />
      Insights · {summary(report)}
      <ArrowRight aria-hidden size={14} />
    </Link>
  );
}

function summaryLine(item: Proposal) {
  const misses = item.findings.filter((f) => f.rule === "repeated_omission");
  if (misses.length < 2 || item.findings[0]?.rule !== "repeated_omission")
    return item.findings[0]?.reason;
  const evidence = misses.flatMap((f) => f.evidence);
  const questions = new Set(evidence.map((e) => e.promptId)).size;
  const omitted = misses.reduce((sum, f) => sum + f.numerator, 0);
  const total = misses.reduce((sum, f) => sum + f.denominator, 0);
  const days = new Set(evidence.map((e) => e.date)).size;
  return `${omitted} of ${count(total, "answer")} omitted the brand across ${count(questions, "question")} on ${count(days, "day")}.`;
}

function taskLink(item: Proposal, scope: string, report: InsightReport) {
  const primary = item.findings[0];
  if (!primary) return null;
  const params = new URLSearchParams(scope);
  params.set("from", primary.from);
  params.set("to", primary.to);
  params.set("timeZone", report.timeZone);
  params.set("cohort", "all");
  if (primary.rule === "external_article" && primary.destination) {
    params.set("article", primary.destination);
    return { href: "/sources?" + params, label: "Inspect article" };
  }
  if (primary.rule === "inaccurate_claim") {
    params.set("tab", "claims");
    return { href: "/competitors?" + params, label: "Review claims" };
  }
  if (
    primary.rule === "falling_traffic" ||
    primary.evidence.some((e) =>
      ["traffic", "search", "analytics"].includes(e.kind),
    )
  ) {
    params.set("view", "traffic");
    return { href: "/sources?" + params, label: "Review traffic" };
  }
  if (primary.rule === "broken_destination" && primary.destination) {
    params.set("article", primary.destination);
    return { href: "/sources?" + params, label: "Inspect page" };
  }
  return null;
}

export async function Recommendations({
  path,
  workspace,
  project,
  tab,
  proposalId,
}: Context & {
  tab: "review" | "history" | "actions";
  proposalId: string | undefined;
}) {
  const history = tab === "history";
  const endpoint = path + "/reports/insights";
  const actionPath = path + "/reports/actions";
  const [report, board] = await Promise.all([
    read(endpoint, insightReport),
    read(actionPath, actionReport),
  ]);
  const { actions } = board;
  const {
    proposals,
    answers,
    questions,
    state,
    analyzedAt,
    from,
    to,
    timeZone,
  } = report;
  const base = insightsPath(workspace.id, project.id);
  const scope = new URLSearchParams({
    workspace: workspace.id,
    project: project.id,
  }).toString();
  const canManage = can(workspace.role, "actions.manage");
  const assignment = { members: board.members, actorId: board.actorId };
  const current = proposals.filter(open);
  const choices = current.map(({ id, title }) => ({ id, title }));
  const archived = proposals.filter(
    (p) => p.status === "duplicate" || p.status === "dismissed",
  );
  const originals = new Set(archived.map((item) => item.duplicateOf));
  const visible = history ? archived : tab === "actions" ? [] : current;
  const tabs = [
    {
      label: "For review",
      total: current.length,
      href: base,
      selected: tab === "review",
    },
    {
      label: "Actions",
      total: actions.length,
      href: base + "&actions=1",
      selected: tab === "actions",
    },
    {
      label: "History",
      total: archived.length,
      href: base + "&history=1",
      selected: history,
    },
  ];
  return (
    <div className={ui.main}>
      <header className={ui.spread}>
        <div className="grid gap-2">
          <h1>Insights</h1>
          <p className={ui.muted}>
            {tab === "actions" ? (
              "Track assignments and compare results before and after publication."
            ) : (
              <>
                {periodName(from, to)} · {count(answers, "answer")} across{" "}
                {count(questions, "question")}
              </>
            )}
          </p>
        </div>
        {tab !== "actions" && (
          <RefreshInsights
            endpoint={endpoint}
            canManage={canManage}
            state={state}
          />
        )}
      </header>
      <nav
        className="flex flex-wrap gap-3 border-b sm:gap-5"
        aria-label="Insights"
      >
        {tabs.map((tab) => (
          <Link
            key={tab.label}
            prefetch={false}
            href={tab.href}
            className="-mb-px inline-flex items-center gap-1.5 border-b-2 border-transparent pb-2.5 text-[13px] text-muted-foreground hover:text-foreground aria-[current=page]:border-chart-1 aria-[current=page]:text-foreground"
            aria-current={tab.selected ? "page" : undefined}
          >
            {tab.label}
            <Badge variant="secondary" className="px-1.5">
              {tab.total}
            </Badge>
          </Link>
        ))}
      </nav>
      {tab !== "actions" && state === "failed" && (
        <p role="alert" className="text-chart-4">
          Analysis failed. {analyzedAt && "The previous results are shown. "}
          {canManage ? "Retry with the saved data." : "Ask an editor to retry."}
        </p>
      )}
      {tab === "actions" && (
        <ActionBoard
          canInspect={can(workspace.role, "sites.manage")}
          actions={actions}
          assignment={assignment}
          endpoint={canManage ? actionPath : null}
          scope={scope}
          proposalId={proposalId}
        />
      )}
      {tab !== "actions" && !visible.length && (
        <Card>
          <CardContent className="grid justify-items-center gap-2 py-10 text-center">
            <Lightbulb aria-hidden className="mb-1 text-muted-foreground" />
            <h2>
              {history
                ? "No past decisions"
                : state === "pending"
                  ? "Analyzing saved data"
                  : state === "empty"
                    ? "Waiting for data"
                    : "Nothing to review"}
            </h2>
            <p className={ui.muted}>
              {history
                ? "Dismissed insights and duplicates appear here."
                : "Insights update after each check and import."}
            </p>
            {!history && !answers && (
              <Link
                className={buttonVariants({
                  variant: "outline",
                  className: "mt-2",
                })}
                href={"/prompts?" + scope}
                prefetch={false}
              >
                View prompts <ArrowRight />
              </Link>
            )}
          </CardContent>
        </Card>
      )}
      {visible.map((item) => {
        const { name, icon: Icon, color } = levels[item.level];
        const first = item.findings[0];
        const link = taskLink(item, scope, report);
        return (
          <Card key={item.id} className="gap-0 p-0">
            <article
              className="grid gap-3 p-4 sm:p-5"
              aria-labelledby={item.id}
            >
              <div className={ui.spread}>
                <div
                  className={
                    "flex items-center gap-2 text-[13px] font-medium " + color
                  }
                >
                  <Icon aria-hidden size={16} />
                  {name}
                  {item.status !== "open" && (
                    <Badge variant="secondary" className="capitalize">
                      {item.status}
                    </Badge>
                  )}
                </div>
                {item.level === "action" && (
                  <Badge variant="secondary">
                    Priority {item.priority}/100
                  </Badge>
                )}
              </div>
              <div className="grid gap-1">
                <h2 id={item.id}>{item.title}</h2>
                <p className={ui.muted}>{summaryLine(item)}</p>
              </div>
              {first && !history && (
                <p className="max-w-[86ch] text-sm leading-relaxed wrap-anywhere">
                  {first.verification}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <EvidenceDialog
                  item={item}
                  endpoint={canManage ? endpoint : null}
                  selected={proposalId === item.id}
                  scope={scope}
                  tab={tab}
                  timeZone={timeZone}
                  choices={choices}
                  linked={originals.has(item.id)}
                />
                {canManage && tab === "review" && item.level !== "warning" && (
                  <ActionForm
                    mode="accept"
                    endpoint={actionPath}
                    proposal={item}
                    assignment={assignment}
                    href={base + "&actions=1"}
                  />
                )}
                {link && !history && (
                  <Link
                    href={link.href}
                    prefetch={false}
                    className={buttonVariants({
                      variant: "outline",
                      size: "sm",
                    })}
                  >
                    {link.label} <ArrowUpRight />
                  </Link>
                )}
                {item.destination && (
                  <span className="min-w-0 text-[13px] sm:ml-auto">
                    <Outside href={item.destination} />
                  </span>
                )}
              </div>
            </article>
          </Card>
        );
      })}
      {tab !== "actions" && analyzedAt && (
        <p className={ui.muted}>
          Last analyzed{" "}
          <time dateTime={analyzedAt}>{localDate(analyzedAt, timeZone)}</time> ·
          All project data · {timeZone}
        </p>
      )}
    </div>
  );
}
