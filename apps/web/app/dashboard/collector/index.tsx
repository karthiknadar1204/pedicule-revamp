"use client";

import { siteCollectors, type SiteCollector } from "@repo/contracts";
import { Globe, KeyRound, RotateCw } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { DialogDescription } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Modal } from "../modal";
import { request } from "./api";
import { ImportLogs, ShowKey, WorkerSetup } from "./setup";

const sources = { logs: "Server logs", worker: "Cloudflare Worker" };

function Choice<T extends string>({
  title,
  options,
  value,
  choose,
  disabled,
}: {
  title: string;
  options: { value: T; label: string }[];
  value: T;
  choose: (value: T) => void;
  disabled: boolean;
}) {
  const id = useId();
  return (
    <div className="grid min-w-0 grid-cols-1 gap-2">
      <Label htmlFor={id}>{title}</Label>
      <Select
        items={options}
        value={value}
        disabled={disabled}
        onValueChange={(next) => {
          if (next) choose(next);
        }}
      >
        <SelectTrigger
          id={id}
          className="w-full min-w-0 data-[size=default]:h-9"
        >
          <SelectValue className="min-w-0 truncate" />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          <SelectGroup>
            {options.map(({ value, label }) => (
              <SelectItem
                key={value}
                value={value}
                className="cursor-pointer py-2"
              >
                <span className="whitespace-normal wrap-anywhere">{label}</span>
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>
  );
}

function CollectorDialog({ path, close }: { path: string; close: () => void }) {
  const params = useSearchParams();
  const report =
    "/sources?" +
    new URLSearchParams({
      workspace: params.get("workspace")!,
      project: params.get("project")!,
      view: "traffic",
      cohort: "all",
    });
  const [sites, setSites] = useState<SiteCollector[]>();
  const [hostname, setHostname] = useState("");
  const [source, setSource] = useState<keyof typeof sources>("logs");
  const [secret, setSecret] = useState("");
  const [confirm, setConfirm] = useState<"rotate" | "revoke" | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const site =
    sites?.find((item) => item.hostname === hostname) ??
    sites?.find((item) => item.verified) ??
    sites?.[0];

  useEffect(() => {
    const controller = new AbortController();
    request(path, undefined, controller.signal)
      .then((data) => siteCollectors.parse(data))
      .then((items) => {
        if (!controller.signal.aborted) setSites(items);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause.message);
      });
    return () => controller.abort();
  }, [path, revision]);

  function refresh() {
    setSites(undefined);
    setError("");
    setRevision((previous) => previous + 1);
  }

  async function update(action: "issue" | "rotate" | "revoke") {
    if (!site) return;
    setPending(true);
    setError("");
    setNotice("");
    setHostname(site.hostname);
    try {
      if (action === "revoke") {
        await request(path + "/revoke", { hostname: site.hostname });
        setNotice("Key revoked. This domain has stopped accepting events.");
        refresh();
      } else {
        const result = await request(path + "/issue", {
          hostname: site.hostname,
          collection: site.collection ?? source,
          rotate: action === "rotate",
        });
        setSecret(result.key);
      }
      setConfirm(null);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not change this key.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal title="Traffic collection" close={close} pending={pending}>
      {secret && site ? (
        <ShowKey
          secret={secret}
          hostname={site.hostname}
          done={() => {
            setSecret("");
            refresh();
          }}
        />
      ) : (
        <>
          <DialogDescription className="-mt-2 text-[13px]">
            One source per verified domain. Pedicule keeps request summaries for
            30 days.
          </DialogDescription>
          {!sites && !error && <p role="status">Loading domains…</p>}
          {sites && !site && (
            <p>Add and verify a website to enable traffic collection.</p>
          )}
          {sites && site && (
            <>
              <Choice
                title="Domain"
                value={site.hostname}
                options={sites.map(({ hostname, verified }) => ({
                  value: hostname,
                  label: verified ? hostname : hostname + " · Unverified",
                }))}
                disabled={pending || !!confirm}
                choose={(host) => {
                  setHostname(host);
                  setError("");
                  setNotice("");
                }}
              />
              {!site.verified && (
                <p>
                  Verify this domain in Website settings to collect requests.
                </p>
              )}
              {site.verified && !site.collection && (
                <>
                  <Choice<keyof typeof sources>
                    title="Primary source"
                    value={source}
                    options={[
                      { value: "logs", label: sources.logs },
                      { value: "worker", label: sources.worker },
                    ]}
                    disabled={pending}
                    choose={setSource}
                  />
                  <p className="text-[13px] text-muted-foreground">
                    {source === "logs"
                      ? "Prepare logs on your computer, then upload the sanitized file here. Cached requests may be missing."
                      : "Deploy a Worker on your Cloudflare route to send sanitized requests to Pedicule. Requires a public HTTPS endpoint."}
                  </p>
                  <Button disabled={pending} onClick={() => update("issue")}>
                    <KeyRound /> Enable and issue key
                  </Button>
                </>
              )}
              {site.collection && !confirm && (
                <>
                  <div className="flex flex-wrap items-center gap-2 text-[13px]">
                    <Globe className="size-4 text-muted-foreground" />
                    {sources[site.collection]}
                    <Badge variant="secondary">
                      {site.lastReceivedAt
                        ? "Last received " +
                          new Date(site.lastReceivedAt).toLocaleDateString()
                        : "Awaiting events"}
                    </Badge>
                  </div>
                  {site.verified &&
                    (site.collection === "logs" ? (
                      <ImportLogs
                        key={site.hostname}
                        path={path}
                        hostname={site.hostname}
                        pending={pending}
                        setPending={(busy) => {
                          if (busy) setNotice("");
                          setPending(busy);
                        }}
                        complete={(message) => {
                          setNotice(message);
                          refresh();
                        }}
                      />
                    ) : (
                      <WorkerSetup hostname={site.hostname} />
                    ))}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                    {site.verified && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={pending}
                        onClick={() => setConfirm("rotate")}
                      >
                        <RotateCw /> Rotate key
                      </Button>
                    )}
                    <Button
                      variant="destructive"
                      size="sm"
                      disabled={pending}
                      onClick={() => setConfirm("revoke")}
                    >
                      Revoke key
                    </Button>
                  </div>
                </>
              )}
              {confirm && (
                <>
                  <p>
                    {confirm === "rotate"
                      ? "The old key will stop working immediately. Update any senders with the new key."
                      : "New requests will stop immediately. You can enable another source after revoking this key."}
                  </p>
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      variant="outline"
                      disabled={pending}
                      onClick={() => {
                        setConfirm(null);
                        setError("");
                      }}
                    >
                      Cancel
                    </Button>
                    <Button
                      variant="destructive"
                      disabled={pending}
                      onClick={() => update(confirm)}
                    >
                      {confirm === "rotate"
                        ? "Confirm rotation"
                        : "Confirm revocation"}
                    </Button>
                  </div>
                </>
              )}
            </>
          )}
          {notice && <p role="status">{notice}</p>}
          {site?.lastReceivedAt && !confirm && !pending && (
            <Link
              prefetch={false}
              className={buttonVariants({ variant: "secondary" })}
              href={report}
            >
              View site traffic
            </Link>
          )}
          {error && (
            <div className="grid gap-2">
              <p role="alert">{error}</p>
              <Button
                variant="outline"
                onClick={() => {
                  setConfirm(null);
                  refresh();
                }}
              >
                Reload domains
              </Button>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

export function TrafficCollection({ path }: { path: string }) {
  const query = useSearchParams();
  const [open, setOpen] = useState(false);
  const linked = query.get("collector") === "1";

  function close() {
    setOpen(false);
    if (linked) {
      const url = new URL(window.location.href);
      url.searchParams.delete("collector");
      window.history.replaceState(null, "", url);
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="flex items-center gap-2">
          Traffic collection <Badge variant="outline">Optional</Badge>
        </h2>
        <p className="mt-1 text-[13px] text-muted-foreground">
          Measure crawler requests and AI referrals on verified domains.
        </p>
      </div>
      <Button
        variant="outline"
        aria-label="Manage traffic collection"
        onClick={() => setOpen(true)}
      >
        Manage
      </Button>
      {(open || linked) && <CollectorDialog path={path} close={close} />}
    </div>
  );
}
