"use client";

import {
  can,
  project,
  workspace,
  type ProjectUpdate,
  type Project,
  type Workspace,
} from "@repo/contracts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Modal } from "./modal";
import { ProjectSummary } from "./summary";
import { Website } from "./website";
import { useMutation } from "./mutation";
import { portfolio, workspacePath, workspacesPath } from "./paths";
import styles from "./workspace.module.css";

function Create({ parent }: { parent: Workspace | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { run, pending, error } = useMutation();
  const kind = parent ? "project" : "workspace";
  const title = parent ? "Project name" : "Workspace name";

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={parent ? styles.primary : styles.add}
      >
        <span aria-hidden="true">+</span> New {kind}
      </button>
      {open && (
        <Modal
          title={"New " + kind}
          pending={pending}
          close={() => setOpen(false)}
        >
          <form
            className={styles.form}
            onSubmit={(event) => {
              event.preventDefault();
              const name = new FormData(event.currentTarget).get("name");
              run(async (write) => {
                const path = parent
                  ? workspacePath(parent.id) + "/projects"
                  : workspacesPath;
                const result = await write(path, "POST", { name });
                if (parent) {
                  setOpen(false);
                  router.refresh();
                  return;
                }
                const created = workspace.parse(await result.json());
                router.push(portfolio(created.id));
              });
            }}
          >
            <label>
              {title}
              <input
                name="name"
                type="text"
                maxLength={80}
                pattern=".*\S.*"
                required
              />
            </label>
            {error && <p role="alert">{error}</p>}
            <button className={styles.primary} disabled={pending}>
              Create {kind}
            </button>
          </form>
        </Modal>
      )}
    </>
  );
}

