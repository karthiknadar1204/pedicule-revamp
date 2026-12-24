"use client";

import {
  nativePageState,
  type NativePageReport,
  type NativePageRequest,
  type NativePageState,
} from "@repo/contracts";
import {
  ArrowUpRight,
  CircleAlert,
  Expand,
  GitBranch,
  GitPullRequest,
  LoaderCircle,
  Monitor,
  PanelsTopLeft,
  Smartphone,
} from "lucide-react";
import Image from "next/image";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMutation } from "../mutation";
import { workspacePath } from "../paths";

const statusLabels = {
  queued: "Queued",
  building: "Building preview",
  publishing: "Opening pull request",
  preview: "Preview ready",
  opened: "Pull request opened",
  failed: "Needs attention",
};

const errors: Record<string, string> = {
  QUEUE_CHANGED: "The queue changed. Refresh to see the latest draft.",
  STALE_DRAFT: "Open the latest revision to build this page.",
  CONNECTION_UNAVAILABLE: "Verify your selected model key in Connections.",
  GITHUB_READ_ONLY:
    "Allow the GitHub App to write repository contents and pull requests to open a PR.",
  GITHUB_CHANGED:
    "The repository changed. Refresh its connection before rebuilding.",
  VAULT_UNAVAILABLE:
    "The saved preview could not be decrypted. Restore the original encryption key and retry.",
  INTERRUPTED:
    "The preview was interrupted. Retry when the build service is available.",
  RATE_LIMITED:
    "The model provider is rate limiting this project. Try again later.",
  REQUEST_UNCERTAIN:
    "The model provider may have received the request. Check provider usage before starting another build.",
  SANDBOX_UNAVAILABLE:
    "The isolated build environment could not start. Check the sandbox connection and retry.",
  GITHUB_UNSAFE:
    "The proposed change was outside the allowed public page files. Build a new preview.",
  BUILD_FAILED:
    "The site build failed. Check the build settings and try again.",
  UNSUPPORTED_BUILD: "This repository’s build setup is not supported yet.",
  MISSING_PASSAGE:
    "The exact passage could not be located in the public source. Refresh the brief’s research.",
  REVIEW_REQUIRED:
    "Resolve the editorial review before opening a pull request.",
  VISUAL_REVIEW:
    "Page review failed. See Build details for the issues. No changes were sent to GitHub.",
  STOPPED: "The build stopped.",
  DESIGN_FAILED:
    "The page could not be matched to the site design. Check the source files and retry.",
};

function running(status: NativePageState["status"]) {
  return (
    status === "queued" || status === "building" || status === "publishing"
  );
}

function usePage(endpoint: string) {
  const [page, setPage] = useState<NativePageState>();
  const [readError, setReadError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const { run, error, pending } = useMutation();
  useEffect(() => {
    if (pending) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const response = await fetch(endpoint, {
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(15000),
          ]),
        });
        if (!response.ok) {
          const issue = await response.json().catch(() => null);
          if (controller.signal.aborted) return;
          if (response.status >= 400 && response.status < 500)
            setPage(undefined);
          const message = errors[issue?.code];
          if (typeof message === "string") {
            setReadError(message);
            return;
          }
          throw new Error();
        }
        const data = nativePageState.parse(await response.json());
        if (controller.signal.aborted) return;
        setPage(data);
        setReadError("");
        const waiting =
          (data.mode !== "off" && !data.status) ||
          (data.mode === "pull_request" &&
            data.status === "preview" &&
            data.publish);
        if (running(data.status) || waiting) timer = setTimeout(read, 5000);
      } catch {
        if (controller.signal.aborted) return;
        setReadError(
          "Unable to load the repository preview. Check the GitHub connection.",
        );
      }
    }
    function onFocus() {
      setRefresh((n) => n + 1);
    }
    window.addEventListener("focus", onFocus);
    void read();
    return () => {
      window.removeEventListener("focus", onFocus);
      controller.abort();
      clearTimeout(timer);
    };
  }, [endpoint, pending, refresh]);

  function save(mode: NativePageRequest["mode"], automatic: boolean) {
    if (!page || !page.owner || pending || readError) return;
    const body: NativePageRequest = { sha: page.sha, mode, automatic };
    run(async (send) => {
      const result = await send(endpoint, "POST", body, errors);
      const update = nativePageState.safeParse(await result.json());
      if (!update.success)
        throw new Error("Refresh to check the latest build status.");
      setPage(update.data);
    });
  }
  return {
    page,
    save,
    pending,
    error: readError || error,
    retry: readError ? () => setRefresh((n) => n + 1) : null,
  };
}

