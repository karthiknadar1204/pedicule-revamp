"use client";

import {
  setupGithubChoices,
  type SetupGithubChoices,
  type SetupRepositoryOption,
  type SetupState,
} from "@repo/contracts";
import { ArrowUpRight, GitBranch, LoaderCircle, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useState } from "react";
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
import { projectAPI } from "./paths";

const errors: Record<string, string> = {
  GITHUB_UNAVAILABLE: "GitHub is unavailable. Please try again.",
  GITHUB_ACCESS:
    "GitHub access expired or changed. Reconnect to update your repositories.",
  GITHUB_CHANGED:
    "The repository changed. Refresh the list and select it again.",
  GITHUB_EMPTY: "This repository needs a commit before it can be connected.",
  GITHUB_IN_USE: "This repository is connected to a different site.",
};
export const githubStatus = {
  disabled:
    "The GitHub App is unavailable. Ask your administrator to configure it.",
  missing: "Choose a repository",
  ready: "Connected with write access",
  read_only:
    "Read-only access. Grant permission to write contents and pull requests.",
  revoked: "Repository access was revoked. Reconnect GitHub to continue.",
  changed: "The selected repository changed. Confirm your selection again.",
  unknown: "GitHub access could not be verified. Try checking again.",
};
const notices: Record<string, string> = {
  error: "GitHub did not complete authorization. Try connecting again.",
  empty: "No repositories were authorized. Check the installation permissions.",
  pending: "Your organization needs to approve access first.",
  connected: "GitHub account connected.",
};

function connectIntent(path: string, action: "remember" | "consume") {
  try {
    if (action === "remember") {
      sessionStorage.setItem(path, "connect");
      return true;
    }
    const requested = sessionStorage.getItem(path) === "connect";
    sessionStorage.removeItem(path);
    return requested;
  } catch {
    return false;
  }
}

export function Github({
  site,
  result,
}: {
  site: SetupState;
  result?: string;
}) {
  const router = useRouter();
  const path = projectAPI(site) + "/setup/github";
  const { pending, error, run } = useMutation();
  const [choices, setChoices] = useState<SetupGithubChoices | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const repository = site.repository;
  const options =
    choices?.options
      .filter(
        (option) =>
          site.github !== "ready" ||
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
    run(async (send) => {
      const response = await send(path + "/begin", "POST", { install }, errors);
      const target = new URL((await response.json()).url);
      if (target.origin !== "https://github.com")
        throw new Error("Could not open GitHub.");
      connectIntent(path, "remember");
      window.location.assign(target.href);
    });
  }
  function update(option: SetupRepositoryOption | null) {
    run(async (send) => {
      await send(path, option ? "POST" : "DELETE", option ?? undefined, errors);
      setConfirm(false);
      setSelected(null);
      if (!option) setChoices(null);
      router.refresh();
    });
  }
  function load(automatic: boolean) {
    run(async (send) => {
      const response = await fetch(path, {
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(25000),
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(
          errors[data.code] ??
            "Could not retrieve repositories. Try reconnecting GitHub.",
        );
      const list = setupGithubChoices.parse(data);
      setChoices(list);
      setSelected(null);
      if (automatic && list.options.length === 1 && !repository) {
        await send(path, "POST", list.options[0], errors);
        router.refresh();
      }
    });
  }
  const populate = useEffectEvent(() => {
    const requested = connectIntent(path, "consume");
    load(requested && result === "connected");
  });
  const disabled = site.github === "disabled";
  useEffect(() => {
    if (disabled) return;
    const timeout = setTimeout(() => populate(), 0);
    return () => clearTimeout(timeout);
  }, [path, disabled]);

  const picked = choices?.options.find((option) => key(option) === selected);
  const existing = choices?.login;
  return (
    <div className="grid min-w-0 gap-4">
      {result && Object.hasOwn(notices, result) && (
        <p role="status" className="text-muted-foreground">
          {notices[result]}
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
      {site.github !== "missing" && (
        <p className="text-muted-foreground">{githubStatus[site.github]}</p>
      )}
      {site.github !== "disabled" && (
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
                      {item.label}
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
              {existing || repository ? "Reconnect GitHub" : "Connect GitHub"}
              <ArrowUpRight />
            </Button>
            <Button variant="outline" onClick={() => connect(true)}>
              {existing || repository
                ? "Manage installation"
                : "Install GitHub App"}
              <ArrowUpRight />
            </Button>
            <Button
              variant="ghost"
              onClick={() => load(false)}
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
            Disconnect the repository from this project. This will prevent
            publishing until you reconnect it.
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
