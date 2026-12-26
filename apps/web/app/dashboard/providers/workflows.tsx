"use client";

import {
  automationModels,
  modelRoles,
  reconcileWorkflow,
  resourceId,
  roleLabels,
  type ModelRole,
  type ProviderState,
  type WorkflowHistory,
  type WorkflowOperation,
} from "@repo/contracts";
import { ChevronRight, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Modal } from "../modal";
import { useMutation } from "../mutation";
import { useRefresh } from "../refresh";
import { suppliers, time, usd } from "./format";

const serviceMessages = {
  disabled: "Workflow execution is off. Configure Inngest to run model checks.",
  misconfigured:
    "Inngest configuration is incomplete. Check the event and signing keys.",
  outdated:
    "The workflow worker is running a different version. Update it before starting new checks.",
  offline:
    "The workflow worker is unreachable. Refresh after the service recovers.",
  ready: "",
};

const stages = {
  probe: "Check model access",
  submit: "Send test request",
  collect: "Retrieve response",
  finish: "Save result",
};

const operationNames = {
  access: "Access check",
  test: "Model test",
};

const errors: Record<string, string> = {
  AUTHORIZATION_CHANGED:
    "Project access changed. Check the current permissions.",
  PRICE_CHANGED: "The model price changed. Review the current settings.",
  INVALID_RESULT:
    "The provider returned an unusable result. Review any recorded cost.",
  PROVIDER_REJECTED:
    "The provider rejected the request. Check model access and key permissions.",
  PROVIDER_RETRY:
    "The provider is temporarily unavailable. Another attempt is scheduled.",
  WORKER_INTERRUPTED:
    "The worker stopped. The workflow will resume from its last saved step.",
  RETRIES_EXHAUSTED: "Automatic retries stopped after repeated failures.",
  RECEIPT_REQUIRED: "The provider response could not be confirmed.",
  CONNECTION_UNAVAILABLE: "Verify a project key with access to this model.",
  STALE_CONNECTION:
    "The selected key changed. Check the current model settings.",
  REQUEST_CONFLICT:
    "Check recent activity for an existing request before starting another.",
  QUEUE_CHANGED: "The workflow changed. Review its latest status.",
  INVALID_INPUT: "Check the model or provider response ID and try again.",
};

const actionNames = {
  test: "Run model test",
  cancel: "Cancel workflow",
  retry: "Retry workflow",
};

type Confirmation = {
  action: keyof typeof actionNames;
  description: string;
  endpoint: string;
  body: object;
};

function Status({ item }: { item: WorkflowOperation }) {
  const attention =
    item.stalled || item.status === "failed" || item.status === "uncertain";
  return (
    <Badge
      variant={attention ? "destructive" : "secondary"}
      className="capitalize"
    >
      {item.stalled
        ? "Stalled"
        : item.status === "uncertain"
          ? "Needs review"
          : item.status}
    </Badge>
  );
}

function modelName(model: string) {
  return (
    automationModels.find((entry) => entry.model === model)?.label ?? model
  );
}