export function WorkspacePicker({
  active,
  workspaces,
}: {
  active: Workspace;
  workspaces: Workspace[];
}) {
  const router = useRouter();
  return (
    <div className={styles.picker}>
      <label htmlFor="workspace">Workspace</label>
      <span className={styles.role}>{active.role}</span>
      <select
        id="workspace"
        value={active.id}
        onChange={(event) => router.push(portfolio(event.currentTarget.value))}
      >
        {workspaces.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </select>
      <Create parent={null} />
    </div>
  );
}

function Folder() {
  return (
    <svg width="152" height="118" viewBox="0 0 152 118" aria-hidden="true">
      <path fill="#145a43" d="M15 22q0-7 7-7h34l15 13h56q7 0 7 7v67H15z" />
      <rect
        x="30"
        y="24"
        width="88"
        height="67"
        rx="5"
        fill="#d6f7d8"
        transform="rotate(-8 74 58)"
      />
      <rect
        x="40"
        y="28"
        width="85"
        height="61"
        rx="5"
        fill="white"
        transform="rotate(9 82 55)"
      />
      <defs>
        <clipPath id="cover">
          <path d="M7 52q-1-7 6-7h126q7 0 6 7l-8 49q-1 6-7 6H22q-6 0-7-6Z" />
        </clipPath>
      </defs>
      <g clipPath="url(#cover)">
        <rect x="7" y="45" width="138" height="64" fill="#a3eec4" />
        {Array.from({ length: 21 }, (_, i) => (
          <path
            key={i}
            d={`M0 ${46 + 4 * i}C55 ${43 + 5 * i} 77 ${126 + 1.8 * i} 152 ${32 + 3 * i}`}
            stroke="#16855d"
            fill="none"
            strokeWidth="1.1"
          />
        ))}
      </g>
    </svg>
  );
}

export function ProjectList({
  workspace,
  projects,
}: {
  workspace: Workspace;
  projects: Project[];
}) {
  const owner = can(workspace.role, "projects.create");
  return (
    <>
      <div className={styles.row}>
        <h1>Projects</h1>
        {owner && <Create parent={workspace} />}
      </div>
      {projects.length === 0 ? (
        <div className={styles.empty}>
          <Folder />
          <h2>{owner ? "Start your first project" : "No projects assigned"}</h2>
          <p>
            {owner
              ? "Create a project for each company you track, then choose who can work on it."
              : "Ask the workspace owner to give you access to a project."}
          </p>
        </div>
      ) : (
        <ul className={styles.list}>
          {projects.map((item) => (
            <li key={item.id}>
              <Link
                prefetch={false}
                className={styles.project}
                href={portfolio(workspace.id) + "&project=" + item.id}
                aria-label={item.name}
              >
                <span className={styles.tile} aria-hidden="true">
                  {Array.from(item.name)[0]}
                </span>
                <strong>{item.name}</strong>
                {owner && item.scheduled && <span>Scheduled work enabled</span>}
                <svg viewBox="0 0 20 20" aria-hidden="true">
                  <path d="m8 5 5 5-5 5" />
                </svg>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function ProfileSetup({
  workspace,
  project,
}: {
  workspace: Workspace;
  project: Project;
}) {
  if (!can(workspace.role, "sites.manage"))
    return (
      <p>
        Ask the workspace owner or an admin to finish website setup before
        opening the question library.
      </p>
    );

  return (
    <>
      <p>
        Review your website profile and add a product to start writing buyer
        questions. Verification is required for recurring checks.
      </p>
      <div>
        <Link
          className={styles.primary}
          href={portfolio(workspace.id) + "&project=" + project.id}
          prefetch={false}
        >
          Set up website
        </Link>
      </div>
    </>
  );
}

export function ProjectDetails({
  workspace,
  project: selected,
}: {
  workspace: Workspace;
  project: Project;
}) {
  const { run, pending, error } = useMutation();
  const [saved, setSaved] = useState<Project>(selected);
  const [name, setName] = useState(selected.name);
  const [scheduled, setScheduled] = useState(selected.scheduled);
  const [message, setMessage] = useState("");
  const path = `${workspacePath(workspace.id)}/projects/${selected.id}`;
  function update(changes: ProjectUpdate) {
    setMessage("");
    run(async (write) => {
      const result = await write(path, "PATCH", changes);
      const value = project.parse(await result.json());
      setSaved(value);
      if ("name" in changes) setName(value.name);
      setMessage("name" in changes ? "Changes saved." : "Schedule saved.");
    });
  }

  return (
    <>
      <Link
        className={styles.back}
        prefetch={false}
        href={portfolio(workspace.id)}
      >
        ← All projects
      </Link>
      <div className={styles.row}>
        <h1>{saved.name}</h1>
        <div className={styles.buttons}>
          <Link
            className={styles.primary}
            prefetch={false}
            href={"/home?workspace=" + workspace.id + "&project=" + selected.id}
          >
            Home
          </Link>
          <Link
            className={styles.secondary}
            prefetch={false}
            href={
              portfolio(workspace.id) +
              "&project=" +
              selected.id +
              "&view=providers"
            }
          >
            Providers and budgets
          </Link>
          <Link
            className={styles.secondary}
            prefetch={false}
            href={
              portfolio(workspace.id) +
              "&project=" +
              selected.id +
              "&view=reports"
            }
          >
            Reports
          </Link>
          <Link
            className={styles.primary}
            prefetch={false}
            href={
              portfolio(workspace.id) +
              "&project=" +
              selected.id +
              "&view=checks"
            }
          >
            Checks
          </Link>
        </div>
      </div>
      <Website path={path} workspace={workspace} projectId={selected.id} />
      <ProjectSummary path={path + "/summaries"} />
      {can(workspace.role, "projects.edit") && (
        <form
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault();
            update({ name });
          }}
        >
          <label>
            Project name
            <input
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setMessage("");
              }}
              maxLength={80}
              required
              disabled={pending}
            />
          </label>
          <button
            className={styles.primary}
            disabled={pending || !name.trim() || name.trim() === saved.name}
          >
            Save changes
          </button>
        </form>
      )}
      {can(workspace.role, "schedules.manage") && (
        <form
          className={styles.schedule}
          onSubmit={(event) => {
            event.preventDefault();
            update({ scheduled });
          }}
        >
          <label>
            <input
              type="checkbox"
              checked={scheduled}
              onChange={(event) => {
                setScheduled(event.target.checked);
                setMessage("");
              }}
              disabled={pending}
            />
            Scheduled work
          </label>
          <p>Allow scheduled jobs to read this project when they run.</p>
          <button
            className={styles.secondary}
            disabled={pending || scheduled === saved.scheduled}
          >
            Save schedule
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
    </>
  );
}
