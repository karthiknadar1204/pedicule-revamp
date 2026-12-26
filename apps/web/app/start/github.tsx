"use client";

import {
  setupGithubChoices,
  type SetupGithubChoices,
  type SetupRepositoryOption,
  type SetupState,
  type SetupSummary,
} from "@repo/contracts";
import { ArrowUpRight, GitBranch, LoaderCircle, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Modal } from "../dashboard/modal";
import { useMutation } from "../dashboard/mutation";
import { Inspection, inspectionSummary } from "./inspection";
import { projectAPI, setupPath } from "./paths";

const errors: Record<string, string> = {
  GITHUB_UNAVAILABLE: "GitHub is unavailable. Please try again.",
  GITHUB_ACCESS:
    "GitHub access expired or changed. Reconnect to update your repositories.",
  GITHUB_CHANGED:
    "The repository changed. Refresh the list and select it again.",
  GITHUB_EMPTY: "This repository needs a commit before it can be connected.",
  SETUP_CHANGED:
    "The repository changed in another session. Refresh setup and try again.",
  GITHUB_IN_USE: "This repository is connected to a different site.",
};
export const githubStatus = {
  disabled:
    "The GitHub App is unavailable. Ask your administrator to configure it.",
  missing: "Choose a repository",
  queued:
    "Inspection queued. It will resume when the workflow service is available.",
  checking: "Inspecting the repository and preparing a preview…",
  mismatch:
    "This repository does not match the website. Choose another repository or update access in GitHub.",
  ready: "Connected with write access",
  read_only:
    "Read-only access. Grant permission to write contents and pull requests.",
  revoked: "Repository access was revoked. Reconnect GitHub to continue.",
  changed: "The selected repository changed. Confirm your selection again.",
  unknown: "GitHub access could not be verified. Try checking again.",
};
const notices: Record<string, string> = {
  error: "GitHub authorization was cancelled or expired. Try connecting again.",
  expired:
    "The GitHub link expired or belongs to another session. Connect GitHub again.",
  empty: "No repositories were authorized. Check the installation permissions.",
  pending: "Your organization needs to approve access first.",
  installed: "GitHub App installed.",
  connected: "GitHub account connected.",
};

export function markSelection(
  site: SetupSummary,
  reason: "created" | "connect",
) {
  try {
    sessionStorage.setItem(projectAPI(site) + "/setup/github", reason);
  } catch {
    return;
  }
}

function autoSelect(path: string, result: string | undefined) {
  try {
    const intent = sessionStorage.getItem(path);
    sessionStorage.removeItem(path);
    return intent === "created"
      ? !result
      : intent === "connect" &&
          (result === "connected" || result === "installed");
  } catch {
    return false;
  }
}

export async function openGithub(
  site: SetupSummary,
  send: (
    path: string,
    method: "POST",
    body: object,
    errors: Record<string, string>,
  ) => Promise<Response>,
  install: boolean,
  handoff?: string,
) {
  const response = await send(
    projectAPI(site) + "/setup/github/begin",
    "POST",
    { install, handoff },
    errors,
  ).catch((cause: unknown) => {
    if (
      !handoff ||
      !(cause instanceof Error) ||
      cause.message !== errors.GITHUB_ACCESS
    )
      throw cause;
    window.location.replace(setupPath(site, "github") + "&github=expired");
  });
  if (!response) return;
  const target = new URL((await response.json()).url);
  if (target.origin !== "https://github.com")
    throw new Error("Could not open GitHub.");
  markSelection(site, "connect");
  if (handoff) window.location.replace(target.href);
  else window.location.assign(target.href);
}

