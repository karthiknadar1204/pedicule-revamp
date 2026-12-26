"use client";

import {
  normalizeWebsite,
  qualification,
  websiteIdentity,
  type Qualification,
  type SetupSummary,
} from "@repo/contracts";
import { ArrowRight, CircleCheck, Globe, LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { GoogleSignIn } from "../google-sign-in";
import { useMutation } from "../dashboard/mutation";
import { setupPath } from "./paths";
import { markSelection, openGithub } from "./github";

const diagnoses = {
  ready: "Website found",
  unknown:
    "We couldn’t confirm how this site is hosted. Is its code on GitHub?",
  unsupported:
    "This site may use a publishing platform that has no GitHub repository. Can you edit it through GitHub?",
  missing: "We couldn’t find a site here. Check the domain and folder.",
  moved:
    "This address redirects to a different domain. Check the destination before continuing.",
  blocked:
    "This website isn’t available for GitHub publishing. Check the public address and hosting platform.",
  folder:
    "Enter the full address, including the folder where your site is published.",
};

export function Findings({ result }: { result: Qualification }) {
  return (
    <div className="grid min-w-0 gap-1 rounded-lg border bg-muted/60 p-4 text-sm wrap-anywhere">
      <div className="flex items-start gap-2" role="status">
        {result.canContinue && (
          <CircleCheck
            aria-hidden
            className="mt-0.5 size-4 shrink-0 text-chart-3"
          />
        )}
        <strong>
          {result.canContinue
            ? result.company || diagnoses.ready
            : diagnoses[result.verdict]}
        </strong>
      </div>
      <div className="text-muted-foreground">
        {[
          result.framework || result.platform,
          result.host,
          result.hasBlog && "Blog detected",
        ]
          .filter(Boolean)
          .join(" · ")}
      </div>
      {result.signals.length > 0 && (
        <details className="mt-1 text-xs text-muted-foreground">
          <summary>Detection details · {result.confidence} confidence</summary>
          <ul className="mt-2 grid gap-1">
            {result.signals.map((signal, index) => (
              <li key={index}>{signal}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export function Address({
  initial,
  signedIn,
  resume,
  workspaceId,
  projectId,
  projects,
  handoff,
}: {
  initial: Qualification | null;
  signedIn: boolean;
  resume: boolean;
  workspaceId?: string;
  projectId?: string;
  projects: SetupSummary[];
  handoff?: string;
}) {
  const router = useRouter();
  const { pending, run, error, clearError } = useMutation();
  const [url, setUrl] = useState(initial?.url ?? "");
  const [result, setResult] = useState(initial);
  const [invalid, setInvalid] = useState(false);

  const checked = result?.canContinue;
  const identity = result && websiteIdentity(result.url);
  const matches = identity
    ? projects.filter((p) => websiteIdentity(p.url) === identity)
    : [];
  function check(value: string, confirmGithub: boolean) {
    const parsed = normalizeWebsite(value);
    if (!parsed) return setInvalid(true);
    setInvalid(false);
    run(async (send) => {
      const response = await send(
        "/api/v1/qualification",
        "POST",
        { url: parsed.href, ...(confirmGithub && { confirmGithub: true }) },
        { RATE_LIMITED: "Please wait a minute before checking again." },
      );
      const site = qualification.parse((await response.json()).qualification);
      setUrl(site.url);
      setResult(site);
    });
  }
  function enter(value: string) {
    if (matches.length > 1) return;
    run(async (send) => {
      const response = await send(
        "/api/v1/setup",
        "POST",
        {
          url: value,
          workspaceId: workspaceId ?? matches[0]?.workspaceId,
          projectId,
        },
        {
          QUALIFICATION_REQUIRED:
            "Your website check has expired. Check the address again.",
          PRIMARY_DOMAIN_SET:
            "This project already has a website. Reopen its setup from Projects.",
          SETUP_CHANGED:
            "The website changed. Refresh the page and check the address again.",
        },
      );
      const project: SetupSummary = await response.json();
      if (handoff) {
        await openGithub(project, send, false, handoff);
        return;
      }
      if (!matches.length) markSelection(project, "created");
      router.replace(setupPath(project));
    });
  }
  const resumeSetup = useEffectEvent(enter);
  useEffect(() => {
    if (!resume || !signedIn || !initial?.canContinue) return;
    const timer = setTimeout(() => resumeSetup(initial.url), 0);
    return () => clearTimeout(timer);
  }, [resume, signedIn, initial]);

  return (
    <div className="grid min-w-0 gap-5">
      <form
        className="grid gap-2.5"
        onSubmit={(e) => {
          e.preventDefault();
          check(url, false);
        }}
      >
        <Label htmlFor="setup-url">Website address</Label>
        <div className="relative">
          <Globe
            className="absolute top-3.5 left-3.5 size-4 text-muted-foreground"
            aria-hidden
          />
          <Input
            id="setup-url"
            className="h-11 pl-10"
            placeholder="example.com"
            value={url}
            required
            disabled={pending}
            maxLength={2048}
            inputMode="url"
            autoComplete="url"
            autoCapitalize="off"
            spellCheck={false}
            onChange={(e) => {
              setUrl(e.target.value);
              setResult(null);
              setInvalid(false);
              clearError();
            }}
          />
        </div>
        {invalid && (
          <p role="alert" className="text-destructive">
            Enter a public website address.
          </p>
        )}
        {(!result || error || !checked) && (
          <Button
            type="submit"
            className="h-10"
            variant={result ? "outline" : "default"}
            disabled={pending || !url.trim()}
          >
            {pending ? (
              <LoaderCircle className="animate-spin" />
            ) : (
              <ArrowRight />
            )}
            Check website
          </Button>
        )}
      </form>
      {result && <Findings result={result} />}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {result?.verdict === "moved" && result.destination && (
        <Button
          disabled={pending}
          className="h-auto py-2 whitespace-normal wrap-anywhere"
          onClick={() => check(result.destination!, false)}
        >
          Check {result.destination}
        </Button>
      )}
      {result &&
        !checked &&
        ["unknown", "unsupported"].includes(result.verdict) && (
          <Button disabled={pending} onClick={() => check(result.url, true)}>
            My website code is on GitHub
          </Button>
        )}
      {checked && matches.length > 1 && (
        <p role="status">
          This website belongs to multiple workspaces. Choose the project to
          resume {handoff ? "above" : "below"}.
        </p>
      )}
      {checked &&
        matches.length <= 1 &&
        (signedIn ? (
          <Button
            className="h-10"
            onClick={() => enter(result.url)}
            disabled={pending}
          >
            {pending && <LoaderCircle className="animate-spin" />}
            {handoff
              ? "Continue to GitHub"
              : matches.length
                ? "Resume setup"
                : "Continue setup"}
            <ArrowRight />
          </Button>
        ) : (
          <GoogleSignIn callbackURL="/start?resume=1" />
        ))}
      {!checked && (
        <p className="text-xs leading-relaxed text-muted-foreground">
          Use the full address if your site lives in a folder. We’ll check the
          public site before connecting any accounts.
        </p>
      )}
    </div>
  );
}
