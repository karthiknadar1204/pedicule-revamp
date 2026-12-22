"use client";

import {
  can,
  questionSet,
  review,
  type LibraryFilters,
  type LibraryState,
  type Project,
  type QuestionSet,
  type Review,
  type Workspace,
} from "@repo/contracts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Modal } from "../modal";
import { portfolio, workspacePath } from "../paths";
import { Editor, type Draft } from "./editor";
import { Questions } from "./questions";
import { History, Sets, Snapshot } from "./records";
import { EntityForm, Setup, type Entity } from "./setup";
import ui from "../workspace.module.css";
import styles from "./library.module.css";

type Panel =
  | Draft
  | Entity
  | { type: "Save view"; filters: LibraryFilters }
  | { type: "History"; entries: Review[] }
  | { type: "Approved set"; set: QuestionSet };

export type Actions = {
  manage: boolean;
  open: (panel: Panel) => void;
  load: (resource: string) => void;
  save: (
    resource: string,
    method: "POST" | "PATCH" | "DELETE",
    body: object,
    message: string,
    after?: () => void,
  ) => void;
};

const errors: Record<string, string> = {
  DUPLICATE_NAME: "Choose a different name. This one is already in use.",
  DUPLICATE_QUESTION:
    "This question already exists in the same market and language.",
  STALE_REVISION:
    "The question has changed. Reload to review the latest revision.",
  PROFILE_REQUIRED: "Finish the website profile before editing questions.",
  NO_APPROVED_QUESTIONS: "Approve a monitoring question before creating a set.",
  INVALID_INPUT: "Check the details and try again.",
  BODY_TOO_LARGE: "The import is too large. Try a smaller batch.",
};

export function Library({
  project,
  workspace,
  state,
  setup,
}: {
  setup: boolean;
  project: Project;
  workspace: Workspace;
  state: LibraryState;
}) {
  const router = useRouter();
  const path = workspacePath(workspace.id) + "/projects/" + project.id;
  const back = portfolio(workspace.id) + "&project=" + project.id;
  const [section, setSection] = useState(setup ? "Setup" : "Questions");
  const [pending, start] = useTransition();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const manage = can(workspace.role, "prompts.manage");

  function open(next: Panel | null) {
    setError("");
    setNotice("");
    setPanel(next);
  }

  function request(
    resource: string,
    method: "GET" | "POST" | "PATCH" | "DELETE",
    body?: object,
    message?: string,
    after?: () => void,
  ) {
    setError("");
    setNotice("");
    start(async () => {
      try {
        const response = await fetch(path + resource, {
          method,
          headers: body && { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(30000),
        });
        if (response.status === 401) return window.location.reload();
        if (response.status === 403 || response.status === 404)
          return setError(
            "Access or project details changed. Reload to continue.",
          );
        const result = await response.json();
        if (!response.ok)
          return setError(
            errors[result.code] ??
              "Could not complete the request. Please try again.",
          );
        if (method === "GET") {
          if (resource.endsWith("/history"))
            return open({
              type: "History",
              entries: result.map((entry: unknown) => review.parse(entry)),
            });
          return open({ type: "Approved set", set: questionSet.parse(result) });
        }
        setPanel(null);
        after?.();
        setNotice(
          resource === "/prompts/import"
            ? `Imported ${result.imported} ${result.imported === 1 ? "draft" : "drafts"}.${result.duplicates ? " Skipped " + result.duplicates + " matching rows." : ""}`
            : (message ?? ""),
        );
        router.refresh();
      } catch {
        setError(
          "Could not complete the request. Check your connection and reload.",
        );
      }
    });
  }

  const actions: Actions = {
    manage,
    open,
    load: (resource) => request(resource, "GET"),
    save: request,
  };
  function show(next: string) {
    open(null);
    setSection(next);
  }

  return (
    <>
      <Link className={ui.back} prefetch={false} href={back}>
        ← {project.name}
      </Link>
      <div className={styles.head}>
        <div className={ui.row}>
          <h1>Buyer questions</h1>
          <Link
            className={ui.secondary}
            prefetch={false}
            href={back + "&view=providers"}
          >
            Providers and budgets
          </Link>
        </div>
        <p>
          {state.company} · {state.hostname}
          {!manage && " · Read only"}
        </p>
      </div>
      <fieldset className={styles.stack} disabled={pending} aria-busy={pending}>
        <div className={styles.tabs} role="group" aria-label="Question library">
          {["Questions", "Setup", "Approved sets"].map((name) => (
            <button
              key={name}
              onClick={() => show(name)}
              aria-pressed={section === name}
            >
              {name}
            </button>
          ))}
        </div>
        {!panel && error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {section === "Questions" && (
          <Questions
            state={state}
            actions={actions}
            setup={() => show("Setup")}
          />
        )}
        {section === "Setup" && (
          <Setup state={state} actions={actions} back={back} />
        )}
        {section === "Approved sets" && (
          <Sets state={state} actions={actions} />
        )}
      </fieldset>
      {panel && (
        <Modal
          title={panel.type}
          pending={pending}
          close={() => open(null)}
          wide={panel.type !== "Save view"}
        >
          <fieldset disabled={pending} className={styles.dialog}>
            {panel.type === "Save view" ? (
              <form
                className={styles.stack}
                onSubmit={(event) => {
                  event.preventDefault();
                  const name = new FormData(event.currentTarget).get("name");
                  request(
                    "/saved-views",
                    "POST",
                    { name, filters: panel.filters },
                    "View saved.",
                  );
                }}
              >
                <label>
                  View name
                  <input name="name" maxLength={80} pattern=".*\S.*" required />
                </label>
                <button className={ui.primary}>Save</button>
              </form>
            ) : panel.type === "History" ? (
              <History entries={panel.entries} context={state} />
            ) : panel.type === "Approved set" ? (
              <Snapshot set={panel.set} />
            ) : "group" in panel ? (
              <EntityForm entity={panel} save={request} />
            ) : (
              <Editor state={state} draft={panel} save={request} />
            )}
            {error && <p role="alert">{error}</p>}
          </fieldset>
        </Modal>
      )}
    </>
  );
}
