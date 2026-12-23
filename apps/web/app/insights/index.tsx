import {
  can,
  competitorView,
  sourceFilters,
  dashboardStatus,
  dashboardViews,
  libraryState,
  projects,
  reportQuery,
  resourceId,
  visibilityReport,
  workspaces,
  type DashboardStatus,
} from "@repo/contracts";
import Link from "next/link";
import { ChartLine } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "../app-shell";
import { account, read } from "../dashboard/api";
import { ProfileSetup } from "../dashboard/projects";
import {
  distinguishNames,
  portfolio,
  workspacePath,
  workspacesPath,
} from "../dashboard/paths";
import { Icon } from "./glyph";
import { carry, pages, route, percent, type Page, type Query } from "./links";
import { Toolbar } from "./toolbar";
import { Sources } from "./sources";
import { Competitors } from "./competitors";
import { Prompts } from "./prompts";
import { Home } from "./home";
import { Recommendations } from "./recommendations";
import { ReportsAndAlerts } from "../reports/updates";
import { Visibility, Evidence } from "./visibility";
import ui from "./insights.module.css";

export type PageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function reportParams(query: Query, status: DashboardStatus) {
  const params = new URLSearchParams();
  if (query.snapshotId !== undefined) {
    if (!resourceId.safeParse(query.snapshotId).success) notFound();
    params.set("snapshotId", query.snapshotId);
    return params;
  }
  const parsed = reportQuery.safeParse(
    Object.fromEntries(
      Object.keys(reportQuery.shape)
        .filter((key) => query[key])
        .map((key) => [key, query[key]]),
    ),
  );
  if (!parsed.success) return null;
  for (const [key, value] of Object.entries(parsed.data))
    params.set(key, value);
  if (!parsed.data.from) {
    const to = new Intl.DateTimeFormat("sv-SE", {
      timeZone: parsed.data.timeZone ?? status.timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(
      query.view !== "traffic" && status.latest
        ? new Date(status.latest)
        : new Date(),
    );
    const before = (days: number) =>
      new Date(Date.parse(to) - days * 86400000).toISOString().slice(0, 10);
    params.set("from", before(29));
    params.set("to", to);
    params.set("previousFrom", before(59));
    params.set("previousTo", before(30));
  }
  return params;
}

async function dashboardContext(query: Query) {
  if ((query.workspace === undefined) !== (query.project === undefined))
    notFound();
  if (
    query.workspace !== undefined &&
    (!resourceId.safeParse(query.workspace).success ||
      !resourceId.safeParse(query.project).success)
  )
    notFound();

  const target =
    query.workspace && query.project
      ? workspacePath(query.workspace) + "/projects/" + query.project
      : null;
  const [user, available, list, overview] = await Promise.all([
    account(),
    read(workspacesPath, workspaces),
    query.workspace
      ? read(workspacePath(query.workspace) + "/projects", projects)
      : null,
    target ? read(target + "/reports/status", dashboardStatus) : null,
  ]);
  if (!user) redirect("/");
  const workspace = available.find((w) =>
    query.workspace === undefined
      ? w.personal && w.role === "owner"
      : w.id === query.workspace,
  );
  if (!workspace) notFound();
  const projectPath = workspacePath(workspace.id) + "/projects";
  const choices = list ?? (await read(projectPath, projects));
  const selected = query.project
    ? choices.find((p) => p.id === query.project)
    : choices[0];
  if (query.project && !selected) notFound();
  if (!selected) redirect(portfolio(workspace.id));
  const path = projectPath + "/" + selected.id;
  const status =
    overview ?? (await read(path + "/reports/status", dashboardStatus));
  return {
    user,
    workspace,
    selected,
    path,
    status,
    choices: distinguishNames(choices),
    available: distinguishNames(available),
  };
}

export async function Dashboard({
  page,
  searchParams,
}: PageProps & { page: Page | "insights" | "updates" }) {
  const query: Query = Object.create(null);
  for (const [key, value] of Object.entries(await searchParams)) {
    if (Array.isArray(value)) notFound();
    query[key] = value;
  }
  if (page === "competitors" && !query.mode)
    query.mode = query.snapshotId ? "original" : "current";
  const comparison = competitorView.safeParse(
    page === "competitors" ? query : {},
  );
  const sources = sourceFilters.safeParse(page === "sources" ? query : {});
  if (!comparison.success || !sources.success) notFound();
  const { user, workspace, selected, path, status, choices, available } =
    await dashboardContext(query);
  if (page === "insights" || page === "updates")
    return (
      <AppShell
        user={user}
        workspace={workspace}
        project={selected}
        view={page}
        picker={null}
        choices={choices}
        workspaces={available}
        reviewed={status.reviewed}
        filters=""
      >
        {page === "updates" ? (
          <ReportsAndAlerts
            key={selected.id}
            workspace={workspace}
            project={selected}
            endpoint={path + "/reports/notifications"}
            query={query}
          />
        ) : (
          <Recommendations
            path={path}
            workspace={workspace}
            project={selected}
            tab={
              query.actions === "1"
                ? "actions"
                : query.history === "1"
                  ? "history"
                  : "review"
            }
            proposalId={query.proposal}
          />
        )}
      </AppShell>
    );
  const settings = portfolio(workspace.id) + "&project=" + selected.id;
  const params = reportParams(query, status);
  const reset =
    "/" + page + "?workspace=" + workspace.id + "&project=" + selected.id;
  if (!params)
    return (
      <main className={ui.main}>
        <p role="alert">
          Check the dates and time zone. The comparison must end before the
          selected period starts.
        </p>
        <Link href={reset}>Reset filters</Link>
      </main>
    );
  const [report, views, buyers, topics, products] = await Promise.all([
    read(path + "/reports?" + params, visibilityReport),
    read(path + "/reports/views", dashboardViews),
    status.reviewed ? read(path + "/buyers", libraryState.shape.buyers) : [],
    status.reviewed ? read(path + "/topics", libraryState.shape.topics) : [],
    status.reviewed
      ? read(path + "/products", libraryState.shape.products)
      : [],
  ]);
  const live = route(page, workspace.id, selected.id, report.filters);
  const base = live + "&snapshotId=" + report.snapshotId;
  const canManage = status.reviewed && can(workspace.role, "prompts.manage");
  const detail = page === "prompts" ? !!query.promptIdDetail : !!query.metric;
  const liveView = !query.snapshotId;
  const waiting = status.running > 0 || !!report.excluded.analysis_pending;
  const rate = report.metrics.mentionRate;
  const brand = status.company ?? selected.name;
  const title =
    page === "home" && !detail && rate.denominator
      ? brand +
        " appeared in " +
        percent(rate.value) +
        " of " +
        (report.filters.cohort === "all"
          ? "answers"
          : report.filters.cohort + " answers")
      : pages[page];
  const beforeFirstCheck = !status.latest && !report.metrics.scheduled;
  const props = { path, report, query, base, live, canManage };
  const context =
    page === "sources"
      ? Object.keys(sourceFilters.shape)
      : page === "competitors"
        ? Object.keys(competitorView.shape)
        : page === "prompts"
          ? ["misses", "variants", "unmeasured"]
          : ["by"];
  const active = carry(query.snapshotId ? live : base, query, context);
  const current = pages[page];
  const label = ({ id, name }: { id: string; name: string }) => ({ id, name });
  return (
    <AppShell
      user={user}
      workspace={workspace}
      project={selected}
      view={page}
      picker={null}
      choices={choices}
      workspaces={available}
      reviewed={status.reviewed}
      filters={(liveView ? live : base).slice(reset.length)}
    >
      <div className={ui.main}>
        <Toolbar
          {...{ page, path, views, canManage }}
          reset={
            sources.data.view ? reset + "&view=" + sources.data.view : reset
          }
          {...comparison.data}
          {...sources.data}
          title={title}
          refreshing={liveView && waiting}
          filters={report.filters}
          workspace={workspace.id}
          project={selected.id}
          options={{
            buyers: buyers.map(label),
            topics: topics.map(label),
            products: products.map(label),
            markets: status.markets,
            languages: status.languages,
            assistants: status.assistants,
          }}
          by={query.by}
          variants={query.variants === "true"}
          misses={query.misses === "true"}
          unmeasured={query.unmeasured === "true"}
        />
        {page === "prompts" &&
        !status.reviewed &&
        !query.promptIdDetail &&
        !query.observationId ? (
          <section className={ui.panel}>
            <h2>Get started with buyer questions</h2>
            <ProfileSetup workspace={workspace} project={selected} />
          </section>
        ) : page === "prompts" ? (
          <Prompts
            {...props}
            buyers={buyers}
            topics={topics}
            beforeFirstCheck={beforeFirstCheck}
          />
        ) : page === "sources" ? (
          <Sources
            {...props}
            canManage={status.reviewed && can(workspace.role, "sites.manage")}
            canExport={can(workspace.role, "exports.sensitive")}
            collectorSettings={
              can(workspace.role, "connections.manage")
                ? settings + "&collector=1"
                : null
            }
            googleSettings={
              can(workspace.role, "connections.manage")
                ? settings + "&view=google"
                : null
            }
          />
        ) : page === "competitors" ? (
          <Competitors {...props} />
        ) : detail ? (
          <Evidence {...props} page={page} />
        ) : page === "visibility" && beforeFirstCheck ? (
          <section className={ui.start}>
            <ChartLine size={27} aria-hidden />
            <h2>See how often AI mentions {brand}</h2>
            {status.reviewed ? (
              <>
                <p>
                  Start with a buyer question. After your first check, you can
                  compare mentions, citations and rank by assistant.
                </p>
                <div className={ui.row}>
                  <Link
                    prefetch={false}
                    href={base.replace("/visibility?", "/prompts?")}
                    className={buttonVariants()}
                  >
                    View prompts
                  </Link>
                  {can(workspace.role, "spend") && (
                    <Link
                      prefetch={false}
                      className={buttonVariants({ variant: "outline" })}
                      href={settings + "&view=providers&section=plan"}
                    >
                      Plan a check
                    </Link>
                  )}
                </div>
              </>
            ) : (
              <ProfileSetup workspace={workspace} project={selected} />
            )}
          </section>
        ) : page === "visibility" ? (
          <Visibility {...props} />
        ) : (
          <Home
            {...props}
            status={status}
            workspace={workspace}
            project={selected}
            settings={settings}
            activityHref={
              can(workspace.role, "activity.read")
                ? portfolio(workspace.id) +
                  "&view=activity&context=" +
                  selected.id +
                  "&projectId=" +
                  selected.id
                : null
            }
          />
        )}
        <footer className={ui.spread}>
          <span className={ui.muted}>
            {current} ·{" "}
            {query.snapshotId
              ? sources.data.view === "traffic"
                ? "AI snapshot · Latest Google imports"
                : "Snapshot"
              : "Live view"}{" "}
            · {report.filters.timeZone}
          </span>
          <Link prefetch={false} href={active}>
            {query.snapshotId ? "Live data" : "Open snapshot"}{" "}
            <Icon name="arrow" />
          </Link>
        </footer>
      </div>
    </AppShell>
  );
}
