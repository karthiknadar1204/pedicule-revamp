import {
  analysisHistory,
  analysisReport,
  can,
  checkComparison,
  checkDetail,
  checkList,
  checkSettings,
  contentQueue,
  contentSetup,
  keywordFilter,
  keywordResearch,
  opportunityReport,
  searchFilters,
  searchIntelligence,
  googleStatus,
  schedules,
  runProgress,
  invitations,
  providerState,
  members,
  reportQuery,
  projects,
  resourceId,
  siteState,
  workspaces,
  writingReport,
  type KeywordCountry,
  type Project,
} from "@repo/contracts";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "../app-shell";
import { account, read, readLibrary } from "./api";
import { History } from "./activity";
import { ContentSetupView } from "./content";
import { KeywordDashboard } from "./content/keywords";
import { Opportunities } from "./content/opportunities";
import { ContentQueueView } from "./content/queue";
import { SearchDashboard } from "./content/search";
import { Agents } from "./agents";
import { OperatorDashboard } from "./operations";
import { Checks, Details } from "./checks";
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
  revision?: string;
  section?: string;
  google?: string;
  github?: string;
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
  let researchCountry: KeywordCountry | undefined;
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
        "agents",
        "content",
        "search",
        "keywords",
        "opportunities",
        "queue",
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
    } else if (view === "queue") {
      const endpoint = path + "/content";
      const [analysis, queue, writing] = await Promise.all([
        read(endpoint + "/intelligence", analysisReport),
        read(endpoint + "/queue", contentQueue),
        read(endpoint + "/writing", writingReport),
      ]);
      content = (
        <ContentQueueView
          key={selected.id}
          endpoint={endpoint}
          scope={new URLSearchParams({
            workspace: workspace.id,
            project: selected.id,
          }).toString()}
          analysis={analysis}
          data={queue}
          writing={writing}
        />
      );
    } else if (view === "keywords" || view === "opportunities") {
      const country = keywordFilter.safeParse(query.country);
      if (!country.success) notFound();
      const resource =
        path + "/" + view + (country.data ? "?country=" + country.data : "");
      if (view === "opportunities") {
        const data = await read(resource, opportunityReport);
        researchCountry = data.country;
        content = (
          <Opportunities
            key={selected.id + data.country}
            scope={new URLSearchParams({
              workspace: workspace.id,
              project: selected.id,
            }).toString()}
            data={data}
          />
        );
      } else {
        const data = await read(resource, keywordResearch);
        researchCountry = data.country;
        content = (
          <KeywordDashboard
            key={selected.id + data.country}
            {...details}
            data={data}
          />
        );
      }
    } else if (view === "search") {
      const filters = searchFilters.safeParse({
        country: query.country,
        device: query.device,
      });
      if (!filters.success) notFound();
      const params = new URLSearchParams();
      if (filters.data.country) params.set("country", filters.data.country);
      if (filters.data.device) params.set("device", filters.data.device);
      content = (
        <SearchDashboard
          key={selected.id}
          workspaceId={workspace.id}
          projectId={selected.id}
          manage={can(workspace.role, "connections.manage")}
          filters={filters.data}
          data={await read(
            path + "/google/search?" + params,
            searchIntelligence,
          )}
        />
      );
    } else if (view === "content") {
      const setup = await read(path + "/content", contentSetup);
      reviewed = setup.reviewed;
      const verification =
        setup.manage && setup.url && !setup.verified
          ? await read(path + "/site-profile", siteState)
          : null;
      content = (
        <ContentSetupView
          key={selected.id}
          setup={setup}
          project={selected}
          workspaceId={workspace.id}
          verification={verification}
          result={query.github}
        />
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
    } else if (view === "google") {
      if (!can(workspace.role, "connections.manage")) notFound();
      content = (
        <GoogleConnections
          key={selected.id}
          workspaceId={workspace.id}
          project={selected}
          status={await read(path + "/google", googleStatus)}
          result={query.google}
          onboarding={query.section === "content" || !!query.google}
        />
      );
    } else if (view === "providers") {
      const [state, settings, recurring] = await Promise.all([
        read(path + "/providers", providerState),
        can(workspace.role, "spend")
          ? read(path + "/check-settings", checkSettings)
          : null,
        can(workspace.role, "schedules.manage")
          ? read(path + "/schedules", schedules)
          : [],
      ]);
      content = (
        <Providers
          key={selected.id + (query.section ?? "")}
          initialSection={query.section}
          {...details}
          state={state}
          settings={settings}
          schedules={recurring}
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
      researchCountry={researchCountry}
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
