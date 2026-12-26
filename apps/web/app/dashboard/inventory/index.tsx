"use client";

import {
  reconcileWorkflow,
  siteState,
  websiteInventoryState,
  websiteProfileLimits as limits,
  type SiteState,
  type WebsiteInventory,
  type WebsiteInventoryState,
  type WebsiteProfile,
} from "@repo/contracts";
import {
  ChevronRight,
  LoaderCircle,
  RefreshCw,
  ScanSearch,
} from "lucide-react";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DetailSheet,
  DetailContent,
  DetailHeader,
  DetailBody,
} from "@/components/ui/detail-sheet";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Modal } from "../modal";
import { time } from "../providers/format";
import { useMutation } from "../mutation";
import { Findings, initialTab } from "./findings";
import { ProfileEditor } from "./profile";

const services = {
  disabled: "Website scans are off. Enable Inngest to start scanning.",
  misconfigured:
    "Check the Inngest and provider settings to enable website scans.",
  outdated:
    "The website worker needs an update before it can accept new scans.",
  offline: "The website worker is offline. Waiting for it to reconnect.",
  ready: "",
};
const errors: Record<string, string> = {
  WORKFLOW_UNAVAILABLE:
    "The worker is unavailable. Check the connection and try again.",
  QUEUE_CHANGED:
    "The scan changed. Reopen the report to see the latest details.",
  SITE_UNVERIFIED: "Verify website ownership before continuing.",
  CONNECTION_UNAVAILABLE:
    "Connect a verified model to generate the business profile.",
  INVALID_INPUT: "Check the details and try again.",
  PROFILE_LOCKED:
    "The owner has already edited the profile. Refresh to see the latest version.",
  READ_FAILED:
    "No readable pages were found. Check the website address and availability.",
  SITE_BLOCKED: "The website blocked access. Check its public access rules.",
  SETTINGS_CHANGED:
    "Website settings changed. Start another scan to use the current settings.",
  INTERRUPTED: "The website scan stopped before it could finish.",
  MODEL_UNAVAILABLE:
    "The selected model is unavailable. Check access in AI providers.",
  PROVIDER_RETRY:
    "The provider temporarily limited requests. The business profile will retry automatically.",
  PROVIDER_REJECTED:
    "The provider rejected the profile request. Check the model and key.",
  INVALID_RESULT: "The model did not return a usable business profile.",
  RECEIPT_REQUIRED:
    "The provider may have charged for this request. Check the provider’s activity.",
  RETRIES_EXHAUSTED: "Automatic retries stopped after repeated failures.",
};
const statuses = {
  idle: "Not scanned",
  queued: "Queued",
  running: "Scanning",
  completed: "Complete",
  failed: "Failed",
  cancelled: "Cancelled",
};

function profileMessage(report: WebsiteInventory) {
  if (report.profileError === "PROVIDER_RETRY" && report.nextAt)
    return errors.PROVIDER_RETRY + " Next attempt · " + time(report.nextAt);
  if (report.profileStatus === "running" || report.profileStatus === "queued")
    return "Preparing the business profile…";
  if (report.profileError && errors[report.profileError])
    return errors[report.profileError];
  if (report.profileStatus === "uncertain") return errors.RECEIPT_REQUIRED;
  if (report.profileStatus === "unavailable")
    return errors.CONNECTION_UNAVAILABLE;
  if (report.profileStatus === "failed")
    return "Could not update the business profile.";
  if (report.profileLocked)
    return "Your business profile is protected from automatic changes.";
  if (!report.profile && !report.snapshot)
    return "The business profile needs a successful website scan or an owner’s description.";
  return null;
}

function initialProfile(site: SiteState): WebsiteProfile {
  const { company, description, language } = site.profile;
  return {
    name: company.slice(0, limits.name),
    short: description.slice(0, limits.short),
    language: language.slice(0, limits.language),
    long: "",
    tagline: "",
    categories: [],
    tags: [],
    claims: [],
    audience: "",
    problems: [],
    offerings: [],
    differentiators: [],
    writingStyle: "",
  };
}

function Recovery({
  recover,
  disabled,
}: {
  recover: (responseId: string) => void;
  disabled: boolean;
}) {
  const [responseId, setId] = useState("");
  const data = reconcileWorkflow.safeParse({ responseId: responseId.trim() });
  return (
    <form
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (data.success) recover(data.data.responseId);
      }}
    >
      <Label htmlFor="business-response">OpenAI response ID</Label>
      <Input
        id="business-response"
        value={responseId}
        onChange={(e) => setId(e.target.value)}
        placeholder="resp_…"
      />
      <p className="text-muted-foreground">
        Retrieve the original response without sending a new model request.
      </p>
      <Button
        className="justify-self-start"
        variant="outline"
        type="submit"
        disabled={disabled || !data.success}
      >
        Recover profile
      </Button>
    </form>
  );
}