function Details({
  item,
  pending,
  ready,
  confirm,
  send,
}: {
  item: WorkflowOperation;
  pending: boolean;
  ready: boolean;
  confirm: (action: Confirmation) => void;
  send: (endpoint: string, body: object) => void;
}) {
  const [responseId, setResponseId] = useState("");
  const endpoint = "/" + item.id;
  const reconciliation = reconcileWorkflow.safeParse({
    responseId: responseId.trim(),
  });
  const fields = [
    ["Task", roleLabels[item.role]],
    ["Model", item.model],
    ["Stage", stages[item.stage]],
    ["Attempts", item.attempts],
    ["Requested", time(item.createdAt)],
    ["Updated", time(item.updatedAt)],
    [
      "Next attempt",
      item.status === "waiting" && item.nextAt ? time(item.nextAt) : null,
    ],
    ["Operation ID", item.id],
    ["Provider response ID", item.responseId],
    ["Estimated cost", item.costMicros === null ? null : usd(item.costMicros)],
  ] as const;
  return (
    <div className="grid gap-5 text-sm">
      <Status item={item} />
      {item.stalled && (
        <p role="alert">
          Progress stopped at “{stages[item.stage]}”. Review this run before
          starting another.
        </p>
      )}
      {item.status === "uncertain" && (
        <p role="alert">
          The provider may have charged for this request. Check the provider’s
          activity before sending another test.
        </p>
      )}
      {item.error && (
        <p className="text-muted-foreground">
          {errors[item.error] ??
            "Check the workflow status and provider account."}
        </p>
      )}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-3">
        {fields.map(
          ([name, value]) =>
            value !== null && (
              <div key={name} className="contents">
                <dt className="text-muted-foreground">{name}</dt>
                <dd className="text-right wrap-anywhere">{value}</dd>
              </div>
            ),
        )}
      </dl>
      {item.canReconcile && (
        <form
          className="grid gap-2 border-t pt-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (reconciliation.success && ready && !pending) {
              send(endpoint + "/reconcile", reconciliation.data);
            }
          }}
        >
          <Label htmlFor="response-id">Provider response ID</Label>
          <Input
            id="response-id"
            autoComplete="off"
            value={responseId}
            placeholder="resp_…"
            onChange={(event) => setResponseId(event.currentTarget.value)}
          />
          <p className="text-muted-foreground">
            Retrieve the original response without sending a new model request.
          </p>
          <Button
            type="submit"
            disabled={!ready || pending || !reconciliation.success}
          >
            Reconcile receipt
          </Button>
        </form>
      )}
      {item.canCancel && (
        <Button
          variant="destructive"
          disabled={pending}
          onClick={() =>
            confirm({
              action: "cancel",
              endpoint: endpoint + "/cancel",
              body: {},
              description:
                "Stop pending work for this operation. Its history will remain available.",
            })
          }
        >
          Cancel workflow
        </Button>
      )}
      {item.canRetry && (
        <Button
          disabled={!ready || pending}
          onClick={() =>
            confirm({
              action: "retry",
              endpoint: endpoint + "/retry",
              body: {},
              description:
                item.mode === "test"
                  ? "Resume the saved operation. If the test request has not been sent, your provider may charge for one request."
                  : "Resume the access check using the saved operation.",
            })
          }
        >
          Retry workflow
        </Button>
      )}
    </div>
  );
}

