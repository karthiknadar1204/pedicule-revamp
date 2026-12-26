"use client";

import type { SetupState, SetupStep } from "@repo/contracts";
import {
  ArrowRight,
  Check,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  LoaderCircle,
  RefreshCw,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { useMutation } from "../dashboard/mutation";
import { useRefresh } from "../dashboard/refresh";
import { Findings } from "./address";
import { Github, githubStatus } from "./github";
import { inspectionSummary } from "./inspection";
import { marketLabel, Preferences } from "./preferences";
import { projectAPI, setupPath, steps } from "./paths";

const googleStatus = {
  ready: "Search Console connected",
  connected: "Account connected. Choose a matching Search Console property.",
  mismatch:
    "No matching Search Console property. Check the website or connect a different Google account.",
  revoked: "Google access expired. Reconnect your account.",
  missing: "Connect Search Console",
  unknown: "Check your Search Console connection.",
};
const scan = {
  missing: "Website scan pending",
  scanning: "Reading website…",
  profile: "Preparing business profile…",
  ready: "Business profile ready",
  failed: "Scan needs attention in Brand settings",
};
const stage = {
  website: "Website scan",
  profile: "Business profile",
  repository: "Repository analysis",
  research: "Topic research",
  writing: "Writing",
  publishing: "Publishing",
  live: "Live article",
};
const ageSource = {
  owner: "Provided by you",
  archive: "Web archive",
  search: "Search Console",
  site: "Website",
};
const date = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

function business(site: SetupState) {
  const { age, preferences } = site;
  return (
    <dl className="grid gap-4 text-sm wrap-anywhere">
      <div>
        <dt className="mb-1 text-xs text-muted-foreground">Business</dt>
        <dd>{preferences.company || site.name}</dd>
        {preferences.description && (
          <dd className="mt-1 leading-relaxed text-muted-foreground">
            {preferences.description}
          </dd>
        )}
      </div>
      <div>
        <dt className="mb-1 text-xs text-muted-foreground">Target market</dt>
        <dd>{marketLabel(preferences)}</dd>
      </div>
      <div>
        <dt className="mb-1 text-xs text-muted-foreground">Website launch</dt>
        <dd>
          {age.launchedAt ? (
            <>
              {age.atLeast ? "Active by " : ""}
              {date.format(new Date(age.launchedAt))}
              {age.source && " · " + ageSource[age.source]}
            </>
          ) : (
            "No launch date found"
          )}
        </dd>
      </div>
      {age.registeredAt && (
        <div>
          <dt className="mb-1 text-xs text-muted-foreground">
            Domain registered
          </dt>
          <dd>{date.format(new Date(age.registeredAt))}</dd>
        </div>
      )}
    </dl>
  );
}

function checks(site: SetupState) {
  return {
    website: {
      ok: site.verified,
      message: site.verified ? "Ownership verified" : "Verify ownership",
    },
    github: {
      ok: site.github === "ready",
      message:
        site.github === "ready"
          ? site.repository?.fullName
          : site.github === "unknown"
            ? (inspectionSummary(site) ?? githubStatus.unknown)
            : githubStatus[site.github],
    },
    google: { ok: site.google === "ready", message: googleStatus[site.google] },
    providers: {
      ok: site.providers.model && site.providers.research,
      message: [
        site.providers.model ? "AI model ready" : "AI model needed",
        site.providers.research
          ? "Keyword research ready"
          : "Keyword research needed",
      ].join(" · "),
    },
    activate: { ok: site.active, message: "Automation" },
  };
}
const errors = {
  RESEARCH_NOT_READY:
    "Review the website profile, repository and research providers.",
  REQUEST_CONFLICT: "Research is already running for this project.",
  SETUP_INTERRUPTED: "Setup was interrupted. Enable automation to retry.",
  INVENTORY_FAILED:
    "Retry the website scan in Brand settings before continuing.",
  SETUP_CHANGED:
    "Your connections changed. Review them again before activating.",
  SETUP_INCOMPLETE: "Finish the required connections before activation.",
  SETUP_OFFLINE:
    "Automation is offline. Try again when the service is available.",
  SETUP_MARKET:
    "Choose a supported country and language under Edit preferences.",
  GOOGLE_RECONNECT: "Reconnect your Google account.",
  GOOGLE_UNAVAILABLE: "Google reporting is unavailable. Check your connection.",
  GOOGLE_RETRY: "Google is temporarily unavailable. Try again later.",
};

function Activation({ site }: { site: SetupState }) {
  const router = useRouter();
  const { run, pending, error } = useMutation();
  const items = checks(site);
  const { launch } = site;
  function save(review: boolean) {
    run(async (send) => {
      await send(projectAPI(site) + "/setup", "PATCH", { review }, errors);
      router.refresh();
    });
  }
  function activate() {
    run(async (send) => {
      try {
        await send(
          projectAPI(site) + "/setup/activate",
          "POST",
          { revision: site.revision, firstResearch: true },
          errors,
        );
      } finally {
        router.refresh();
      }
    });
  }
  return (
    <div className="grid gap-5">
      <ul className="divide-y border-y">
        {steps
          .filter((s) => s.id !== "activate")
          .map(({ id, label }) => {
            const item = items[id];
            const Icon = item.ok ? CircleCheck : CircleDashed;
            return (
              <li key={id}>
                <Link
                  prefetch={false}
                  href={setupPath(site, id)}
                  className="flex items-center gap-3 rounded-lg px-1 py-3 hover:bg-muted"
                >
                  <Icon
                    className={cn(
                      "size-4 shrink-0 text-muted-foreground",
                      item.ok && "text-chart-3",
                    )}
                  />
                  <div className="min-w-0 flex-1">
                    <strong>{label}</strong>
                    <div className="text-xs leading-relaxed wrap-anywhere text-muted-foreground">
                      {item.message}
                    </div>
                  </div>
                  <ChevronRight className="size-4 text-muted-foreground" />
                </Link>
              </li>
            );
          })}
      </ul>
      <Label className="items-start gap-3 leading-5">
        <Checkbox
          checked={site.preferences.review}
          disabled={pending}
          onCheckedChange={save}
          className="mt-0.5"
        />
        <span>
          Review articles before publication
          <span className="block text-xs font-normal text-muted-foreground">
            Saved for future publishing. Research does not change your website.
          </span>
        </span>
      </Label>
      {launch && (
        <section
          className="grid gap-2 rounded-lg border p-4"
          aria-label="Setup progress"
          aria-live="polite"
        >
          <h2>{launch.research ? "First research run" : "Setup progress"}</h2>
          <div className="flex items-center gap-2">
            {["queued", "running"].includes(launch.status) && (
              <LoaderCircle className="size-4 animate-spin" />
            )}
            {launch.research?.step || stage[launch.stage]} ·{" "}
            {launch.research?.status ?? launch.status}
          </div>
          {launch.research && (
            <>
              {launch.research.status === "completed" && (
                <p className="text-muted-foreground">
                  {launch.research.measured} keywords measured ·{" "}
                  {launch.research.passed} passed
                </p>
              )}
              {launch.research.reason && (
                <p className="text-muted-foreground">
                  {launch.research.reason}
                </p>
              )}
              <Link
                className={buttonVariants({
                  variant: "outline",
                  size: "sm",
                  className: "w-fit",
                })}
                href={`/dashboard?workspace=${site.workspaceId}&project=${site.projectId}&view=search&section=research`}
              >
                View research <ArrowRight />
              </Link>
            </>
          )}
          {launch.status === "waiting" && !launch.error && (
            <p className="text-muted-foreground">
              Waiting for {stage[launch.stage].toLowerCase()} before work can
              continue.
            </p>
          )}
          {launch.error && (
            <p className="text-destructive">
              {errors[launch.error as keyof typeof errors] ??
                "Check your connections and refresh to see the latest progress."}
            </p>
          )}
        </section>
      )}
      {!site.active && (
        <>
          {!site.canActivate && (
            <p className="text-sm text-muted-foreground">
              {site.step === "activate"
                ? errors.SETUP_OFFLINE
                : "Complete the remaining checks to enable automation. Monitoring is available separately."}
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            Enabling automation starts one research run after your website
            profile is ready. Your connected AI and DataForSEO accounts may
            incur charges. This does not enable recurring research.
          </p>
          <Button
            className="h-10"
            disabled={pending || !site.canActivate}
            onClick={activate}
          >
            {pending && <LoaderCircle className="animate-spin" />}Enable
            automation
          </Button>
        </>
      )}
      {error && (
        <p className="text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function GoogleMatch({ site, result }: { site: SetupState; result?: string }) {
  const router = useRouter();
  const { pending, error, run } = useMutation();
  const [attempt, setAttempt] = useState<SetupState["google"] | null>(null);
  const status = site.google === "connected" && attempt ? attempt : site.google;
  function match() {
    run(async (send) => {
      const response = await send(
        projectAPI(site) + "/setup/google",
        "POST",
        {},
        errors,
      );
      const { google }: SetupState = await response.json();
      if (google === "ready" || google === "revoked") {
        setAttempt(null);
        router.refresh();
      } else {
        setAttempt(google);
      }
    });
  }
  const check = useEffectEvent(() => {
    if (
      site.google === "connected" ||
      (result === "connected" && site.google !== "ready")
    )
      match();
  });
  useEffect(() => {
    const timer = setTimeout(() => check(), 0);
    return () => clearTimeout(timer);
  }, [site.projectId, result]);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p role="status" className="text-muted-foreground">
        {pending ? "Looking for a matching property…" : googleStatus[status]}
      </p>
      {["connected", "mismatch", "unknown"].includes(site.google) && (
        <Button variant="outline" onClick={match} disabled={pending}>
          Find matching property
        </Button>
      )}
      {error && (
        <p className="text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function Setup({
  site,
  step,
  githubResult,
  googleResult,
  children,
}: {
  site: SetupState;
  step: SetupStep;
  githubResult?: string;
  googleResult?: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const index = steps.findIndex((s) => s.id === step);
  const current = steps[index]!;
  const next = steps[index + 1];
  const status = checks(site);
  const { launch } = site;
  const { pending, error, run } = useMutation();
  function inspect() {
    run(async (send) => {
      await send(projectAPI(site) + "/setup/inspect", "POST", {}, errors);
      router.refresh();
    });
  }
  const startCheck = useEffectEvent(inspect);
  const checked = site.inspection !== "missing";
  useEffect(() => {
    if (checked) return;
    const timer = setTimeout(() => startCheck(), 0);
    return () => clearTimeout(timer);
  }, [checked, site.projectId]);
  const working =
    (step !== "github" && site.github === "checking") ||
    site.inspection === "pending" ||
    site.inventory === "scanning" ||
    site.inventory === "profile" ||
    launch?.status === "queued" ||
    launch?.status === "running";
  useRefresh(!pending && (working || (!checked && !error)), 5000);
  return (
    <div className="grid min-w-0 items-start gap-6 md:grid-cols-[218px_minmax(0,1fr)] md:gap-12">
      <aside className="grid min-w-0 gap-4 md:gap-6">
        <div className="grid min-w-0 gap-1">
          <strong className="truncate text-base">
            {site.preferences.company || site.name}
          </strong>
          <span
            title={site.url}
            className="truncate text-xs text-muted-foreground"
          >
            {site.url}
          </span>
        </div>
        <nav
          aria-label="Setup steps"
          className="grid grid-cols-5 gap-1 md:grid-cols-1"
        >
          {steps.map(({ id, label }, i) => (
            <Link
              key={id}
              href={setupPath(site, id)}
              prefetch={false}
              aria-current={step === id ? "step" : undefined}
              className={cn(
                "flex min-w-0 flex-col items-center gap-2 rounded-lg py-2 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground md:flex-row md:gap-3 md:px-3 md:py-2.5 md:text-sm",
                step === id && "bg-secondary text-foreground",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "grid size-5 place-items-center rounded-full border border-input text-xs tabular-nums",
                  status[id].ok &&
                    "border-chart-3/25 bg-chart-3/10 text-chart-3",
                  step === id && "border-chart-1/30 bg-chart-1/10 text-chart-1",
                )}
              >
                {status[id].ok ? <Check size={13} /> : i + 1}
              </span>
              {label}
            </Link>
          ))}
        </nav>
        <div className="hidden md:block">
          <Link
            href={
              "/dashboard?workspace=" +
              site.workspaceId +
              "&project=" +
              site.projectId
            }
            prefetch={false}
            className="flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground"
          >
            {working ? (
              <LoaderCircle className="size-3 animate-spin" />
            ) : (
              <span className="size-1.5 rounded-full bg-current" />
            )}
            {site.verified ? scan[site.inventory] : "Ownership pending"}
          </Link>
        </div>
      </aside>
      <div className="grid min-w-0 gap-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1>
            {step === "activate" && site.active
              ? "Automation status"
              : current.title}
          </h1>
          <div className="flex items-center gap-1">
            <Preferences site={site} />
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Refresh setup"
              onClick={() => router.refresh()}
            >
              <RefreshCw />
            </Button>
          </div>
        </div>
        <p className="-mt-3 text-sm leading-relaxed text-muted-foreground">
          {step === "website" && site.verified
            ? "Review your business profile and market. You can correct these details in preferences."
            : step === "activate" && site.active
              ? "Check setup progress and follow your first research run."
              : current.detail}
        </p>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        {site.inspection === "failed" && (
          <div
            className="flex flex-wrap items-center justify-between gap-2 text-sm"
            role="alert"
          >
            Website check interrupted.
            <Button
              variant="outline"
              disabled={pending}
              onClick={() => inspect()}
            >
              Retry check
            </Button>
          </div>
        )}
        <Card className="gap-5 p-4 wrap-anywhere sm:p-6">
          {step === "website" && (
            <>
              {site.qualification && <Findings result={site.qualification} />}
              {business(site)}
              <p className="text-sm text-muted-foreground">
                {status.website.message} · {scan[site.inventory]}
              </p>
            </>
          )}
          {step === "github" && <Github site={site} result={githubResult} />}
          {step === "google" && (
            <GoogleMatch site={site} result={googleResult} />
          )}
          {step === "providers" && (
            <p className="text-sm text-muted-foreground">
              {status.providers.message}
            </p>
          )}
          {step === "activate" && <Activation site={site} />}
          {children}
        </Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href={
              "/home?workspace=" +
              site.workspaceId +
              "&project=" +
              site.projectId
            }
            prefetch={false}
            className="text-[13px] text-muted-foreground hover:text-foreground"
          >
            Open dashboard
          </Link>
          {next && (
            <Link
              prefetch={false}
              href={setupPath(site, next.id)}
              className={buttonVariants({
                variant: status[step].ok ? "default" : "outline",
              })}
            >
              {status[step].ok ? "Continue" : "Continue for now"}
              <ArrowRight />
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
