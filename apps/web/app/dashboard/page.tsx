import {
  analysisHistory,
  can,
  checkComparison,
  checkDetail,
  checkList,
  checkSettings,
  googleStatus,
  searchDashboard,
  searchFilters,
  schedules,
  runProgress,
  invitations,
  providerState,
  workflowHistory,
  members,
  reportQuery,
  projects,
  resourceId,
  siteState,
  workspaces,
  type Project,
} from "@repo/contracts";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "../app-shell";
import { account, read, readLibrary } from "./api";
import { History } from "./activity";
import { Agents } from "./agents";
import { OperatorDashboard } from "./operations";
import { Checks, Details } from "./checks";
import { SearchView } from "./search";
import { Content } from "./content";
import { GoogleConnections } from "./google";
import { Library } from "./library";
import { Providers } from "./providers";
import { Reports } from "./reports";
import { Members } from "./members";
import {
  distinguishNames,
  portfolio,
  workspacesPath,
  workspacePath,
} from "./paths";
import {
  ProfileSetup,
  ProjectDetails,
  ProjectList,
  WorkspacePicker,
} from "./projects";
import styles from "./workspace.module.css";

export const metadata = {
  title: "Dashboard | Pedicule",
  robots: { index: false },
};

type Query = {
  workspace?: string;
  project?: string;
  context?: string;
  view?: string;
  check?: string;
  article?: string;
  revision?: string;
  section?: string;
  google?: string;
  from?: string;
  to?: string;
  country?: string;
  device?: string;
  days?: string;
};