export function WorkflowActivity({
  path,
  state,
  history,
}: {
  path: string;
  state: ProviderState;
  history: WorkflowHistory;
}) {
  const router = useRouter();
  const [refreshing, transition] = useTransition();
  const [selected, setSelected] = useState<ModelRole>();
  const [detailsId, setDetailsId] = useState<string>();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const { run, pending, error, clearError } = useMutation();
  const { operations, service, queue } = history;
  const ready = service === "ready";
  const detail = operations.find((entry) => entry.id === detailsId);
  const active = operations.some((op) => op.nextAt !== null);
  useRefresh(
    active || service === "offline" || service === "outdated",
    ready ? 3500 : 15000,
  );
  const roles = modelRoles.filter((role) => state.automation?.[role]);
  const role = selected && roles.includes(selected) ? selected : roles[0];
  const selection = role && state.automation?.[role];
  const key = state.connections.find(
    (entry) =>
      entry.id === selection?.connectionId && entry.status === "verified",
  );
  const target = state.targets.find(
    (entry) => entry.id === selection?.targetId,
  );
  const route =
    role && key && target && state.vaultReady
      ? {
          role,
          connectionId: key.id,
          model: target.model,
          version: key.version,
        }
      : null;

  function send(endpoint: string, body: object) {
    run(async (write) => {
      try {
        const res = await write(
          path + "/workflows" + endpoint,
          "POST",
          body,
          errors,
        );
        const { id } = await res.json();
        setDetailsId(resourceId.parse(id));
        setConfirmation(undefined);
      } finally {
        router.refresh();
      }
    });
  }
  function confirm(action?: Confirmation) {
    clearError();
    setConfirmation(action);
  }
  const message = error && (
    <p className="text-sm text-destructive" role="alert">
      {error}
    </p>
  );
  return (
    <section
      id="workflow-activity"
      aria-labelledby="workflow-title"
      className="grid min-w-0 scroll-mt-24 gap-3 rounded-lg border bg-card p-4 text-sm"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 id="workflow-title" className="font-medium">
          Workflow activity
        </h3>
        <Badge variant={ready ? "secondary" : "outline"} className="capitalize">
          {service}
        </Badge>
        <Button
          className="ml-auto"
          variant="ghost"
          size="icon-sm"
          aria-label="Refresh workflow activity"
          disabled={refreshing || pending}
          onClick={() => transition(() => router.refresh())}
        >
          <RefreshCw className={refreshing ? "animate-spin" : ""} />
        </Button>
      </div>
      {!ready && (
        <p role="status" className="text-muted-foreground">
          {serviceMessages[service]}
        </p>
      )}
      {route && target && key ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={route.role}
              items={roles.map((r) => ({ value: r, label: roleLabels[r] }))}
              onValueChange={(value) => value && setSelected(value)}
            >
              <SelectTrigger
                aria-label="Saved model role"
                className="min-w-0 flex-[1_1_17rem]"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {roles.map((r) => (
                  <SelectItem key={r} value={r}>
                    {roleLabels[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              disabled={pending || !ready}
              onClick={() =>
                send("", {
                  ...route,
                  requestKey: crypto.randomUUID(),
                  mode: "access",
                })
              }
            >
              Check access
            </Button>
            <Button
              variant="outline"
              disabled={pending || !ready}
              onClick={() =>
                confirm({
                  action: "test",
                  endpoint: "",
                  body: {
                    ...route,
                    requestKey: crypto.randomUUID(),
                    mode: "test",
                  },
                  description: `Send one short request to ${target.assistant} with ${suppliers[key.supplier]} ${key.masked}. Your provider may charge for this test. Web search is off.`,
                })
              }
            >
              Test model
            </Button>
          </div>
          <p className="text-muted-foreground">
            {target.assistant} · {suppliers[key.supplier]} {key.masked}. Access
            checks only read model availability.
          </p>
        </>
      ) : (
        ready && (
          <p className="text-muted-foreground">
            Select a verified key in Model settings to check access.
          </p>
        )
      )}
      {active && (
        <p className="text-muted-foreground" role="status">
          {queue.inFlight} running · {queue.pending} pending
          {queue.oldestPendingMinutes
            ? ` · Oldest due ${queue.oldestPendingMinutes} min ago`
            : null}
        </p>
      )}
      {(queue.wedged > 0 || queue.failed > 0) && (
        <div role="alert" className="grid gap-1 text-destructive">
          {queue.wedged > 0 && (
            <p>{queue.wedged} stalled at the attempt limit</p>
          )}
          {queue.failed > 0 && (
            <p>
              {queue.failed} reached the retry limit in the past 7 days ·{" "}
              {queue.failedKinds
                .map((kind) =>
                  kind === "access" ? "Access checks" : "Model tests",
                )
                .join(", ")}
            </p>
          )}
        </div>
      )}
      {!detail && !confirmation && message}
      {operations.length > 0 && (
        <ul className="max-h-72 min-w-0 divide-y overflow-y-auto border-t">
          {operations.map((item) => (
            <li key={item.id}>
              <Button
                className="h-auto w-full justify-between gap-2 px-1 py-3 text-left whitespace-normal"
                variant="ghost"
                onClick={() => {
                  clearError();
                  setDetailsId(item.id);
                }}
              >
                <span className="grid min-w-0 flex-1 gap-1">
                  <span className="wrap-anywhere">
                    {operationNames[item.mode]} · {modelName(item.model)}
                  </span>
                  <span className="text-xs font-normal text-muted-foreground">
                    {time(item.createdAt)} · {stages[item.stage]} ·{" "}
                    {item.attempts}{" "}
                    {item.attempts === 1 ? "attempt" : "attempts"}
                  </span>
                </span>
                <Status item={item} />
                <ChevronRight className="text-muted-foreground" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {detail && (
        <Modal
          title={operationNames[detail.mode]}
          close={() => {
            clearError();
            setDetailsId(undefined);
          }}
          pending={pending}
        >
          <Details
            key={detail.id}
            item={detail}
            pending={pending}
            ready={ready}
            send={send}
            confirm={confirm}
          />
          {!confirmation && message}
        </Modal>
      )}
      {confirmation && (
        <Modal
          confirmation
          title={actionNames[confirmation.action] + "?"}
          close={() => confirm()}
          pending={pending}
        >
          <p>{confirmation.description}</p>
          {message}
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="outline"
              disabled={pending}
              onClick={() => confirm()}
            >
              Go back
            </Button>
            <Button
              disabled={pending || (confirmation.action !== "cancel" && !ready)}
              onClick={() => send(confirmation.endpoint, confirmation.body)}
            >
              {actionNames[confirmation.action]}
            </Button>
          </div>
        </Modal>
      )}
    </section>
  );
}
