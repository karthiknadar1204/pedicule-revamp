import {
  googleStatus,
  projects,
  providerState,
  qualification,
  resourceId,
  workspaces,
  type SetupState,
  type SetupSummary,
} from "@repo/contracts";
import { ArrowLeft, ArrowRight, Globe } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Brand } from "../brand";
import { account, read, request } from "../dashboard/api";
import { portfolio, workspacePath, workspacesPath } from "../dashboard/paths";
import { GoogleConnections } from "../dashboard/google";
import { Providers } from "../dashboard/providers";
import { Website } from "../dashboard/website";
import { Address } from "./address";
import { GithubProjects } from "./github";
import { projectAPI, setupPath, steps } from "./paths";
import { Setup } from "./setup";

export const metadata = {
  title: "Website setup | Pedicule",
  robots: { index: false },
  referrer: "no-referrer",
};

type Query = {
  workspace?: string;
  project?: string;
  step?: string;
  resume?: string;
  new?: string;
  github?: string;
  handoff?: string;
  google?: string;
};
async function savedAddress() {
  const response = await request("/api/v1/qualification");
  if (!response?.ok) return null;
  const result = qualification.safeParse((await response.json()).qualification);
  return result.success ? result.data : null;
}

function Frame({ back, children }: { back: string; children: ReactNode }) {
  return (
    <div className="min-h-svh">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between gap-2 px-5 py-5 sm:px-9">
        <Link href="/">
          <Brand />
        </Link>
        <Link
          prefetch={false}
          href={back}
          className={buttonVariants({
            variant: "ghost",
            className: "text-muted-foreground",
          })}
        >
          <ArrowLeft />
          {back === "/"
            ? "Back to home"
            : back.includes("&project=")
              ? "Brand settings"
              : "Projects"}
        </Link>
      </header>
      <main className="mx-auto w-full max-w-5xl px-5 pt-5 pb-16 sm:px-9 sm:pt-[8svh]">
        {children}
      </main>
    </div>
  );
}
function Unavailable() {
  return (
    <Frame back="/dashboard">
      <div className="mx-auto grid max-w-md gap-4">
        <h1>Website setup unavailable</h1>
        <p className="text-muted-foreground">
          Check your access to this project or ask the workspace owner to finish
          setup. You can still use the dashboard.
        </p>
        <Link
          href="/dashboard"
          prefetch={false}
          className={buttonVariants({ variant: "outline" })}
        >
          View projects
        </Link>
      </div>
    </Frame>
  );
}

