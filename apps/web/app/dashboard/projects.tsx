"use client";

import {
  can,
  project,
  workspace,
  type ProjectUpdate,
  type Project,
  type Workspace,
} from "@repo/contracts";
import {
  ArrowRight,
  Building2,
  Check,
  ChevronDown,
  FolderOpen,
  LayoutDashboard,
  Plus,
} from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Modal } from "./modal";
import { TrafficCollection } from "./collector";
import { ProjectSummary } from "./summary";
import { Website } from "./website";
import { useMutation } from "./mutation";
import { portfolio, workspacePath, workspacesPath } from "./paths";
import ui from "./workspace.module.css";
import styles from "./projects.module.css";

function Create({ parent }: { parent: Workspace | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { run, pending, error } = useMutation();
  const kind = parent ? "project" : "workspace";
  const title = parent ? "Project name" : "Workspace name";

  return (
    <>
      <Button
        type="button"
        onClick={() => setOpen(true)}
        variant={parent ? "default" : "ghost"}
        size={parent ? "default" : "icon-sm"}
        aria-label={"New " + kind}
        title={"New " + kind}
      >
        <Plus /> {parent && "New project"}
      </Button>
      {open && (
        <Modal
          title={"New " + kind}
          pending={pending}
          close={() => setOpen(false)}
        >
          <form
            className={ui.form}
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
              <Input
                placeholder={parent ? "Acme Analytics" : "Acme Studio"}
                name="name"
                type="text"
                maxLength={80}
                pattern=".*\S.*"
                required
              />
            </label>
            {error && <p role="alert">{error}</p>}
            <Button type="submit" disabled={pending}>
              Create {kind}
            </Button>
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
      <label className={styles.workspace}>
        <Building2 size={15} />
        <select
          aria-label="Workspace"
          title={active.name + " · " + active.role}
          value={active.id}
          onChange={(event) =>
            router.push(portfolio(event.currentTarget.value))
          }
        >
          {workspaces.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <ChevronDown size={13} />
      </label>
      <Create parent={null} />
    </div>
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
  const create = owner && (
    <div className="flex flex-wrap justify-center gap-2">
      <Link
        className={buttonVariants({ variant: "outline" })}
        prefetch={false}
        href={"/start?new=1&workspace=" + workspace.id}
      >
        Set up a website
      </Link>
      <Create parent={workspace} />
    </div>
  );
  return (
    <>
      <div className={ui.row}>
        <h1>Projects</h1>
        {projects.length > 0 && create}
      </div>
      {projects.length === 0 ? (
        <div className={styles.empty}>
          <div className={styles.art} aria-hidden="true">
            <FolderOpen size={34} strokeWidth={1.35} />
          </div>
          <h2>{owner ? "Start your first project" : "No projects assigned"}</h2>
          <p>
            {owner
              ? "Set up your website for automated content or create a project for AI monitoring."
              : "Ask the workspace owner to give you access to a project."}
          </p>
          {create}
        </div>
      ) : (
        <Card className="rounded-lg py-0">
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
                  <span className="min-w-0">
                    <strong>{item.name}</strong>
                    <span className={styles.hint}>Brand settings</span>
                  </span>
                </Link>
                {owner && item.scheduled && (
                  <Badge variant="secondary" className="hidden md:inline-flex">
                    <Check />
                    Scheduling enabled
                  </Badge>
                )}
                <Link
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                  href={
                    "/home?workspace=" + workspace.id + "&project=" + item.id
                  }
                  prefetch={false}
                  aria-label={"Dashboard for " + item.name}
                >
                  <LayoutDashboard /> Dashboard
                </Link>
              </li>
            ))}
          </ul>
        </Card>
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
        adding prompts.
      </p>
    );

  return (
    <>
      <p>
        Add your website and a product to start tracking buyer questions. You
        can verify your domain later.
      </p>
      <div>
        <Link
          className={buttonVariants()}
          href={portfolio(workspace.id) + "&project=" + project.id}
          prefetch={false}
        >
          Set up website <ArrowRight />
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
  const router = useRouter();
  const showReport = useSearchParams().get("report") === "website";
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
      if ("name" in changes) {
        setName(value.name);
        router.refresh();
      }
      setMessage("name" in changes ? "Changes saved." : "Schedule saved.");
    });
  }

  const website = (
    <Website
      path={path}
      workspace={workspace}
      projectId={selected.id}
      showReport={showReport}
    />
  );
  if (showReport) return website;

  return (
    <>
      <div className={ui.row}>
        <h1>{saved.name}</h1>
        {workspace.role === "owner" && (
          <Link
            prefetch={false}
            className={buttonVariants({ variant: "outline" })}
            href={
              "/start?workspace=" + workspace.id + "&project=" + selected.id
            }
          >
            Website setup <ArrowRight />
          </Link>
        )}
      </div>
      {website}
      {can(workspace.role, "connections.manage") && (
        <section className={styles.settings}>
          <TrafficCollection path={path + "/site-events"} />
        </section>
      )}
      {(can(workspace.role, "projects.edit") ||
        can(workspace.role, "schedules.manage")) && (
        <section className={styles.settings}>
          <h2>Project preferences</h2>
          {can(workspace.role, "projects.edit") && (
            <form
              className={styles.rename}
              onSubmit={(event) => {
                event.preventDefault();
                update({ name });
              }}
            >
              <label>
                Project name
                <Input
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
              <Button
                type="submit"
                variant="outline"
                disabled={pending || !name.trim() || name.trim() === saved.name}
              >
                Save changes
              </Button>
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
              <div>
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
                <p>
                  Allow recurring checks for this project. Choose a schedule in
                  AI providers.
                </p>
              </div>
              <Button
                type="submit"
                variant="outline"
                disabled={pending || scheduled === saved.scheduled}
              >
                Save schedule
              </Button>
            </form>
          )}
          {error && <p role="alert">{error}</p>}
          {message && <p role="status">{message}</p>}
        </section>
      )}
      <div className={styles.summary}>
        <ProjectSummary path={path + "/summaries"} />
      </div>
    </>
  );
}
