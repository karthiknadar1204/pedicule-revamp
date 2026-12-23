import {
  can,
  notificationDashboard,
  resourceId,
  type NotificationDashboard,
  type Project,
  type Workspace,
} from "@repo/contracts";
import {
  Bell,
  CheckCircle2,
  CircleAlert,
  History,
  TrendingDown,
} from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { read } from "../dashboard/api";
import { portfolio } from "../dashboard/paths";
import { localDate } from "../dashboard/providers/format";
import { reportsPath, type Query } from "../insights/links";
import { DeliveryProgress, RefreshReports } from "./controls";
import { Preferences } from "./preferences";
import { ReportArchive } from "./snapshot";

type Dashboard = {
  endpoint: string;
  query: Query;
  workspace: Workspace;
  project: Project;
};

function Alerts({
  alerts,
  timeZone,
}: Pick<NotificationDashboard, "alerts"> & { timeZone: string }) {
  return (
    <div className="grid gap-6">
      {[true, false].map((performance) => {
        const rows = alerts.filter(
          (alert) => (alert.drop !== null) === performance,
        );
        const Icon = performance ? TrendingDown : CircleAlert;
        return (
          <section key={String(performance)} className="grid gap-3">
            <h2 className="flex items-center gap-2">
              <Icon className="size-4 text-muted-foreground" aria-hidden />
              {performance ? "Performance" : "Collection & access"}
            </h2>
            {rows.length ? (
              <Card className="gap-0 divide-y py-0">
                {rows.map((alert) => (
                  <CardContent key={alert.id} className="grid gap-2 py-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3>{alert.title}</h3>
                      <Badge
                        variant="secondary"
                        className={
                          alert.resolvedAt ? "text-chart-3" : "text-chart-4"
                        }
                      >
                        {alert.resolvedAt ? "Resolved" : "Open"}
                      </Badge>
                    </div>
                    <p className="max-w-3xl text-sm text-muted-foreground">
                      {alert.detail}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {localDate(alert.createdAt, timeZone)}
                      {alert.resolvedAt &&
                        " · Resolved " + localDate(alert.resolvedAt, timeZone)}
                    </p>
                  </CardContent>
                ))}
              </Card>
            ) : (
              <p className="text-muted-foreground">
                {performance
                  ? "No declines flagged. Comparisons require enough matching answers and a drop larger than normal variation."
                  : "No collection failures, access issues or budget pauses reported."}
              </p>
            )}
          </section>
        );
      })}
    </div>
  );
}

function DeliveryHistory({
  data,
  base,
  timeZone,
}: {
  data: NotificationDashboard;
  base: string;
  timeZone: string;
}) {
  const { deliveries } = data;
  const recent = new Date().getTime() - 120_000;
  const processing = deliveries.some(
    (item) =>
      (item.status === "pending" || item.status === "sending") &&
      Date.parse(item.createdAt) > recent,
  );
  return (
    <section className="grid gap-3">
      <h2 className="flex flex-wrap gap-2 items-center">
        <History aria-hidden className="size-4 text-muted-foreground" />
        Your delivery history
        {processing && <DeliveryProgress />}
      </h2>
      {!deliveries.length ? (
        <p className="text-muted-foreground">
          No reports or alerts have been sent to you for this project.
        </p>
      ) : (
        <Card className="gap-0 divide-y py-0">
          {deliveries.map((item) => (
            <CardContent className="grid gap-1.5 py-4" key={item.id}>
              <div className="flex flex-wrap items-center gap-2">
                {item.reportId ? (
                  <Link
                    prefetch={false}
                    className="font-medium hover:underline"
                    href={base + "&report=" + item.reportId}
                  >
                    {item.subject}
                  </Link>
                ) : (
                  <h3>{item.subject}</h3>
                )}
                <Badge
                  variant="secondary"
                  className={
                    "capitalize " +
                    (["failed", "bounced", "uncertain"].includes(item.status)
                      ? "text-chart-4"
                      : item.status === "delivered"
                        ? "text-chart-3"
                        : "")
                  }
                >
                  {item.status === "delivered" && <CheckCircle2 aria-hidden />}
                  {item.status}
                </Badge>
              </div>
              <p className="text-[13px] text-muted-foreground">
                {item.channel === "email" ? "Email · " + data.email : "Slack"} ·{" "}
                {localDate(item.sentAt ?? item.createdAt, timeZone)}
              </p>
              {item.reason && <p className="text-[13px]">{item.reason}</p>}
              {item.status === "uncertain" && (
                <p>
                  Waiting for confirmation before retrying to avoid a duplicate.
                </p>
              )}
              {item.externalId && (
                <p className="text-xs text-muted-foreground">
                  Message ID · {item.externalId}
                </p>
              )}
            </CardContent>
          ))}
        </Card>
      )}
    </section>
  );
}

