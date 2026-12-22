"use client";

import {
  can,
  spendQuote,
  type BudgetBalance,
  type Project,
  type ProviderState,
  type QuoteInput,
  type SpendQuote,
  type Workspace,
} from "@repo/contracts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Modal } from "../modal";
import { portfolio, workspacePath } from "../paths";
import { BudgetForm, Budgets } from "./budgets";
import { ConnectionForm, Connections, type KeyAction } from "./connections";
import { Plan, Review } from "./plan";
import { Targets } from "./targets";
import ui from "../workspace.module.css";
import styles from "../library/library.module.css";

type Panel =
  | KeyAction
  | { type: "Edit budget"; budget: BudgetBalance }
  | { type: "Review quote"; quote: SpendQuote; requestKey: string }
  | { type: "Reserved quote"; quote: SpendQuote };

export type Actions = {
  open: (panel: Panel) => void;
  save: (
    resource: string,
    method: "POST" | "PATCH",
    body: object,
    notice: string,
  ) => void;
};

const errors: Record<string, string> = {
  BUDGET_EXCEEDED:
    "This reservation exceeds the remaining balance. Review your budget or reduce the plan.",
  QUOTE_EXPIRED: "This quote expired. Preview the plan again.",
  QUOTE_CHANGED: "The plan changed. Preview a new quote before reserving.",
  CONNECTION_UNAVAILABLE:
    "Select a verified key with access to the requested models.",
  STALE_CONNECTION: "This key changed. Refresh to see its current version.",
  VALIDATION_FAILED:
    "The supplier could not verify access. Check the key and model permissions.",
  FUNDING_UNAVAILABLE: "This funding source is unavailable.",
  VAULT_UNAVAILABLE: "Encrypted key storage is unavailable.",
  HOLD_IN_USE: "Work has started. This reservation cannot be released.",
  REQUEST_CONFLICT: "The reservation changed. Review it in Budgets.",
  NO_ELIGIBLE_TARGETS: "No selected targets are available for this plan.",
  INVALID_INPUT: "Check your selections and try again.",
  INVALID_MARKET: "Choose an available market for this target.",
  CAP_BELOW_USAGE:
    "The limit must cover all current spending and reservations.",
};

export function Providers({
  workspace,
  project,
  state,
}: {
  workspace: Workspace;
  project: Project;
  state: ProviderState;
}) {
  const router = useRouter();
  const path = workspacePath(workspace.id) + "/projects/" + project.id;
  const back = portfolio(workspace.id) + "&project=" + project.id;
  const spend = can(workspace.role, "spend");
  const manage = can(workspace.role, "connections.manage");
  const tabs = [
    ...(spend ? ["Plan"] : []),
    "Targets",
    ...(manage ? ["Connections"] : []),
    ...(spend ? ["Budgets"] : []),
  ];
  const [selected, setSelected] = useState(tabs[0]!);
  const section = tabs.includes(selected) ? selected : "Targets";
  const [panel, setPanel] = useState<Panel | null>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function open(next: Panel | null) {
    setPanel(next);
    setError("");
    setNotice("");
  }

  function request(
    resource: string,
    method: "POST" | "PATCH" | "GET",
    body: object | undefined,
    notice: string,
  ) {
    setError("");
    setNotice("");
    start(async () => {
      try {
        const response = await fetch(path + resource, {
          method,
          headers: body && { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.timeout(30000),
        });
        if (response.status === 401) return window.location.reload();
        if (response.status === 403 || response.status === 404)
          return setError(
            "Access or project details changed. Reload to continue.",
          );
        const data = await response.json();
        if (!response.ok) {
          setError(errors[data.code] ?? "Unable to complete the request.");
          router.refresh();
          return;
        }
        if (method === "GET")
          return open({
            type: "Reserved quote",
            quote: spendQuote.parse(data),
          });
        if (resource === "/quotes")
          return open({
            type: "Review quote",
            quote: spendQuote.parse(data),
            requestKey: crypto.randomUUID(),
          });
        open(null);
        setNotice(notice);
        if (resource.endsWith("/reserve")) setSelected("Budgets");
        router.refresh();
      } catch {
        setError(
          "Could not confirm the request. Refresh to check the current state.",
        );
      }
    });
  }

  const actions: Actions = { open, save: request };
  function preview(input: QuoteInput) {
    request("/quotes", "POST", input, "");
  }

  return (
    <>
      <Link className={ui.back} prefetch={false} href={back}>
        ← {project.name}
      </Link>
      <div className={styles.head}>
        <h1>Providers and budgets</h1>
        <p>
          {project.name} ·{" "}
          {spend
            ? "Plan and reserve usage"
            : manage
              ? "Manage provider access"
              : "Read only"}
        </p>
      </div>
      <fieldset className={styles.stack} disabled={pending} aria-busy={pending}>
        <div
          className={styles.tabs}
          role="group"
          aria-label="Provider settings"
        >
          {tabs.map((tab) => (
            <button
              key={tab}
              aria-pressed={tab === section}
              onClick={() => {
                open(null);
                setSelected(tab);
              }}
            >
              {tab}
            </button>
          ))}
        </div>
        {!panel && error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {spend && (
          <div hidden={section !== "Plan"}>
            <Plan state={state} back={back} preview={preview} />
          </div>
        )}
        {section === "Targets" && (
          <Targets targets={state.targets} manage={spend} save={request} />
        )}
        {section === "Connections" && <Connections state={state} open={open} />}
        {section === "Budgets" && (
          <Budgets
            state={state}
            actions={actions}
            inspect={(id) => request("/quotes/" + id, "GET", undefined, "")}
          />
        )}
      </fieldset>
      {panel && (
        <Modal
          title={panel.type}
          close={() => open(null)}
          pending={pending}
          wide={"quote" in panel}
        >
          <fieldset className={styles.dialog} disabled={pending}>
            {"quote" in panel ? (
              <Review
                quote={panel.quote}
                budget={state.budgets.find(
                  (item) => item.funding === panel.quote.plan.funding,
                )}
                reserve={
                  panel.type === "Review quote"
                    ? () =>
                        request(
                          "/quotes/" + panel.quote.id + "/reserve",
                          "POST",
                          {
                            requestKey: panel.requestKey,
                            eligible: panel.quote.eligible,
                          },
                          "Budget reserved. No request was sent to a supplier.",
                        )
                    : null
                }
              />
            ) : panel.type === "Edit budget" ? (
              <BudgetForm budget={panel.budget} save={request} />
            ) : (
              <ConnectionForm action={panel} save={request} />
            )}
            {error && <p role="alert">{error}</p>}
          </fieldset>
        </Modal>
      )}
    </>
  );
}
