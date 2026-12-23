"use client";

import {
  normalizeWebsite,
  type ContentSetup,
  type Project,
  type SiteState,
} from "@repo/contracts";
import {
  ArrowRight,
  Check,
  CircleAlert,
  GitBranch,
  Globe,
  LoaderCircle,
  RefreshCw,
  Search,
  Sparkles,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Children,
  useEffect,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Modal } from "../modal";
import { portfolio, workspacePath } from "../paths";
import { useRefresh } from "../refresh";
import { Verification } from "../website";
import { ChooseRepository, RepositoryDetails } from "./repository";

const errors: Record<string, string> = {
  GITHUB_UNAVAILABLE:
    "GitHub is unavailable. Check the app configuration and try again.",
  GITHUB_ACCESS:
    "Review the GitHub App’s access to this repository, then reconnect.",
  GITHUB_EXPIRED:
    "Your GitHub authorization expired. Reconnect to list repositories.",
  GITHUB_CHANGED: "The repository changed. Recheck it before activation.",
  UNRELATED_REPOSITORY:
    "This repository does not match your website. Choose the repository that serves this domain.",
  SETUP_INCOMPLETE:
    "Finish connecting the website, GitHub and Search Console before activating.",
  DOMAIN_EXISTS:
    "This domain belongs to another project. Open the existing project in Projects.",
  WEBSITE_LIMIT: "Website checks are temporarily limited. Try again later.",
  SITE_READING: "Website analysis is still running. Try again in a moment.",
};

const callbacks: Record<string, string> = {
  empty:
    "GitHub returned no repositories. Grant the app access to the repository that serves this website.",
  error:
    "GitHub could not finish connecting. Review the app permissions and try again.",
};

function Step({
  icon: Icon,
  title,
  detail,
  complete,
  children,
  action,
}: {
  icon: typeof Globe;
  title: string;
  detail: string;
  complete: boolean;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-3 p-4 sm:p-5"
    >
      <div className="relative grid size-9 place-items-center rounded-lg border bg-background/50">
        <Icon className="size-[17px] text-muted-foreground" aria-hidden />
        {complete && (
          <span className="absolute -right-1 -bottom-1 grid size-4 place-items-center rounded-full bg-chart-3 text-background ring-2 ring-card">
            <Check className="size-3" strokeWidth={3} />
            <span className="sr-only">Complete</span>
          </span>
        )}
      </div>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm">{title}</h2>
          <p className="mt-0.5 text-[13px] text-muted-foreground">{detail}</p>
        </div>
        {action}
      </div>
      {Children.toArray(children).length > 0 && (
        <div className="col-span-2 grid min-w-0 gap-2 sm:col-span-1 sm:col-start-2">
          {children}
        </div>
      )}
    </section>
  );
}

function working(status: ContentSetup["launch"]) {
  return status === "queued" || status === "running";
}

function Discovery({ endpoint }: { endpoint: string }) {
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (failed) return;
    const controller = new AbortController();
    let attempts = 0;
    async function discover() {
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
          redirect: "error",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(20000),
          ]),
        });
        if (controller.signal.aborted) return;
        if (response.ok) return router.refresh();
        if (
          ++attempts < 12 &&
          (await response.json()).code === "SITE_READING"
        ) {
          timer = setTimeout(discover, 2500);
          return;
        }
      } catch {
        if (controller.signal.aborted) return;
      }
      setFailed(true);
    }
    let timer = setTimeout(discover, 100);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [endpoint, router, failed]);
  return failed ? (
    <div className="flex flex-wrap items-center gap-2">
      <p role="alert">Could not read the public website.</p>
      <Button size="sm" variant="outline" onClick={() => setFailed(false)}>
        Retry discovery
      </Button>
    </div>
  ) : (
    <p
      role="status"
      className="flex items-center gap-2 text-[13px] text-muted-foreground"
    >
      <LoaderCircle className="size-4 motion-safe:animate-spin" />
      Finding business details…
    </p>
  );
}

