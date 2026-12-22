import {
  can,
  dashboardStatus,
  dashboardViews,
  libraryState,
  project,
  projects,
  reportQuery,
  resourceId,
  visibilityReport,
  workspaces,
  type DashboardStatus,
} from "@repo/contracts";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Brand } from "../brand";
import { SignOut } from "../google-sign-in";
import { account, read } from "../dashboard/api";
import { ProfileSetup } from "../dashboard/projects";
import { portfolio, workspacePath, workspacesPath } from "../dashboard/paths";
import { Icon } from "./glyph";
import { carry, pages, route, type Page, type Query } from "./links";
import { Toolbar } from "./toolbar";
import { Prompts } from "./prompts";
import { Home } from "./home";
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
    }).format(status.latest ? new Date(status.latest) : new Date());
    const before = (days: number) =>
      new Date(Date.parse(to) - days * 86400000).toISOString().slice(0, 10);
    params.set("from", before(29));
    params.set("to", to);
    params.set("previousFrom", before(59));
    params.set("previousTo", before(30));
  }
  return params;
}

const management = [
  ["prompts", "Question library", "library"],
  ["checks", "Checks", "checks"],
  ["wallet", "Providers & budgets", "providers"],
  ["reports", "Reports", "reports"],
  ["settings", "Project settings", "projects"],
] as const;

export async function Dashboard({
  page,
  searchParams,
}: PageProps & { page: Page }) {
  const query: Query = Object.create(null);
  for (const [key, value] of Object.entries(await searchParams)) {
    if (Array.isArray(value)) notFound();
    query[key] = value;
  }
  const [user, available] = await Promise.all([
    account(),
    read(workspacesPath, workspaces),
  ]);
  if (!user) redirect("/");
  if ((query.workspace === undefined) !== (query.project === undefined))
    notFound();
  const workspace = available.find((w) =>
    query.workspace === undefined
      ? w.personal && w.role === "owner"
      : w.id === query.workspace,
  );
  if (!workspace) notFound();
  const projectPath = workspacePath(workspace.id) + "/projects";
  if (
    query.project !== undefined &&
    !resourceId.safeParse(query.project).success
  )
    notFound();
  const selected =
    query.project === undefined
      ? (await read(projectPath, projects))[0]
      : await read(projectPath + "/" + query.project, project);
  if (!selected) redirect(portfolio(workspace.id));
  const path = projectPath + "/" + selected.id;
  const settings = portfolio(workspace.id) + "&project=" + selected.id;
  const status = await read(path + "/reports/status", dashboardStatus);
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
  const props = { path, report, query, base, live, canManage };
  const context =
    page === "prompts" ? ["misses", "variants", "unmeasured"] : ["by"];
  const active = carry(query.snapshotId ? live : base, query, context);
  const current = pages[page];
  const label = ({ id, name }: { id: string; name: string }) => ({ id, name });
  return (
    <div className={ui.shell}>
      <aside className={ui.sidebar}>
        <div className={ui.brand}>
          <Link prefetch={false} href="/dashboard" aria-label="Workspaces">
            <Brand />
          </Link>
        </div>
        <Link
          prefetch={false}
          className={ui.project}
          href={portfolio(workspace.id)}
        >
          <span>
            <small>{workspace.name}</small>
            <strong>{selected.name}</strong>
          </span>
          <Icon name="swap" />
        </Link>
        <nav aria-label="Dashboards" className={ui.nav}>
          {(Object.keys(pages) as Page[]).map((key) => (
            <Link
              prefetch={false}
              key={key}
              aria-current={key === page ? "page" : undefined}
              href={base.replace("/" + page + "?", "/" + key + "?")}
            >
              <Icon name={key} />
              {pages[key]}
            </Link>
          ))}
        </nav>
        <nav aria-label="Management" className={ui.manage}>
          {management
            .filter(([, , view]) => status.reviewed || view !== "library")
            .map(([icon, name, view]) => (
              <Link
                prefetch={false}
                key={view}
                href={settings + "&view=" + view}
              >
                <Icon name={icon} />
                {name}
              </Link>
            ))}
        </nav>
        <div className={ui.profile}>
          <strong>{user.name}</strong>
          <SignOut />
        </div>
      </aside>
      <main className={ui.main}>
        <Toolbar
          {...{ page, path, views, canManage, reset }}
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
          <Prompts {...props} />
        ) : detail ? (
          <Evidence {...props} page={page} />
        ) : page === "visibility" ? (
          <Visibility {...props} />
        ) : (
          <Home
            {...props}
            status={status}
            workspace={workspace}
            project={selected}
            settings={settings}
          />
        )}
        <footer className={ui.spread}>
          <span className={ui.muted}>
            {current} · {query.snapshotId ? "Snapshot" : "Live view"} ·{" "}
            {report.filters.timeZone} · {report.snapshotId.slice(0, 8)}
          </span>
          <Link prefetch={false} href={active}>
            {query.snapshotId ? "Live data" : "Open snapshot"}{" "}
            <Icon name="arrow" />
          </Link>
        </footer>
      </main>
    </div>
  );
}