type Edit = { id: string | null; profile: WebsiteProfile };
type Props = {
  path: string;
  site: SiteState;
  owner: boolean;
  manage: boolean;
  providers: string;
  showReport: boolean;
  reportHref: string;
  onSave: (profile: SiteState) => void;
};

export function Inventory({
  path,
  site,
  owner,
  manage,
  providers,
  showReport,
  reportHref,
  onSave,
}: Props) {
  const [state, setState] = useState<WebsiteInventoryState>();
  const [editing, setEditing] = useState<Edit>();
  const [confirm, setConfirm] = useState<"cancel" | "profile">();
  const [failed, setFailed] = useState(false);
  const [refresh, reload] = useState(0);
  const { run, error, pending, clearError } = useMutation();
  const report = state?.inventory;
  const snapshot = report?.snapshot;
  const scanning = report?.status === "queued" || report?.status === "running";
  const generating =
    report?.profileStatus === "queued" ||
    report?.profileStatus === "running" ||
    report?.profileError === "PROVIDER_RETRY";
  const service = state?.service;
  const ready = service === "ready";
  const api = path + "/inventory";
  useEffect(() => {
    if (pending || failed || editing) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const result = await fetch(api, {
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(20000),
          ]),
        });
        if (!result.ok) throw new Error();
        const next = websiteInventoryState.parse(await result.json());
        if (controller.signal.aborted) return;
        setState(next);
        const { service, inventory } = next;
        const busy =
          inventory &&
          [inventory.status, inventory.profileStatus].some(
            (value) => value === "running" || value === "queued",
          );
        if (service === "offline" || service === "outdated")
          timer = setTimeout(read, 15000);
        else if (
          service === "ready" &&
          (busy ||
            !inventory ||
            inventory.profileError === "PROVIDER_RETRY" ||
            inventory.status === "idle")
        )
          timer = setTimeout(read, busy ? 3000 : 15000);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    void read();
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [api, pending, failed, editing, refresh]);

  function edit() {
    clearError();
    setEditing({
      id: report?.id ?? null,
      profile: report?.profile ?? initialProfile(site),
    });
  }
  function close() {
    if (pending) return;
    setEditing(undefined);
    clearError();
  }
  function submit(action: "scan" | "cancel" | "profile", responseId?: string) {
    run(async (send) => {
      await send(
        action === "scan" ? api : api + "/" + action,
        "POST",
        action === "scan" ? {} : { id: report?.id, responseId },
        errors,
      );
      setConfirm(undefined);
      reload((n) => n + 1);
    });
  }
  function save(profile: WebsiteProfile) {
    if (!editing) return;
    run(async (send) => {
      await send(
        api + "/profile",
        "PATCH",
        { id: editing.id, profile },
        errors,
      );
      const current = await fetch(path + "/site-profile", {
        cache: "no-store",
        redirect: "error",
      });
      if (!current.ok)
        throw new Error("Profile saved. Refresh the page to see your changes.");
      onSave(siteState.parse(await current.json()));
      setEditing(undefined);
      reload((n) => n + 1);
    });
  }
  const message = error && (
    <p role="alert" className="text-destructive">
      {error}
    </p>
  );
  const profileState = report && (
    <>
      {profileMessage(report) && (
        <p className="text-muted-foreground">{profileMessage(report)}</p>
      )}
      {owner && report.profileStatus === "unavailable" && (
        <Link className="w-fit underline underline-offset-4" href={providers}>
          AI providers
        </Link>
      )}
      {owner && report.canReconcile && (
        <Recovery
          disabled={pending || !ready || scanning}
          recover={(id) => submit("profile", id)}
        />
      )}
      {owner &&
        snapshot &&
        !report.profileLocked &&
        !generating &&
        report.profileStatus !== "uncertain" && (
          <Button
            disabled={pending || !ready || scanning}
            variant="ghost"
            size="sm"
            aria-label={
              report.profile
                ? "Regenerate business profile"
                : "Generate business profile"
            }
            onClick={() => setConfirm("profile")}
          >
            <RefreshCw />
            {report.profile ? "Regenerate" : "Generate profile"}
          </Button>
        )}
    </>
  );

  return (
    <section
      className={
        showReport
          ? "grid min-w-0 grid-cols-1 gap-4"
          : "grid min-w-0 grid-cols-1 gap-3 border-t pt-4"
      }
      aria-labelledby="inventory-title"
    >
      <div className="flex flex-wrap items-center gap-2">
        {showReport ? (
          <h1 id="inventory-title">Website intelligence</h1>
        ) : (
          <>
            <ScanSearch
              size={16}
              className="text-muted-foreground"
              aria-hidden
            />
            <h3 id="inventory-title">Website intelligence</h3>
          </>
        )}
        {report && (
          <Badge
            variant={report.status === "failed" ? "destructive" : "secondary"}
          >
            {statuses[report.status]}
          </Badge>
        )}
        <div className="ml-auto flex items-center gap-2">
          {state &&
            !failed &&
            manage &&
            (scanning ? (
              <Button
                size="sm"
                variant="ghost"
                disabled={pending}
                onClick={() => setConfirm("cancel")}
              >
                Cancel scan
              </Button>
            ) : (
              <Button
                size="sm"
                variant="outline"
                disabled={!ready || pending || generating}
                onClick={() => submit("scan")}
              >
                {snapshot ? "Rescan website" : "Scan website"}
              </Button>
            ))}
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Refresh website intelligence"
            disabled={pending}
            onClick={() => {
              setFailed(false);
              reload((n) => n + 1);
            }}
          >
            <RefreshCw />
          </Button>
        </div>
      </div>
      {showReport && (
        <p className="-mt-2 text-muted-foreground">
          {site.hostname}
          {state &&
            !failed &&
            (snapshot
              ? " · Last successful scan " + time(snapshot.at)
              : " · No successful scan yet")}
        </p>
      )}
      {failed ? (
        <p role="alert">
          Could not load website intelligence. Refresh to try again.
        </p>
      ) : !state ? (
        <Skeleton className="h-6 w-64 max-w-full" />
      ) : (
        <>
          {service && !ready && <p>{services[service]}</p>}
          {scanning && (
            <div className="flex items-center gap-2" role="status">
              <LoaderCircle className="size-4 motion-safe:animate-spin" />
              {report.status === "running"
                ? report.processed + " processed"
                : "Waiting to scan"}
              {report.status === "queued" &&
                report.nextAt &&
                report.attempts > 0 &&
                " · Retry " + time(report.nextAt)}
            </div>
          )}
          {report?.error && (
            <p role="alert">
              {errors[report.error] ?? "The latest scan could not finish."}
              {snapshot && " Showing the last successful scan."}
            </p>
          )}
          {snapshot && !showReport && (
            <div className="flex flex-wrap items-baseline gap-x-2">
              <strong>
                {snapshot.pages.length}{" "}
                {snapshot.pages.length === 1 ? "page" : "pages"}
              </strong>
              <span className="text-muted-foreground">
                ·{" "}
                {
                  snapshot.pages.filter((page) => page.change === "changed")
                    .length
                }{" "}
                changed · {report.skipped.length} skipped
              </span>
              <time
                className="text-muted-foreground sm:ml-auto"
                dateTime={snapshot.at}
              >
                {time(snapshot.at)}
              </time>
            </div>
          )}
          {!showReport && !!report?.profile?.claims.length && (
            <p>
              {report.profile.claims.length} supporting{" "}
              {report.profile.claims.length === 1 ? "excerpt" : "excerpts"} ·{" "}
              {report.profileLocked ? "Owner edited" : "AI summary"}
            </p>
          )}
          {!showReport &&
            report &&
            (generating ||
              report.profileStatus === "uncertain" ||
              report.profileStatus === "failed" ||
              report.profileStatus === "unavailable") && (
              <p>{profileMessage(report)}</p>
            )}
          {!editing && !confirm && message}
          {report ? (
            showReport ? (
              <Findings
                report={report}
                path={api}
                edit={owner ? edit : null}
                profileState={profileState}
              />
            ) : (
              <Link
                prefetch={false}
                href={reportHref + "&tab=" + initialTab(report)}
                className={buttonVariants({
                  variant: "outline",
                  size: "sm",
                  className: "w-fit",
                })}
              >
                View report <ChevronRight />
              </Link>
            )
          ) : (
            owner && (
              <Button
                className="w-fit"
                variant="outline"
                size="sm"
                onClick={edit}
              >
                Describe business
              </Button>
            )
          )}
        </>
      )}
      <DetailSheet
        open={!!editing && !failed}
        onOpenChange={(value) => {
          if (!value) close();
        }}
      >
        <DetailContent>
          <DetailHeader>
            <SheetTitle>Business profile</SheetTitle>
          </DetailHeader>
          <DetailBody>
            {message}
            {editing && (
              <ProfileEditor
                initial={editing.profile}
                pending={pending}
                save={save}
                cancel={close}
              />
            )}
          </DetailBody>
        </DetailContent>
      </DetailSheet>
      {confirm && (
        <Modal
          confirmation
          pending={pending}
          close={() => {
            setConfirm(undefined);
            clearError();
          }}
          title={
            confirm === "cancel" ? "Cancel scan?" : "Generate business profile?"
          }
        >
          <p>
            {confirm === "cancel"
              ? "Stop this scan and keep the previous report."
              : "Use the saved pages and your selected website model. Your provider may charge for this request."}
          </p>
          {message}
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="outline"
              disabled={pending}
              onClick={() => {
                setConfirm(undefined);
                clearError();
              }}
            >
              Back
            </Button>
            <Button
              variant={confirm === "cancel" ? "destructive" : "default"}
              disabled={pending}
              onClick={() => submit(confirm)}
            >
              {confirm === "cancel" ? "Cancel scan" : "Generate profile"}
            </Button>
          </div>
        </Modal>
      )}
    </section>
  );
}