export async function ReportsAndAlerts({
  workspace,
  project,
  endpoint,
  query,
}: Dashboard) {
  const { report, delivery, tab = "reports" } = query;
  if (
    (report !== undefined && !resourceId.safeParse(report).success) ||
    (delivery !== undefined &&
      (!report || !resourceId.safeParse(delivery).success)) ||
    !["reports", "history", "alerts", "preferences"].includes(tab)
  )
    notFound();

  const params = new URLSearchParams();
  if (report) params.set("report", report);
  if (delivery) params.set("delivery", delivery);
  const data = await read(
    endpoint + (params.size ? "?" + params : ""),
    notificationDashboard,
  );
  const base = reportsPath(workspace.id, project.id);
  const projectPath = portfolio(workspace.id) + "&project=" + project.id;
  const preferences = data.project ?? data.workspace;
  const active = data.alerts.filter((alert) => !alert.resolvedAt).length;
  const sections = [
    { key: "reports", label: "Reports" },
    { key: "alerts", label: "Alerts" },
    { key: "history", label: "Deliveries" },
    { key: "preferences", label: "Preferences" },
  ];
  return (
    <div className="grid grid-cols-1 gap-6">
      <header className="flex flex-wrap items-center justify-between gap-4 print:hidden">
        <div className="grid gap-1.5">
          <h1>Reports &amp; alerts</h1>
          <p className="text-[13px] text-muted-foreground">
            {project.name} · {preferences.timeZone}
          </p>
        </div>
        {tab !== "preferences" && (
          <div className="flex flex-wrap items-center gap-3">
            <Link
              prefetch={false}
              href={base + "&tab=preferences"}
              className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground hover:text-foreground"
            >
              <Bell className="size-3.5" aria-hidden />
              {preferences.email || preferences.slack
                ? [preferences.email && "Email", preferences.slack && "Slack"]
                    .filter(Boolean)
                    .join(" + ")
                : "Notifications off"}
            </Link>
            {can(workspace.role, "actions.manage") &&
              (tab === "reports" || tab === "alerts") && (
                <RefreshReports endpoint={endpoint} />
              )}
          </div>
        )}
      </header>
      <nav
        aria-label="Reports and alerts"
        className="flex flex-wrap gap-3 border-b sm:gap-5 print:hidden"
      >
        {sections.map(({ key, label }) => (
          <Link
            key={key}
            href={key === "reports" ? base : base + "&tab=" + key}
            prefetch={false}
            className="-mb-px inline-flex items-center gap-1.5 border-b-2 border-transparent pb-2.5 text-[13px] text-muted-foreground hover:text-foreground aria-[current=page]:border-chart-1 aria-[current=page]:text-foreground"
            aria-current={tab === key ? "page" : undefined}
          >
            {label}
            {key === "alerts" && active > 0 && (
              <Badge variant="secondary" className="text-chart-4">
                {active}
              </Badge>
            )}
          </Link>
        ))}
      </nav>
      {tab === "reports" && (
        <ReportArchive
          data={data}
          projectName={project.name}
          base={base}
          endpoint={endpoint}
          projectPath={projectPath}
          reportId={report}
          delivery={delivery}
          canRefresh={can(workspace.role, "actions.manage")}
        />
      )}
      {tab === "alerts" && (
        <Alerts alerts={data.alerts} timeZone={preferences.timeZone} />
      )}
      {tab === "history" && (
        <DeliveryHistory
          data={data}
          base={base}
          timeZone={preferences.timeZone}
        />
      )}
      {tab === "preferences" && (
        <Preferences
          key={query.scope}
          project={project}
          workspace={workspace}
          data={{
            workspace: data.workspace,
            project: data.project,
            email: data.email,
            emailAvailable: data.emailAvailable,
            slackAvailable: data.slackAvailable,
            slackTeam: data.slackTeam,
          }}
          endpoint={endpoint}
          scope={query.scope === "workspace" ? "workspace" : "project"}
          result={query.slack}
          base={base + "&tab=preferences"}
        />
      )}
    </div>
  );
}