export function ContentSetupView({
  setup,
  project,
  workspaceId,
  result,
  verification,
}: {
  setup: ContentSetup;
  project: Project;
  workspaceId: string;
  result?: string;
  verification: SiteState | null;
}) {
  const router = useRouter();
  const [pending, begin] = useTransition();
  const [error, setError] = useState(() =>
    result && Object.hasOwn(callbacks, result) ? callbacks[result] : "",
  );
  const [disconnect, setDisconnect] = useState(false);
  const [action, setAction] = useState("");
  const path = workspacePath(workspaceId) + "/projects/" + project.id;
  const settings = portfolio(workspaceId) + "&project=" + project.id;
  const {
    repository: repo,
    options,
    verified,
    discovered,
    google,
    manage,
    launch,
    crawl,
    configured,
    pages,
  } = setup;
  const website = setup.url && normalizeWebsite(setup.url);
  const scanned = crawl === "completed" && pages > 0;
  const siteReady = !!website && verified && discovered && scanned;
  const compatible =
    repo?.report.status === "ready" || repo?.report.status === "blog_required";
  const ready = siteReady && compatible && google && configured;
  const complete = launch === "completed" && ready;
  const activating = working(launch);
  const busy = pending || activating;
  useRefresh(
    !pending &&
      (working(crawl) ||
        activating ||
        !!verification?.reading ||
        !!verification?.domains.some((d) => d.checking)),
    3000,
  );

  function post(resource: string, body: object, label: string) {
    setError("");
    setAction(label);
    begin(async () => {
      try {
        const response = await fetch(path + resource, {
          method: "POST",
          body: JSON.stringify(body),
          headers: { "Content-Type": "application/json" },
          redirect: "error",
          signal: AbortSignal.timeout(90000),
        });
        if (response.status === 401) return window.location.reload();
        if (!response.ok) {
          const code = (await response.json().catch(() => null))?.code;
          setError(
            Object.hasOwn(errors, code)
              ? errors[code]!
              : "Could not complete that step. Check access and try again.",
          );
          if (response.status === 409 || response.status === 403)
            router.refresh();
          return;
        }
        if (resource === "/content/github") {
          const { url } = await response.json();
          if (
            typeof url !== "string" ||
            new URL(url).origin !== "https://github.com"
          )
            throw new Error();
          return window.location.assign(url);
        }
        router.refresh();
      } catch {
        setError(
          "Could not confirm the change. Refresh to check progress before trying again.",
        );
      }
    });
  }
  const link = (href: string, label: string) => (
    <Link
      href={href}
      prefetch={false}
      className={buttonVariants({ variant: "outline", size: "sm" })}
    >
      {label}
      <ArrowRight />
    </Link>
  );
  const connect = (install: boolean) =>
    post("/content/github", { install }, "Connecting to GitHub…");

  return (
    <div className="mx-auto grid max-w-3xl gap-6">
      <header className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1>Content</h1>
          <Badge
            variant="secondary"
            className={complete ? "text-chart-3" : "text-muted-foreground"}
          >
            {complete
              ? "Setup complete"
              : activating
                ? "Activating…"
                : "Setup in progress"}
          </Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          {complete
            ? "Website and publishing connections for "
            : "Set up Autopilot for "}
          <strong className="text-foreground">{project.name}</strong>.
        </p>
      </header>
      {!manage && (
        <p>Only workspace owners and admins can manage these connections.</p>
      )}
      <fieldset disabled={busy} className="grid min-w-0 gap-4" aria-busy={busy}>
        <Card className="min-w-0 gap-0 divide-y py-0">
          <Step
            icon={Globe}
            title="Website"
            complete={siteReady}
            detail={
              website
                ? [
                    website.hostname,
                    verified ? "Verified" : "Verification needed",
                    !setup.reviewed && verification?.read?.name
                      ? verification.read.name
                      : null,
                    scanned
                      ? pages === 1
                        ? "1 page analyzed"
                        : pages + " pages analyzed"
                      : working(crawl)
                        ? "Analyzing pages…"
                        : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : "Enter your public website to discover pages and business details."
            }
            action={website && link(settings, "View website")}
          >
            {!website && manage ? (
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  const url = normalizeWebsite(
                    String(new FormData(event.currentTarget).get("url")),
                  );
                  if (!url)
                    return setError(
                      "Enter a public website address, such as example.com.",
                    );
                  post("/domains", { url: url.href }, "Adding website…");
                }}
              >
                <div className="grid min-w-0 flex-1 gap-2">
                  <Label htmlFor="site">Website URL</Label>
                  <Input
                    name="url"
                    id="site"
                    required
                    inputMode="url"
                    maxLength={2048}
                    placeholder="example.com"
                  />
                </div>
                <Button type="submit">Add website</Button>
              </form>
            ) : website && manage && !discovered ? (
              <Discovery endpoint={path + "/content/discover"} />
            ) : null}
            {verification?.read &&
              ["unreadable", "blocked"].includes(verification.read.status) && (
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-[13px] text-chart-4">
                    Could not read the homepage. Check public access and retry.
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={verification.reading}
                    onClick={() => post("/site-reads", {}, "Reading website…")}
                  >
                    {verification.reading ? "Reading…" : "Retry website check"}
                  </Button>
                </div>
              )}
            {manage && verification && !verified && (
              <Verification
                expanded
                site={{
                  ...verification,
                  domains: verification.domains.filter(
                    (d) => d.hostname === verification.hostname,
                  ),
                }}
                post={async (resource, data) =>
                  post(resource, data, "Checking website…")
                }
              />
            )}
            {verified && manage && !scanned && !working(crawl) && (
              <div className="flex flex-wrap items-center gap-2">
                {crawl !== "idle" && (
                  <span className="text-chart-4">Page analysis stopped.</span>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => post("/site/crawl", {}, "Starting analysis…")}
                >
                  {crawl === "idle" ? "Analyze pages" : "Retry analysis"}
                </Button>
              </div>
            )}
          </Step>
          <Step
            icon={GitBranch}
            title="GitHub"
            complete={!!repo && compatible && configured}
            detail={
              repo?.fullName ??
              (options.length
                ? "Choose the repository that serves your website."
                : "Grant read access to your website repository.")
            }
            action={
              manage &&
              configured &&
              website &&
              verified && (
                <div className="flex flex-wrap items-center gap-2">
                  {scanned && options.length > 0 && (
                    <ChooseRepository
                      connected={!!repo}
                      options={options}
                      choose={({ installationId, repositoryId }) =>
                        post(
                          "/content/select",
                          { installationId, repositoryId },
                          "Checking repository structure and domain…",
                        )
                      }
                    />
                  )}
                  {scanned && repo && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        post("/content/recheck", {}, "Rechecking repository…")
                      }
                    >
                      <RefreshCw />
                      Recheck
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant={repo || options.length ? "ghost" : "default"}
                    onClick={() => connect(true)}
                  >
                    {repo || options.length
                      ? "Manage access"
                      : "Connect GitHub"}
                  </Button>
                  {!repo && !options.length && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => connect(false)}
                    >
                      Use existing installation
                    </Button>
                  )}
                </div>
              )
            }
          >
            {!configured && manage && (
              <p className="text-[13px] text-chart-4">
                The GitHub App needs to be configured before connection.
              </p>
            )}
            {!verified && !repo && (
              <p className="text-[13px] text-muted-foreground">
                Verify website ownership to continue.
              </p>
            )}
            {verified && !scanned && options.length > 0 && (
              <p className="text-[13px] text-muted-foreground">
                Repository selection opens when page analysis finishes.
              </p>
            )}
            {repo && <RepositoryDetails repo={repo} />}
            {repo && manage && (
              <div className="flex flex-wrap gap-1">
                {configured && verified && !options.length && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => connect(false)}
                  >
                    Use existing installation
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground"
                  onClick={() => setDisconnect(true)}
                >
                  Disconnect
                </Button>
              </div>
            )}
          </Step>
          <Step
            icon={Search}
            title="Google Search Console"
            complete={google}
            detail={
              google
                ? "Connected · Read-only search data"
                : "Connect a matching property for this website."
            }
            action={
              manage &&
              website &&
              link(
                settings + "&view=google&section=content",
                google ? "Manage" : "Connect Search Console",
              )
            }
          />
        </Card>
        {pending && (
          <p
            role="status"
            className="flex items-center gap-2 text-muted-foreground"
          >
            <LoaderCircle className="size-4 motion-safe:animate-spin" />
            {action}
          </p>
        )}
        {error && (
          <p role="alert" className="flex items-start gap-2">
            <CircleAlert className="mt-0.5 size-4 shrink-0" />
            {error}
          </p>
        )}
        <Card className="flex-row flex-wrap items-center justify-between gap-4 p-5">
          <div className="min-w-0 flex-[1_1_18rem]">
            <h2 className="flex items-center gap-2 text-sm">
              <Sparkles className="size-4 text-chart-1" />
              Autopilot
            </h2>
            <p
              role="status"
              className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground"
            >
              {complete
                ? "Setup is saved."
                : activating
                  ? "Finishing setup in the background. You can leave this page."
                  : launch === "failed" || launch === "cancelled"
                    ? "Setup paused. Check your connections and retry."
                    : ready
                      ? "Ready to activate."
                      : "Complete the connections above to activate."}{" "}
              GitHub access is read-only. No publishing or paid requests are
              enabled.
            </p>
          </div>
          {manage && !complete && (
            <Button
              disabled={!ready || busy}
              onClick={() =>
                post("/content/activate", {}, "Activating Autopilot…")
              }
            >
              {activating ? (
                <>
                  <LoaderCircle className="motion-safe:animate-spin" />
                  Activating…
                </>
              ) : (
                <>
                  Activate Autopilot <ArrowRight />
                </>
              )}
            </Button>
          )}
        </Card>
      </fieldset>
      {disconnect && (
        <Modal
          title="Disconnect GitHub?"
          pending={pending}
          close={() => setDisconnect(false)}
        >
          <p>
            Remove {repo?.fullName} from {project.name} and pause Autopilot for
            this project. The GitHub App stays installed.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setDisconnect(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setDisconnect(false);
                post("/content/disconnect", {}, "Disconnecting GitHub…");
              }}
            >
              Disconnect repository
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
