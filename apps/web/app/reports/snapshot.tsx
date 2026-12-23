import type { NotificationDashboard, ReportEdition } from "@repo/contracts";
import { ArrowUpRight, Download, FileText } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { PrintReport, SendReport } from "./controls";

type Props = {
  data: NotificationDashboard;
  projectName: string;
  projectPath: string;
  base: string;
  endpoint: string;
  reportId: string | undefined;
  delivery: string | undefined;
  canRefresh: boolean;
};

function groupTitle(report: ReportEdition) {
  const questions = new Set(report.targets.map((t) => t.question));
  return questions.size === 1
    ? report.targets[0]?.question
    : questions.size + " questions · " + report.total + " checks";
}

function verdict(value: boolean | null) {
  if (value === null)
    return <span className="text-muted-foreground">Unknown</span>;
  return value ? <span className="text-chart-3">Yes</span> : "No";
}

function Checks({
  report,
  projectPath,
}: {
  report: ReportEdition;
  projectPath: string;
}) {
  return (
    <Table
      aria-label="Report checks"
      className="text-[13px] [&_td]:px-4 [&_th]:px-4 print:[&_td]:px-1 print:[&_th]:px-1"
    >
      <TableHeader>
        <TableRow>
          <TableHead>Question</TableHead>
          <TableHead>Outcome</TableHead>
          <TableHead>Mentioned</TableHead>
          <TableHead>Site cited</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {report.targets.map((target) => (
          <TableRow key={target.checkId} className="break-inside-avoid">
            <TableCell className="min-w-48 whitespace-normal py-3">
              <Link
                prefetch={false}
                href={projectPath + "&view=checks&check=" + target.checkId}
                className="hover:underline"
              >
                {target.question}{" "}
                <ArrowUpRight
                  aria-hidden
                  className="inline size-3 text-muted-foreground print:hidden"
                />
              </Link>
              <p className="mt-1 text-xs text-muted-foreground">
                {target.assistant} · {target.model} · Search{" "}
                {target.search ? "on" : "off"}
              </p>
            </TableCell>
            <TableCell className="whitespace-nowrap first-letter:uppercase">
              {target.outcome.replaceAll("_", " ")}
            </TableCell>
            <TableCell>{verdict(target.mentioned)}</TableCell>
            <TableCell>{verdict(target.cited)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function ReportArchive({
  data,
  projectName,
  projectPath,
  base,
  endpoint,
  reportId,
  delivery,
  canRefresh,
}: Props) {
  const { reports, deliveries } = data;
  const selected = reportId
    ? reports.find((row) => row.id === reportId)
    : reports[0];
  if (!selected && reportId) notFound();
  if (!selected)
    return (
      <Card className="items-center py-14 text-center">
        <FileText className="size-7 text-muted-foreground" aria-hidden />
        <div className="grid justify-items-center gap-2 px-4">
          <h2>No reports yet</h2>
          <p className="max-w-sm text-muted-foreground">
            {canRefresh
              ? "Refresh reports to group saved checks. This uses the answers already collected."
              : "Reports appear when a group of checks finishes or reaches its deadline."}
          </p>
          <Link
            prefetch={false}
            className={buttonVariants({
              variant: "outline",
              className: "mt-2",
            })}
            href={projectPath + "&view=checks"}
          >
            View checks
          </Link>
        </div>
      </Card>
    );
  const eligibleCitations = selected.targets.filter(
    (t) => t.cited !== null,
  ).length;
  const settings = data.project ?? data.workspace;
  const date = new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: settings.timeZone,
  });
  const correction = reports.find(
    (other) =>
      other.groupId === selected.groupId && other.revision > selected.revision,
  );
  const current = endpoint + "/" + selected.id;
  const sent = deliveries.filter((item) => item.reportId === selected.id);
  const eligible = (channel: "email" | "slack") =>
    !sent.some(
      (item) =>
        item.channel === channel &&
        (item.status !== "failed" || item.externalId !== null),
    );
  const destinations = [
    settings.email && data.emailAvailable && eligible("email") && data.email,
    settings.slack &&
      data.slackAvailable &&
      eligible("slack") &&
      data.slackTeam &&
      "Slack · " + data.slackTeam,
  ]
    .filter(Boolean)
    .join(" and ");
  return (
    <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_17rem] print:block">
      <Card
        className="min-w-0 pb-0 print:overflow-visible print:ring-0"
        data-print-report
      >
        <CardHeader className="gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2>
                <span className="hidden print:inline">{projectName} · </span>
                Check report
              </h2>
              <Badge
                variant="secondary"
                className={selected.partial ? "text-chart-4" : "text-chart-3"}
              >
                {selected.partial ? "Partial" : "Complete"}
              </Badge>
              {selected.revision > 1 && (
                <Badge variant="outline">
                  Correction · v{selected.revision}
                </Badge>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 print:hidden">
              <PrintReport />
              <a
                download
                className={buttonVariants({ variant: "outline", size: "sm" })}
                href={
                  current + "/csv" + (delivery ? "?delivery=" + delivery : "")
                }
              >
                <Download aria-hidden />
                Download CSV
              </a>
              {destinations && (
                <SendReport
                  endpoint={current + "/send"}
                  destinations={destinations}
                  base={base}
                  retry={sent.some((item) => item.status === "failed")}
                />
              )}
              {sent.length > 0 && (
                <Link
                  prefetch={false}
                  href={base + "&tab=history"}
                  className="text-xs text-chart-1 hover:underline"
                >
                  Delivery status
                </Link>
              )}
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Run {date.format(new Date(selected.startedAt))} ·{" "}
            {settings.timeZone} · v{selected.revision}
            <span className="hidden print:block">
              Group {selected.groupId} · Saved{" "}
              {date.format(new Date(selected.createdAt))}
            </span>
          </p>
          {correction && (
            <Link
              prefetch={false}
              className="text-[13px] text-chart-1 hover:underline print:hidden"
              href={base + "&report=" + correction.id}
            >
              A correction is available. View version {correction.revision} →
            </Link>
          )}
          <dl className="grid grid-cols-3 gap-3 pt-1">
            {[
              ["Answers", selected.answered + " / " + selected.total],
              [
                "Brand mentions",
                selected.answered
                  ? selected.mentioned + " / " + selected.answered
                  : "—",
              ],
              [
                "Site citations",
                eligibleCitations
                  ? selected.cited + " / " + eligibleCitations
                  : "—",
              ],
            ].map(([name, value]) => (
              <div key={name}>
                <dt className="text-xs text-muted-foreground">{name}</dt>
                <dd className="mt-1 text-xl tracking-tight sm:text-2xl">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted-foreground">
            Mentions include branded questions. Citations count only answers
            with complete citation data.
          </p>
        </CardHeader>
        <CardContent className="border-t px-0 print:[&>div]:overflow-visible">
          <Checks report={selected} projectPath={projectPath} />
        </CardContent>
      </Card>
      <aside className="grid min-w-0 gap-3 print:hidden">
        <div className="flex items-center justify-between">
          <h2>Recent reports</h2>
          <Link
            prefetch={false}
            className="text-[13px] text-chart-1 hover:underline"
            href={projectPath + "&view=reports"}
          >
            All metrics
          </Link>
        </div>
        <nav
          aria-label="Recent reports"
          className="grid max-h-[65dvh] gap-1 overflow-auto p-1"
        >
          {reports.map((item) => (
            <Link
              key={item.id}
              href={base + "&report=" + item.id}
              prefetch={false}
              aria-current={selected.id === item.id ? "page" : undefined}
              className="grid min-w-0 gap-1.5 rounded-lg border border-transparent p-3 text-[13px] hover:bg-muted aria-[current=page]:border-border aria-[current=page]:bg-card"
            >
              <span className="line-clamp-2 leading-snug">
                {groupTitle(item)}
              </span>
              <span className="text-xs text-muted-foreground">
                {date.format(new Date(item.startedAt))}
              </span>
              <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span>
                  {item.answered} / {item.total} answered
                </span>
                {item.partial && <span className="text-chart-4">Partial</span>}
                {item.revision > 1 && (
                  <span className="text-chart-3">
                    Correction · v{item.revision}
                  </span>
                )}
              </span>
            </Link>
          ))}
        </nav>
      </aside>
    </div>
  );
}