export function GithubProjects({
  sites,
  handoff,
}: {
  sites: (SetupSummary & { workspace?: string })[];
  handoff: string;
}) {
  const { pending, error, run } = useMutation();
  return (
    <section
      className="grid min-w-0 gap-2"
      aria-label="Connect an existing website"
    >
      {sites.map((site) => (
        <Button
          key={site.projectId}
          variant="outline"
          className="h-auto w-full min-w-0 justify-between px-4 py-3 text-left"
          disabled={pending}
          onClick={() => run((send) => openGithub(site, send, false, handoff))}
        >
          <span className="min-w-0 flex-1">
            <strong className="block truncate">{site.name}</strong>
            <span className="block truncate text-xs text-muted-foreground">
              {site.workspace} · {site.url}
            </span>
          </span>
          <ArrowUpRight />
        </Button>
      ))}
      {error && (
        <p className="text-destructive" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

function Review({ site }: { site: SetupState }) {
  const review = site.repositoryReview;
  if (site.github === "checking")
    return (
      <p
        role="status"
        className="flex items-center gap-2 text-muted-foreground"
      >
        <LoaderCircle className="size-4 animate-spin" />
        {githubStatus.checking}
      </p>
    );
  if (
    !site.repository ||
    ["revoked", "changed", "unknown"].includes(site.github)
  )
    return null;
  if (review?.verdict === "mismatch")
    return (
      <p role="alert" className="text-destructive">
        {review.matches > 1
          ? "Several repositories match this website. Choose the correct one below."
          : githubStatus.mismatch}
      </p>
    );
  if (review?.verdict === "unknown")
    return (
      <p className="text-sm text-muted-foreground">
        There were too few matching files to verify this website. Check the
        repository name before continuing.
      </p>
    );
  if (review?.verdict !== "match") return null;
  return (
    <p role="status" className="text-sm text-muted-foreground">
      {review.previous && (
        <>
          Changed from <strong>{review.previous}</strong>.{" "}
        </>
      )}
      Matched {review.found} of {review.named} website files.
    </p>
  );
}

export function Github({
  site,
  result,
}: {
  site: SetupState;
  result?: string;
}) {
  const router = useRouter();
  const setup = projectAPI(site) + "/setup";
  const path = setup + "/github";
  const [reviewing, setReviewing] = useState(false);
  const { pending, error, run } = useMutation();
  const [choices, setChoices] = useState<SetupGithubChoices | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const repository = site.repository;
  const [refreshVersion, setRefreshVersion] = useState(0);
  const loaded = useRef(site.github === "checking");
  function refreshRepositories() {
    setChoices(null);
    setSelected(null);
    setRefreshVersion((version) => version + 1);
    refresh();
  }
  const options =
    choices?.options
      .filter(
        (option) =>
          site.github === "changed" ||
          option.repositoryId !== repository?.repositoryId,
      )
      .map((option) => ({
        value: key(option),
        label: option.fullName,
      })) ?? [];
  function key(option: SetupRepositoryOption) {
    return option.installationId + "-" + option.repositoryId;
  }
  function connect(install: boolean) {
    run((send) => openGithub(site, send, install));
  }
  function refresh() {
    if (result) router.replace(setupPath(site, "github"), { scroll: false });
    router.refresh();
  }
  function recheck() {
    run(async (send) => {
      const response = await send(path + "/recheck", "POST", {}, errors);
      const state: SetupState = await response.json();
      if (state.github === "checking") setReviewing(true);
      else refreshRepositories();
    });
  }
  function update(option: SetupRepositoryOption | null) {
    run(async (send) => {
      try {
        await send(
          path,
          option ? "POST" : "DELETE",
          option ?? undefined,
          errors,
        );
      } catch (cause) {
        setChoices(null);
        setSelected(null);
        router.refresh();
        throw cause;
      }
      setConfirm(false);
      setSelected(null);
      if (!option) setChoices(null);
      refresh();
    });
  }
  const disabled = site.github === "disabled";
  const checking = reviewing || site.github === "checking";
  const review = site.repositoryReview;
  const inspection =
    repository &&
    !checking &&
    !["disabled", "queued", "revoked", "changed"].includes(site.github)
      ? review?.inspection
      : null;
  const finishReview = useEffectEvent(() => {
    setReviewing(false);
    refresh();
  });
  useEffect(() => {
    if (!checking) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function progress() {
      if (signal.aborted) return;
      const response = await fetch(setup, {
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      }).catch(() => null);
      const state: SetupState | null = response?.ok
        ? await response.json().catch(() => null)
        : null;
      if (signal.aborted) return;
      if (
        (state && state.github !== "checking") ||
        (response && [401, 403, 404].includes(response.status))
      )
        return finishReview();
      timer = setTimeout(progress, 3000);
    }
    timer = setTimeout(progress, 3000);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [checking, setup]);
  const authorized = result === "connected" || result === "installed";
  const populate = useEffectEvent((signal: AbortSignal) => {
    const fresh =
      loaded.current ||
      refreshVersion > 0 ||
      (!authorized && site.github === "revoked");
    const automatic = !fresh && autoSelect(path, result);
    loaded.current = true;
    setSelected(null);
    setChoices(null);
    run(async (send) => {
      const data = await fetch(fresh ? path + "?refresh=1" : path, {
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]),
      })
        .then(async (response) => {
          const data = await response.json();
          if (!response.ok)
            throw new Error(
              errors[data.code] ??
                "Could not retrieve repositories. Try reconnecting GitHub.",
            );
          return setupGithubChoices.parse(data);
        })
        .catch((cause: unknown) => {
          if (!signal.aborted) throw cause;
        });
      if (signal.aborted || !data) return;
      setChoices(data);
      if (
        automatic &&
        data.options.length === 1 &&
        !repository &&
        !site.reconnect &&
        site.github === "missing"
      ) {
        await send(path, "POST", data.options[0], errors);
        router.refresh();
      }
    });
  });
  useEffect(() => {
    if (disabled || checking) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => populate(controller.signal), 0);
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [
    path,
    disabled,
    checking,
    site.github,
    repository?.installationId,
    repository?.sha,
    repository?.repositoryId,
    repository?.fullName,
    refreshVersion,
  ]);

  const picked = choices?.options.find((option) => key(option) === selected);
  const existing = choices?.login;
  const notice =
    authorized && (repository || !choices || site.reconnect)
      ? null
      : authorized && !existing
        ? "expired"
        : result;
  return (
    <div className="grid min-w-0 gap-4">
      {notice && Object.hasOwn(notices, notice) && (
        <p role="status" className="text-muted-foreground">
          {notices[notice]}
        </p>
      )}
      {repository && (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border p-4">
          <span className="grid min-w-0 gap-1 wrap-anywhere">
            <strong>{repository.fullName}</strong>
            <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <GitBranch size={14} />
              {repository.branch} · {repository.sha.slice(0, 7)}
            </span>
          </span>
          <Button
            disabled={pending}
            variant="outline"
            size="sm"
            onClick={() => setConfirm(true)}
          >
            Disconnect
          </Button>
        </div>
      )}
      {site.reconnect && !repository && (
        <p className="text-sm">
          Previously connected to <strong>{site.reconnect}</strong>
        </p>
      )}
      {inspection ? (
        <div className="grid gap-1" role="status">
          {review?.previous && (
            <p>
              Changed from <strong>{review.previous}</strong>.
            </p>
          )}
          <p
            className={
              site.github === "mismatch"
                ? "text-destructive"
                : "text-muted-foreground"
            }
          >
            {inspectionSummary(site) ??
              (site.github === "ready"
                ? "Website matched · Repository build complete"
                : githubStatus[site.github])}
          </p>
          {inspection.proposal && <p>{inspection.proposal}</p>}
          {site.github === "read_only" && inspectionSummary(site) && (
            <p>{githubStatus.read_only}</p>
          )}
        </div>
      ) : (
        <>
          {!checking && !["missing", "mismatch"].includes(site.github) && (
            <p className="text-muted-foreground">
              {site.github === "revoked" && existing
                ? "Choose a repository to restore the connection."
                : site.github === "unknown"
                  ? (inspectionSummary(site) ?? githubStatus.unknown)
                  : githubStatus[site.github]}
            </p>
          )}
          <Review site={reviewing ? { ...site, github: "checking" } : site} />
        </>
      )}
      {repository && !disabled && !checking && (
        <div className="flex flex-wrap gap-2">
          {inspection && (
            <Inspection
              site={site}
              inspection={inspection}
              pending={pending}
              recheck={recheck}
            />
          )}
          <Button
            disabled={pending}
            variant="outline"
            size="sm"
            onClick={recheck}
          >
            <RefreshCw />
            Recheck repository
          </Button>
        </div>
      )}
      {!disabled && !checking && (
        <fieldset disabled={pending} className="grid min-w-0 gap-4">
          {pending && (
            <span
              className="flex items-center gap-2 text-muted-foreground"
              role="status"
            >
              <LoaderCircle size={16} className="animate-spin" />
              Checking GitHub…
            </span>
          )}
          {!pending &&
            !repository &&
            existing &&
            options.length === 0 &&
            result !== "empty" && (
              <p className="text-muted-foreground">
                No available repositories for {existing}. Check your write
                access and the repositories shared with the app.
              </p>
            )}
          {options.length > 0 && (
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="repo">
                Repository{existing && " · " + existing}
              </Label>
              <Select
                items={options}
                value={selected}
                onValueChange={setSelected}
              >
                <SelectTrigger id="repo" className="w-full min-w-0">
                  <SelectValue
                    className="truncate"
                    placeholder="Choose a repository"
                  />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  {options.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      <span className="whitespace-normal wrap-anywhere">
                        {item.label}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {picked && (
                <Button onClick={() => update(picked)}>Use repository</Button>
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variant={existing || repository ? "outline" : "default"}
              onClick={() => connect(false)}
            >
              {existing || repository || site.reconnect
                ? "Reconnect GitHub"
                : "Connect GitHub"}
              <ArrowUpRight />
            </Button>
            <Button variant="outline" onClick={() => connect(true)}>
              {existing || repository || site.reconnect
                ? "Manage installation"
                : "Install GitHub App"}
              <ArrowUpRight />
            </Button>
            <Button
              variant="ghost"
              onClick={refreshRepositories}
              aria-label="Refresh repositories"
            >
              <RefreshCw />
            </Button>
          </div>
        </fieldset>
      )}
      {!confirm && error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {confirm && (
        <Modal
          title="Disconnect GitHub?"
          confirmation
          pending={pending}
          close={() => setConfirm(false)}
        >
          <p>
            Disconnect {repository?.fullName} from this project and stop
            publishing. Files, installation access and other projects will stay
            unchanged.
          </p>
          {error && <p role="alert">{error}</p>}
          <Button
            variant="destructive"
            disabled={pending}
            onClick={() => update(null)}
          >
            Disconnect repository
          </Button>
        </Modal>
      )}
    </div>
  );
}
