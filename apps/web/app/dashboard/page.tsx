import {
  activities,
  analysisHistory,
  can,
  checkComparison,
  checkDetail,
  checkList,
  checkSettings,
  schedules,
  runProgress,
  invitations,
  providerState,
  members,
  project,
  projects,
  resourceId,
  siteState,
  workspaces,
  type Activity,
} from "@repo/contracts";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Brand } from "../brand";
import { SignOut } from "../google-sign-in";
import { account, read, readLibrary } from "./api";
import { Checks, Details } from "./checks";
import { Library } from "./library";
import { Providers } from "./providers";
import { Reports } from "./reports";
import { Members } from "./members";
import { portfolio, workspacesPath, workspacePath } from "./paths";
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

const actions = {
  "workspace.created": "Created workspace",
  "project.created": "Created project",
  "project.renamed": "Renamed project",
  "schedule.enabled": "Enabled scheduled work for",
  "schedule.disabled": "Disabled scheduled work for",
  "invitation.created": "Invited",
  "invitation.revoked": "Revoked invitation for",
  "invitation.accepted": "Accepted invitation for",
  "member.updated": "Changed access for",
  "member.removed": "Removed",
  "ownership.transferred": "Transferred ownership to",
} satisfies Record<Activity["action"], string>;

const timestamp = new Intl.DateTimeFormat("en", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
  timeZoneName: "short",
});

function History({ records }: { records: Activity[] }) {
  return (
    <>
      <h1>Activity</h1>
      <ol className={styles.list}>
        {records.map((entry) => (
          <li key={entry.id} className={styles.row}>
            <div>
              <strong>
                {actions[entry.action]} {entry.subject}
              </strong>
              <p>{entry.actorName}</p>
            </div>
            <time dateTime={entry.createdAt}>
              {timestamp.format(new Date(entry.createdAt))}
            </time>
          </li>
        ))}
      </ol>
    </>
  );
}

function distinguishNames<T extends { id: string; name: string }>(items: T[]) {
  const counts = new Map<string, number>();
  for (const { name } of items) counts.set(name, (counts.get(name) ?? 0) + 1);
  return items.map((item) =>
    counts.get(item.name) === 1
      ? item
      : {
          ...item,
          name: `${item.name} (${item.id.slice(0, 8)})`,
        },
  );
}

type Query = {
  workspace?: string;
  project?: string;
  view?: string;
  check?: string;
  revision?: string;
  section?: string;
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
  let content;
  if (query.project !== undefined) {
    if (
      !query.workspace ||
      !["projects", "library", "providers", "checks", "reports"].includes(
        view,
      ) ||
      !resourceId.safeParse(query.project).success
    )
      notFound();
    const selected = await read(`${api}/projects/${query.project}`, project);
    const path = `${api}/projects/${selected.id}`;
    const details = { workspace, project: selected };
    if (view === "reports") {
      content = <Reports {...details} query={query} />;
    } else if (view === "checks") {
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
        content = (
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
      } else {
        content = (
          <Checks
            key={selected.id}
            {...details}
            initial={await read(path + "/checks", checkList)}
          />
        );
      }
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
        projects={distinguishNames(await read(api + "/projects", projects))}
      />
    );
  } else if (manageMembers && view === "members") {
    const [people, pending, assigned] = await Promise.all([
      read(api + "/members", members),
      read(api + "/invitations", invitations),
      read(api + "/projects", projects),
    ]);
    content = (
      <Members
        key={workspace.id}
        workspace={workspace}
        people={people}
        invitations={pending}
        projects={distinguishNames(assigned)}
      />
    );
  } else if (viewHistory && view === "activity") {
    content = <History records={await read(api + "/activity", activities)} />;
  } else {
    notFound();
  }

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <Brand />
        <div className={styles.account}>
          <strong>{user.name}</strong>
          <p>{user.email}</p>
        </div>
        <SignOut />
      </header>
      <div className={styles.layout}>
        <aside>
          <WorkspacePicker
            key={workspace.id}
            active={workspace}
            workspaces={distinguishNames(available)}
          />
          <nav aria-label="Workspace">
            <Link
              prefetch={false}
              href={base}
              aria-current={
                query.project !== undefined || view === "projects"
                  ? "page"
                  : undefined
              }
            >
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M2 6V4a1 1 0 0 1 1-1h5l2 2h7a1 1 0 0 1 1 1v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2zM2 8h16" />
              </svg>
              Projects
            </Link>
            {manageMembers && (
              <Link
                prefetch={false}
                href={base + "&view=members"}
                aria-current={view === "members" ? "page" : undefined}
              >
                <svg viewBox="0 0 20 20" aria-hidden="true">
                  <circle cx="7" cy="6" r="3" />
                  <path d="M1.5 17v-1c0-5.3 11-5.3 11 0v1M13 3a3 3 0 0 1 0 6m2 3q3.5.8 3.5 4v1" />
                </svg>
                Members
              </Link>
            )}
            {viewHistory && (
              <Link
                prefetch={false}
                href={base + "&view=activity"}
                aria-current={view === "activity" ? "page" : undefined}
              >
                <svg viewBox="0 0 20 20" aria-hidden="true">
                  <path d="M2 7a8 8 0 1 1 .5 7M2 3v4h4M10 6v4l3 2" />
                </svg>
                Activity
              </Link>
            )}
          </nav>
        </aside>
        <main>{content}</main>
      </div>
    </div>
  );
}