export default async function Dashboard({
  searchParams,
}: {
  searchParams: Promise<Query>;
}) {
  const query = await searchParams;
  const [user, available] = await Promise.all([
    account(),
    read(workspacesPath, workspaces),
  ]);
  if (!user) redirect("/");
  const workspace =
    query.workspace === undefined
      ? available.find((item) => item.personal && item.role === "owner")
      : available.find((item) => item.id === query.workspace);
  if (!workspace) notFound();

  const manageMembers = can(workspace.role, "members.manage");
  const viewHistory = can(workspace.role, "activity.read");
  const base = portfolio(workspace.id);
  const api = workspacePath(workspace.id);
  const view = query.view ?? "projects";
  if (
    query.article !== undefined &&
    (view !== "content" || !resourceId.safeParse(query.article).success)
  )
    notFound();
  if (
    query.check !== undefined &&
    (view !== "checks" || !resourceId.safeParse(query.check).success)
  )
    notFound();
  if (
    query.context !== undefined &&
    (query.project !== undefined ||
      !["members", "activity", "operations"].includes(view) ||
      !resourceId.safeParse(query.context).success)
  )
    notFound();
  const accessible = await read(api + "/projects", projects);
  if (view === "agents" && query.project === undefined) {
    if (!can(workspace.role, "agents.manage")) notFound();
    if (!accessible[0]) redirect(base);
    redirect(
      "/settings/agents?" +
        new URLSearchParams({
          workspace: workspace.id,
          project: accessible[0].id,
        }),
    );
  }
  const choices = distinguishNames(accessible);
  const requested = query.project ?? query.context;
  const selected: Project | null =
    accessible.find((item) => item.id === requested) ?? null;
  if (requested !== undefined && !selected) notFound();
  let reviewed = true;
  let content;
  if (query.project !== undefined) {
    if (
      !query.workspace ||
      ![
        "projects",
        "library",
        "providers",
        "checks",
        "reports",
        "google",
        "search",
        "content",
        "agents",
      ].includes(view) ||
      !resourceId.safeParse(query.project).success
    )
      notFound();
    if (!selected) notFound();
    const path = `${api}/projects/${selected.id}`;
    const details = { workspace, project: selected };
    if (view === "reports") {
      content = <Reports {...details} query={query} />;
    } else if (view === "checks") {
      let detail;
      if (query.check) {
        const checkPath = path + "/checks/" + query.check;
        const [check, progress] = await Promise.all([
          read(checkPath, checkDetail),
          read(checkPath + "/progress", runProgress),
        ]);
        const comparison =
          check.comparisonId === check.id
            ? [check]
            : await read(
                path + "/checks/" + check.id + "/comparison",
                checkComparison,
              );
        const selectedCheck =
          comparison.find((item) => item.id === check.id) ?? check;
        const analysis =
          selectedCheck.answer && selectedCheck.purpose === "measurement"
            ? await read(
                path + "/answers/" + selectedCheck.answer.id + "/analysis",
                analysisHistory,
              )
            : null;
        const revision =
          query.revision === undefined ? null : Number(query.revision);
        if (
          revision !== null &&
          !analysis?.versions.some((item) => item.revision === revision)
        )
          notFound();
        const reviewed = check.decision
          ? await read(path + "/site-profile", {
              parse: (value) =>
                value !== null && siteState.parse(value).profile.reviewed,
            })
          : false;
        detail = (
          <Details
            key={check.id + "-" + revision}
            revision={revision}
            {...details}
            initial={selectedCheck}
            analysis={analysis}
            comparison={comparison}
            progress={progress}
            reviewed={reviewed}
          />
        );
      }
      content = (
        <>
          <Checks
            key={selected.id}
            {...details}
            detailOpen={!!detail}
            initial={await read(path + "/checks", checkList)}
          />
          {detail}
        </>
      );
    } else if (view === "agents") {
      if (!can(workspace.role, "agents.manage")) notFound();
      content = (
        <Agents
          key={selected.id}
          workspaceId={workspace.id}
          project={selected}
        />
      );
    } else if (view === "content") {
      if (!can(workspace.role, "reports.read")) notFound();
      content = (
        <Content
          key={selected.id}
          article={query.article}
          owner={workspace.role === "owner"}
          path={path + "/content"}
          base={base + "&project=" + selected.id}
        />
      );
    } else if (view === "search") {
      if (!can(workspace.role, "reports.read")) notFound();
      const { from, to, country, device } = query;
      const filters = searchFilters.safeParse({ from, to, country, device });
      if (!filters.success) notFound();
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(filters.data))
        if (value) params.set(key, value);
      const endpoint = path + "/google/search";
      const data = await read(endpoint + "?" + params, searchDashboard);
      content = (
        <SearchView
          key={selected.id + "?" + params}
          data={data}
          filters={filters.data}
          path={endpoint}
          base={base + "&project=" + selected.id}
        />
      );
    } else if (view === "google") {
      if (!can(workspace.role, "connections.manage")) notFound();
      content = (
        <GoogleConnections
          key={selected.id}
          workspaceId={workspace.id}
          project={selected}
          status={await read(path + "/google", googleStatus)}
          result={query.google}
        />
      );
    } else if (view === "providers") {
      const [state, settings, recurring, history] = await Promise.all([
        read(path + "/providers", providerState),
        can(workspace.role, "spend")
          ? read(path + "/check-settings", checkSettings)
          : null,
        can(workspace.role, "schedules.manage")
          ? read(path + "/schedules", schedules)
          : [],
        can(workspace.role, "spend")
          ? read(path + "/workflows", workflowHistory)
          : null,
      ]);
      content = (
        <Providers
          key={selected.id + (query.section ?? "")}
          initialSection={query.section}
          {...details}
          state={state}
          settings={settings}
          schedules={recurring}
          history={history}
        />
      );
    } else if (view === "library") {
      const state = await readLibrary(path);
      reviewed = !!state;
      content = state ? (
        <Library
          key={selected.id + (query.section === "setup" ? "-setup" : "")}
          setup={query.section === "setup"}
          {...details}
          state={state}
        />
      ) : (
        <>
          <Link
            className={styles.back}
            prefetch={false}
            href={base + "&project=" + selected.id}
          >
            ← {selected.name}
          </Link>
          <h1>Buyer questions</h1>
          <div className={styles.summary}>
            <ProfileSetup {...details} />
          </div>
        </>
      );
    } else {
      content = <ProjectDetails key={selected.id} {...details} />;
    }
  } else if (view === "projects") {
    content = (
      <ProjectList
        key={workspace.id}
        workspace={workspace}
        projects={choices}
      />
    );
  } else if (manageMembers && view === "members") {
    const [people, pending] = await Promise.all([
      read(api + "/members", members),
      read(api + "/invitations", invitations),
    ]);
    content = (
      <Members
        key={workspace.id}
        workspace={workspace}
        people={people}
        invitations={pending}
        projects={choices}
      />
    );
  } else if (viewHistory && view === "activity") {
    content = <History workspaceId={workspace.id} query={query} />;
  } else if (view === "operations" && user.operator) {
    const context = selected ? "&context=" + selected.id : "";
    return (
      <main className="mx-auto max-w-6xl px-5 py-9">
        <Link
          prefetch={false}
          href={
            selected
              ? "/home?workspace=" + workspace.id + "&project=" + selected.id
              : base
          }
          className={styles.back}
        >
          ← Back to {selected?.name ?? workspace.name}
        </Link>
        <OperatorDashboard
          base={base + "&view=operations" + context}
          section={query.section ?? "health"}
          days={query.days ?? "7"}
        />
      </main>
    );
  } else {
    notFound();
  }

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (
      view !== "search" &&
      typeof value === "string" &&
      (Object.hasOwn(reportQuery.shape, key) || key === "snapshotId")
    )
      params.set(key, value);
  }
  return (
    <AppShell
      user={user}
      workspace={workspace}
      project={selected}
      view={view}
      choices={choices}
      workspaces={distinguishNames(available)}
      filters={params.size ? "&" + params : ""}
      reviewed={reviewed}
      picker={
        <WorkspacePicker
          key={workspace.id}
          active={workspace}
          workspaces={distinguishNames(available)}
        />
      }
    >
      <div className={styles.shell}>{content}</div>
    </AppShell>
  );
}