const devices = [
  { value: "desktop", label: "Desktop", Icon: Monitor },
  { value: "mobile", label: "Mobile", Icon: Smartphone },
] as const;

function Capture({ src, label }: { src: string; label: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="mx-auto max-h-[55dvh] overflow-y-auto overscroll-contain rounded-lg border bg-muted/40">
      {failed ? (
        <p role="status" className="p-3 text-muted-foreground">
          Screenshot unavailable. Refresh to retry.
        </p>
      ) : (
        <Image
          alt={label + " preview of the proposed page"}
          src={src}
          unoptimized
          onError={() => setFailed(true)}
          width={1280}
          height={800}
          className="h-auto w-full"
        />
      )}
    </div>
  );
}

function Screenshots({ endpoint }: { endpoint: string }) {
  const [device, select] = useState("desktop");
  return (
    <Tabs value={device} onValueChange={(next) => select(String(next))}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <TabsList aria-label="Preview size">
          {devices.map(({ value, label, Icon }) => (
            <TabsTrigger key={value} value={value}>
              <Icon />
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        <Button
          size="sm"
          variant="ghost"
          nativeButton={false}
          render={
            <a
              href={endpoint + "/" + device}
              target="_blank"
              rel="noopener noreferrer"
            />
          }
        >
          <Expand /> Full size
        </Button>
      </div>
      {devices.map(({ value, label }) => (
        <TabsContent
          key={value}
          value={value}
          className={value === "mobile" ? "mx-auto w-full max-w-sm" : ""}
        >
          <Capture src={endpoint + "/" + value} label={label} />
        </TabsContent>
      ))}
    </Tabs>
  );
}

function Details({ report }: { report: NativePageReport }) {
  const groups = [
    { label: "Site design", items: report.design },
    { label: "Changed files", items: report.files },
    { label: "Checks", items: report.checks },
  ];
  if (!report.usage && !groups.some((g) => g.items?.length)) return null;
  return (
    <details className="min-w-0 border-t pt-3 text-xs">
      <summary className="cursor-pointer font-medium">Build details</summary>
      {groups.map(({ label, items }) =>
        items?.length ? (
          <section key={label} className="mt-3 grid gap-1">
            <h4>{label}</h4>
            <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
              {items.map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
          </section>
        ) : null,
      )}
      {report.sandbox && (
        <p>
          Build environment ·{" "}
          {report.sandbox === "docker" ? "Local Docker" : "Agent37 VM"}
        </p>
      )}
      {report.usage && (
        <p className="mt-3 tabular-nums text-muted-foreground">
          {report.calls?.length
            ? Array.from(
                new Set(
                  report.calls.map(
                    (call) => call.supplier + " · " + call.model,
                  ),
                ),
              ).join(" / ") + " · "
            : null}
          {report.usage.input.toLocaleString("en")} input tokens ·{" "}
          {report.usage.output.toLocaleString("en")} output tokens
        </p>
      )}
    </details>
  );
}

const modes = [
  { value: "off", label: "Off" },
  { value: "preview", label: "Build previews" },
  { value: "pull_request", label: "Open pull requests" },
] as const;

function QueueMode({
  mode,
  pending,
  save,
}: {
  mode: NativePageRequest["mode"];
  pending: boolean;
  save: (mode: NativePageRequest["mode"]) => void;
}) {
  const [selected, select] = useState(mode);
  return (
    <div className="grid gap-2 border-t pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">Queue automation</span>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            items={modes}
            value={selected}
            disabled={pending}
            onValueChange={(v) => v && select(v)}
          >
            <SelectTrigger aria-label="Queue automation" size="sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              {modes.map(({ value, label }) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {selected !== mode && (
            <Button size="sm" disabled={pending} onClick={() => save(selected)}>
              Save
            </Button>
          )}
        </div>
      </div>
      <p className="text-xs leading-5 text-muted-foreground">
        {selected === "off"
          ? "Build pages individually."
          : "Applies to every eligible draft in this queue until switched off."}{" "}
        Previews share relevant source files with the selected model providers.
        Pull requests create GitHub branches and never merge automatically.
      </p>
    </div>
  );
}

export function NativePage({
  workspaceId,
  projectId,
  revisionId,
}: {
  workspaceId: string;
  projectId: string;
  revisionId: string;
}) {
  const endpoint =
    workspacePath(workspaceId) +
    "/projects/" +
    projectId +
    "/pages/" +
    revisionId;
  const { page, save, pending, error, retry } = usePage(endpoint);
  const busy = running(page?.status);
  const report = page?.report;
  if (!page && !error)
    return (
      <Skeleton className="h-16 w-full" aria-label="Loading site preview" />
    );
  return (
    <Card
      size="sm"
      role="region"
      aria-label="Proposed page"
      className="min-w-0 gap-3 px-4 text-[13px] wrap-anywhere"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-medium">
          <PanelsTopLeft size={16} /> Proposed page
        </h3>
        {page?.status && (
          <Badge role="status" variant="secondary">
            {busy && <LoaderCircle className="motion-safe:animate-spin" />}
            {statusLabels[page.status]}
          </Badge>
        )}
      </div>
      {page && (
        <>
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <GitBranch size={14} className="shrink-0" />
            <span className="truncate">{page.repository}</span>
            <code>{page.sha.slice(0, 7)}</code>
          </div>
          {report?.path && <code className="text-xs">{report.path}</code>}
          {report?.summary && <p>{report.summary}</p>}
          {busy && (
            <p className="text-muted-foreground">
              {report?.stage?.replaceAll("_", " ") || "Preparing the site."} You
              can close this draft while work continues.
            </p>
          )}
          {page.images && !busy && <Screenshots endpoint={endpoint} />}
          {report?.error && (
            <p role="alert" className="flex items-start gap-2 text-chart-4">
              <CircleAlert size={15} className="mt-0.5 shrink-0" />
              {errors[report.error] ??
                "The build stopped. Check the repository settings and try again."}
            </p>
          )}
          {report && <Details report={report} />}
          <div className="flex flex-wrap gap-2">
            {report?.setupPr && (
              <Button
                size="sm"
                variant="outline"
                nativeButton={false}
                render={
                  <a
                    href={report.setupPr}
                    target="_blank"
                    rel="noopener noreferrer"
                  />
                }
              >
                Setup PR <ArrowUpRight />
              </Button>
            )}
            {report?.pr && (
              <Button
                size="sm"
                variant="outline"
                nativeButton={false}
                render={
                  <a
                    href={report.pr}
                    target="_blank"
                    rel="noopener noreferrer"
                  />
                }
              >
                View pull request <ArrowUpRight />
              </Button>
            )}
            {page.owner && !busy && !report?.pr && !retry && (
              <>
                {page.status !== "preview" && (
                  <Button
                    size="sm"
                    disabled={pending}
                    onClick={() => save("preview", false)}
                  >
                    {page.status === "failed"
                      ? "Retry preview"
                      : "Build preview"}
                  </Button>
                )}
                {page.publish && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() => save("pull_request", false)}
                  >
                    <GitPullRequest /> Open pull request
                  </Button>
                )}
              </>
            )}
          </div>
          {page.owner && !retry && (
            <QueueMode
              key={page.mode}
              mode={page.mode}
              pending={pending}
              save={(mode) => save(mode, true)}
            />
          )}
        </>
      )}
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 text-chart-4"
        >
          {error}
          {retry && (
            <Button variant="outline" size="sm" onClick={retry}>
              Retry
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}
