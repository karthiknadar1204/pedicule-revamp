"use client";

import { normalizeWebsite, resourceId } from "@repo/contracts";
import { ArrowRight, Globe, LoaderCircle } from "lucide-react";
import { useEffect, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { GoogleSignIn } from "../google-sign-in";

const pendingWebsite = "pedicule.setup.website";

async function start(url: string, workspaceId?: string): Promise<string> {
  const response = await fetch("/api/v1/content/start", {
    method: "POST",
    body: JSON.stringify({ url, workspaceId }),
    headers: { "Content-Type": "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  if (response.status === 401) {
    window.location.reload();
    return "";
  }
  if (response.status === 403 || response.status === 404)
    return "Check your workspace access or choose another workspace.";
  if (response.status === 400) return "Enter a valid public website address.";
  if (response.status === 409)
    return "A project already uses this website. Open it from Projects to continue.";
  if (!response.ok) return "Could not set up this website. Try again.";
  const data = await response.json();
  const query = new URLSearchParams({
    workspace: resourceId.parse(data.workspaceId),
    project: resourceId.parse(data.projectId),
  });
  window.location.replace("/content?" + query);
  return "";
}

export function StartWebsite({
  signedIn,
  workspaceId,
}: {
  signedIn: boolean;
  workspaceId?: string;
}) {
  const [url, setUrl] = useState("");
  const [login, setLogin] = useState(false);
  const [error, setError] = useState("");
  const [pending, begin] = useTransition();

  useEffect(() => {
    if (workspaceId) return;
    const timer = setTimeout(() => {
      const saved = sessionStorage.getItem(pendingWebsite);
      if (!saved) return;
      const site = normalizeWebsite(saved);
      if (!site) return;
      setUrl(site.href);
      if (!signedIn) return setLogin(true);
      sessionStorage.removeItem(pendingWebsite);
      begin(async () => {
        setError(
          await start(site.href).catch(
            () =>
              "Could not open this project. Check the website and try again.",
          ),
        );
      });
    }, 0);
    return () => clearTimeout(timer);
  }, [signedIn, workspaceId]);

  if (login)
    return (
      <div className="grid gap-5">
        <h1>Sign in to continue</h1>
        <p className="text-muted-foreground">
          Save your progress for{" "}
          <strong className="wrap-anywhere text-foreground">{url}</strong> and
          reuse any existing connections.
        </p>
        <GoogleSignIn callbackURL="/start" />
        <Button
          variant="ghost"
          onClick={() => {
            sessionStorage.removeItem(pendingWebsite);
            setLogin(false);
          }}
        >
          Change website
        </Button>
      </div>
    );

  return (
    <form
      className="grid gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        const website = normalizeWebsite(url);
        if (!website)
          return setError(
            "Enter a public website address, such as example.com.",
          );
        setError("");
        if (!signedIn) {
          sessionStorage.setItem(pendingWebsite, website.href);
          setUrl(website.href);
          setLogin(true);
          return;
        }
        begin(async () => {
          setError(
            await start(website.href, workspaceId).catch(
              () => "Check your connection and try again.",
            ),
          );
        });
      }}
    >
      <div className="grid gap-2">
        <h1>What’s your website?</h1>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Pedicule can find an existing project or create one from your public
          pages.
        </p>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="website">Website URL</Label>
        <div className="relative">
          <Globe className="pointer-events-none absolute left-3 top-3 size-4 text-muted-foreground" />
          <Input
            id="website"
            className="h-10 pl-9"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setError("");
            }}
            inputMode="url"
            autoComplete="url"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="example.com"
            required
            maxLength={2048}
            disabled={pending}
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
      <Button
        type="submit"
        size="lg"
        className="h-10"
        disabled={pending || !url.trim()}
      >
        {pending ? (
          <>
            <LoaderCircle className="motion-safe:animate-spin" /> Setting up…
          </>
        ) : (
          <>
            Continue <ArrowRight />
          </>
        )}
      </Button>
    </form>
  );
}
