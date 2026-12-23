"use client";

import {
  acceptInput,
  type Member,
  type Project,
  type Workspace,
  type Invitation,
} from "@repo/contracts";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Modal } from "./modal";
import { useMutation } from "./mutation";
import { portfolio, workspacePath } from "./paths";
import styles from "./workspace.module.css";

type Access = { workspace: Workspace; projects: Project[] };

function ShareLink({ link, close }: { link: string; close: () => void }) {
  const [notice, setNotice] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setNotice("Link copied.");
    } catch {
      setNotice("Select the link and copy it manually.");
    }
  }
  return (
    <Modal title="Share invitation" close={close} pending={false}>
      <div className={styles.form}>
        <p>
          Send this link to the invited person. It works once and expires in
          seven days. Copy it before closing this window.
        </p>
        <label>
          Invitation link
          <input
            readOnly
            value={link}
            onFocus={(event) => event.target.select()}
          />
        </label>
        {notice && <p role="status">{notice}</p>}
        <div className={styles.buttons}>
          <button className={styles.primary} onClick={copy}>
            Copy link
          </button>
          <button className={styles.secondary} onClick={close}>
            Done
          </button>
        </div>
      </div>
    </Modal>
  );
}

function AccessForm({
  workspace,
  projects,
  member,
  close,
}: Access & { member: Member | null; close: () => void }) {
  const [mode, setMode] = useState<"edit" | "remove" | "transfer">("edit");
  const [link, setLink] = useState("");
  const { run, pending, error } = useMutation();
  const api = workspacePath(workspace.id);
  const person =
    member && api + "/members/" + encodeURIComponent(member.userId);
  const router = useRouter();
  function finish() {
    close();
    router.refresh();
  }

  if (link) return <ShareLink link={link} close={finish} />;

  if (person && member && mode !== "edit") {
    const remove = mode === "remove";
    return (
      <Modal
        confirmation
        title={remove ? "Remove member?" : "Transfer ownership?"}
        close={close}
        pending={pending}
      >
        <div className={styles.form}>
          <p>
            {remove
              ? `${member.email} will lose access to all projects in ${workspace.name}.`
              : `${member.email} will manage members and project access for ${workspace.name}. You’ll become an admin with access to all current projects.`}
          </p>
          {error && <p role="alert">{error}</p>}
          <div className={styles.buttons}>
            <button
              className={styles.danger}
              disabled={pending}
              onClick={() =>
                run(async (write) => {
                  if (remove) {
                    await write(person, "DELETE");
                    finish();
                    return;
                  }
                  await write(api + "/transfer", "POST", {
                    userId: member.userId,
                  });
                  window.location.replace(portfolio(workspace.id));
                })
              }
            >
              {remove ? "Confirm removal" : "Confirm transfer"}
            </button>
            <button
              className={styles.secondary}
              disabled={pending}
              onClick={close}
            >
              Cancel
            </button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      title={member ? "Manage access" : "Invite member"}
      pending={pending}
      close={close}
    >
      <form
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          run(async (write) => {
            const access = {
              role: fields.get("role"),
              projectIds: fields.getAll("projects"),
            };
            if (!access.projectIds.length)
              throw new Error("Choose at least one project.");
            if (person) {
              await write(person, "PATCH", access);
              finish();
              return;
            }
            const response = await write(api + "/invitations", "POST", {
              ...access,
              email: fields.get("email"),
            });
            const { token } = acceptInput.parse(await response.json());
            setLink(window.location.origin + "/invite#" + token);
          });
        }}
      >
        {member ? (
          <p>{member.email}</p>
        ) : (
          <label>
            Email address
            <input type="email" name="email" autoComplete="off" required />
          </label>
        )}
        <label>
          Role
          <select name="role" defaultValue={member?.role ?? "viewer"}>
            <option value="viewer">Viewer</option>
            <option value="editor">Editor</option>
            <option value="admin">Admin</option>
          </select>
        </label>
        <fieldset>
          <legend>Projects</legend>
          {projects.map((item) => (
            <label key={item.id}>
              <input
                type="checkbox"
                name="projects"
                value={item.id}
                defaultChecked={member?.projectIds.includes(item.id)}
              />
              {item.name}
            </label>
          ))}
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <button className={styles.primary} disabled={pending}>
          {member ? "Save changes" : "Create invitation"}
        </button>
        {member && (
          <div className={styles.buttons}>
            {!workspace.personal && (
              <button
                type="button"
                className={styles.secondary}
                disabled={pending}
                onClick={() => setMode("transfer")}
              >
                Transfer ownership
              </button>
            )}
            <button
              type="button"
              className={styles.remove}
              disabled={pending}
              onClick={() => setMode("remove")}
            >
              Remove member
            </button>
          </div>
        )}
      </form>
    </Modal>
  );
}

function PendingInvite({
  workspace,
  invitation,
  names,
}: {
  workspace: Workspace;
  invitation: Invitation;
  names: string;
}) {
  const { run, pending, error } = useMutation();
  const router = useRouter();
  return (
    <li className={styles.row}>
      <div>
        <strong>{invitation.email}</strong>
        <p>
          <span className={styles.role}>{invitation.role}</span> · {names}
        </p>
        <p>
          Expires{" "}
          {new Date(invitation.expiresAt).toLocaleDateString("en", {
            month: "short",
            day: "numeric",
            timeZone: "UTC",
          })}
        </p>
        {error && <p role="alert">{error}</p>}
      </div>
      <button
        type="button"
        className={styles.remove}
        disabled={pending}
        onClick={() =>
          run(async (write) => {
            await write(
              workspacePath(workspace.id) + "/invitations/" + invitation.id,
              "DELETE",
            );
            router.refresh();
          })
        }
      >
        Revoke invitation
      </button>
    </li>
  );
}

export function Members({
  workspace,
  projects,
  people,
  invitations,
}: Access & { people: Member[]; invitations: Invitation[] }) {
  const [editing, setEditing] = useState<Member | null | undefined>(undefined);
  const labels = new Map(projects.map((item) => [item.id, item.name]));
  const names = (ids: string[]) => ids.map((id) => labels.get(id)).join(", ");

  return (
    <>
      <div className={styles.row}>
        <h1>Team</h1>
        {projects.length > 0 && (
          <button className={styles.primary} onClick={() => setEditing(null)}>
            Invite member
          </button>
        )}
      </div>
      {!projects.length && <p>Create a project before inviting members.</p>}
      <ul className={styles.list}>
        {people.map((member) => (
          <li key={member.userId} className={styles.row}>
            <div>
              <strong>{member.name}</strong>
              <p>{member.email}</p>
              <p>
                <span className={styles.role}>{member.role}</span> ·{" "}
                {member.role === "owner"
                  ? "All projects"
                  : names(member.projectIds)}
              </p>
            </div>
            {member.role !== "owner" && (
              <button
                className={styles.secondary}
                onClick={() => setEditing(member)}
              >
                Manage access
              </button>
            )}
          </li>
        ))}
      </ul>
      {invitations.length > 0 && (
        <>
          <h2>Pending invitations</h2>
          <ul className={styles.list}>
            {invitations.map((invitation) => (
              <PendingInvite
                key={invitation.id}
                invitation={invitation}
                workspace={workspace}
                names={names(invitation.projectIds)}
              />
            ))}
          </ul>
        </>
      )}
      {editing !== undefined && (
        <AccessForm
          workspace={workspace}
          projects={projects}
          member={editing}
          close={() => setEditing(undefined)}
        />
      )}
    </>
  );
}