export default async function Start({
  searchParams,
}: {
  searchParams: Promise<Query>;
}) {
  const query = await searchParams;
  if (
    (query.workspace !== undefined &&
      !resourceId.safeParse(query.workspace).success) ||
    (query.project !== undefined &&
      (!query.workspace || !resourceId.safeParse(query.project).success))
  )
    notFound();
  const [user, initial] = await Promise.all([account(), savedAddress()]);
  const [available, saved] = user
    ? await Promise.all([
        read(workspacesPath, workspaces),
        request("/api/v1/setup"),
      ])
    : [[], null];
  if (user && !saved?.ok) return <Unavailable />;
  const sites: SetupSummary[] = saved ? (await saved.json()).projects : [];
  const scopedSites = query.workspace
    ? sites.filter((s) => s.workspaceId === query.workspace)
    : sites;
  const current = query.project
    ? scopedSites.find((s) => s.projectId === query.project)
    : null;
  const workspace = user
    ? available.find(
        (w) =>
          w.role === "owner" &&
          (query.workspace ? w.id === query.workspace : w.personal),
      )
    : null;
  if (user && !workspace) return <Unavailable />;
  if (
    user &&
    !query.project &&
    query.new !== "1" &&
    !initial &&
    !query.github
  ) {
    const previous = scopedSites[0];
    if (previous) redirect(setupPath(previous));
  }
  const selected =
    workspace && query.project
      ? (await read(workspacePath(workspace.id) + "/projects", projects)).find(
          (p) => p.id === query.project,
        )
      : null;
  if (query.project && user && !selected) return <Unavailable />;
  if (!current || !workspace || !selected) {
    const returned = query.github === "install" || query.github === "updated";
    const handoff =
      workspace &&
      returned &&
      typeof query.handoff === "string" &&
      /^[\w-]{43}$/.test(query.handoff)
        ? query.handoff
        : undefined;
    return (
      <Frame back={workspace ? portfolio(workspace.id) : "/"}>
        <div className="mx-auto grid max-w-[480px] gap-6">
          <div className="grid gap-3">
            <span className="flex items-center gap-2 text-[13px] text-chart-1">
              <Globe size={15} /> Website setup · 1 of 5
            </span>
            <h1 className="text-[clamp(28px,4vw,36px)]">
              {handoff
                ? "Connect GitHub to a website"
                : "Which website do you want to grow?"}
            </h1>
            <p className="leading-relaxed text-muted-foreground">
              {handoff ? (
                scopedSites.length ? (
                  "Choose a website or add a new one. GitHub will verify your access."
                ) : (
                  "Add your website to continue with GitHub."
                )
              ) : (
                <>
                  {selected ? "Add a website to " + selected.name + ". " : ""}
                  Pedicule learns what you offer, finds search opportunities and
                  prepares articles for your GitHub site.
                </>
              )}
            </p>
          </div>
          {query.github === "pending" && (
            <p role="status">
              Your organization needs to approve the request. Return to website
              setup and connect GitHub after approval.
            </p>
          )}
          {(query.github === "error" || (returned && !handoff)) && (
            <p role="alert" className="text-destructive">
              The GitHub link expired or authorization was interrupted. Connect
              GitHub again from website setup.
            </p>
          )}
          {handoff && scopedSites.length > 0 && (
            <GithubProjects
              handoff={handoff}
              sites={scopedSites.map((s) => ({
                ...s,
                workspace: available.find((w) => w.id === s.workspaceId)?.name,
              }))}
            />
          )}
          <Card className="gap-5 p-5 sm:p-6">
            <Address
              signedIn={!!user}
              initial={initial}
              resume={query.resume === "1"}
              workspaceId={query.workspace}
              projectId={selected?.id}
              projects={scopedSites}
              handoff={handoff}
            />
          </Card>
          {!handoff && scopedSites.length > 0 && (
            <section className="grid gap-1">
              <h2 className="mb-1 text-sm text-muted-foreground">
                Your websites
              </h2>
              {scopedSites.map((site) => (
                <Link
                  key={site.projectId}
                  prefetch={false}
                  className="flex min-w-0 items-center gap-3 rounded-lg px-2 py-2 hover:bg-muted"
                  href={setupPath(site)}
                >
                  <span className="min-w-0 flex-1">
                    <strong className="block truncate">{site.name}</strong>
                    <span className="block truncate text-xs text-muted-foreground">
                      {available.find((w) => w.id === site.workspaceId)?.name} ·{" "}
                      {site.url}
                    </span>
                  </span>
                  <span className="text-xs">
                    {site.active ? "View status" : "Resume setup"}
                  </span>
                  <ArrowRight className="size-4" />
                </Link>
              ))}
            </section>
          )}
        </div>
      </Frame>
    );
  }
  const path = projectAPI(current);
  const recheck =
    current.active ||
    !steps.some((step) => step.id === query.step) ||
    query.step === "github" ||
    query.step === "google" ||
    query.step === "activate";
  const response = await request(
    path + (recheck ? "/setup?refresh=1" : "/setup"),
  );
  if (!response?.ok) return <Unavailable />;
  const site: SetupState = await response.json();
  const chosen = steps.find((step) => step.id === query.step)?.id;
  const step = chosen ?? site.step;
  const settings = portfolio(workspace.id) + "&project=" + selected.id;
  return (
    <Frame back={settings}>
      <Setup
        key={site.projectId + "-" + step}
        site={site}
        step={step}
        githubResult={query.github}
        googleResult={query.google}
      >
        {step === "website" && !site.verified && (
          <Website
            path={path}
            workspace={workspace}
            projectId={selected.id}
            verificationOnly
          />
        )}
        {step === "google" && (
          <GoogleConnections
            setup
            workspaceId={workspace.id}
            project={selected}
            status={await read(path + "/google", googleStatus)}
            result={query.google}
          />
        )}
        {step === "providers" && (
          <Providers
            setup
            project={selected}
            workspace={workspace}
            initialSection="connections"
            state={await read(path + "/providers", providerState)}
            settings={null}
            schedules={[]}
            history={null}
          />
        )}
      </Setup>
    </Frame>
  );
}
