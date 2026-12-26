"use client";

import {
  googleVerification,
  sitemapHealth,
  type GoogleGrant,
  type GoogleVerification,
  type SitemapHealth,
  type VerificationDestination,
} from "@repo/contracts";
import { ArrowUpRight, FileCheck2, Network } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DialogDescription } from "@/components/ui/dialog";
import { Modal } from "../modal";
import { useMutation } from "../mutation";

const problems = {
  GOOGLE_FORBIDDEN:
    "Check Search Console permissions and reconnect with setup access.",
  GOOGLE_RECONNECT: "Reconnect this Google account and try again.",
  GOOGLE_LINKS_CHANGED:
    "The property or project changed. Refresh before continuing.",
  GOOGLE_QUOTA: "Google’s request limit was reached. Try again later.",
  GOOGLE_RETRY: "Google is temporarily unavailable. Try again later.",
  GOOGLE_INVALID:
    "Google could not verify this property. Check the live file and try again.",
  GITHUB_CHANGED:
    "The repository changed or the branch is protected. Review the repository before trying again.",
  GITHUB_ACCESS: "Check repository permissions in GitHub.",
  GITHUB_UNAVAILABLE:
    "GitHub is temporarily unavailable. Check the repository before trying again.",
};

export function SitemapStatus({
  endpoint,
  linkId,
}: {
  endpoint: string;
  linkId: string;
}) {
  const [reading, setReading] = useState<SitemapHealth | null>(null);
  const [failed, setFailed] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const { pending, run, error } = useMutation();
  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint + "sitemap", {
      signal: controller.signal,
      cache: "no-store",
      redirect: "error",
    })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const data = sitemapHealth.parse(await res.json());
        if (!controller.signal.aborted) setReading(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [endpoint, linkId]);
  if (!reading)
    return (
      <p
        id="sitemap"
        className="text-[13px] text-muted-foreground"
        role="status"
      >
        {failed
          ? "Sitemap status unavailable. Check Google access and reload."
          : "Checking sitemap…"}
      </p>
    );
  const readAt =
    reading.lastReadAt &&
    new Date(reading.lastReadAt).toLocaleDateString(undefined, {
      dateStyle: "medium",
    });
  return (
    <Card id="sitemap" className="gap-2 p-4 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Network className="size-4" />
          <strong>Sitemap</strong>
        </div>
        <span className="text-muted-foreground">
          {readAt
            ? "Google last read this site’s sitemap on " + readAt
            : "No download recorded by Google"}
        </span>
      </div>
      <a
        className="w-fit break-all text-muted-foreground hover:underline"
        href={reading.sitemap}
        target="_blank"
        rel="noreferrer"
      >
        {reading.sitemap} <ArrowUpRight className="inline size-3.5" />
      </a>
      {(reading.errors > 0 || reading.warnings > 0) && (
        <p>
          Google reported {reading.errors}{" "}
          {reading.errors === 1 ? "error" : "errors"} and {reading.warnings}{" "}
          {reading.warnings === 1 ? "warning" : "warnings"}.
        </p>
      )}
      {reading.pending && (
        <p role="status">
          Submitted to Google. Waiting for Google to process the sitemap.
        </p>
      )}
      {reading.stale && !reading.pending && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p>
            {readAt
              ? "Google hasn’t read this sitemap in at least 14 days."
              : "Submit the sitemap to help Google discover your pages."}
          </p>
          {reading.canSubmit ? (
            <Button variant="outline" onClick={() => setConfirm(true)}>
              Submit sitemap
            </Button>
          ) : (
            <a
              className="text-primary hover:underline"
              href="https://search.google.com/search-console/sitemaps"
              target="_blank"
              rel="noreferrer"
            >
              Read-only access · Submit in Search Console{" "}
              <ArrowUpRight className="inline size-3.5" />
            </a>
          )}
        </div>
      )}
      {confirm && (
        <Modal
          title="Submit sitemap"
          pending={pending}
          confirmation
          close={() => setConfirm(false)}
        >
          <DialogDescription className="break-all">
            Ask Google Search Console to read {reading.sitemap} again?
          </DialogDescription>
          {error && <p role="alert">{error}</p>}
          <Button
            disabled={pending}
            onClick={() =>
              run(async (send) => {
                const response = await send(
                  endpoint + "sitemap",
                  "POST",
                  { linkId, sitemap: reading.sitemap },
                  problems,
                );
                setReading(sitemapHealth.parse(await response.json()));
                setConfirm(false);
              })
            }
          >
            Submit to Google
          </Button>
        </Modal>
      )}
    </Card>
  );
}

export function PropertySetup({
  endpoint,
  siteUrl,
  accounts,
  setupEnabled,
}: {
  endpoint: string;
  siteUrl: string;
  accounts: GoogleGrant[];
  setupEnabled: boolean;
}) {
  const router = useRouter();
  const { pending, error, run, clearError } = useMutation();
  const [check, setCheck] = useState<{
    grantId: string;
    result: GoogleVerification;
    attempt: number;
  } | null>(null);
  const url = siteUrl.replace(/\/+$/, "") + "/";
  const list = accounts.filter(
    (account) => account.setupAccess && setupEnabled,
  );
  const result = check?.result;
  function start(
    grantId: string,
    attempt: number,
    confirmation?: VerificationDestination,
  ) {
    run(async (send) => {
      const response = await send(
        endpoint + "property",
        "POST",
        {
          siteUrl,
          grantId,
          confirmation,
          waitingFor: attempt ? check?.result.file : undefined,
        },
        problems,
      );
      const result = googleVerification.parse(await response.json());
      setCheck({ grantId, result, attempt });
      if (result.status === "ready") router.refresh();
    });
  }
  const poll = useEffectEvent(() => {
    if (check && check.result.status === "waiting")
      start(check.grantId, check.attempt + 1);
  });
  useEffect(() => {
    if (
      pending ||
      error ||
      !check ||
      check.result.status !== "waiting" ||
      check.attempt >= 8
    )
      return;
    const timer = setTimeout(() => poll(), 15000);
    return () => clearTimeout(timer);
  }, [pending, error, check]);
  return (
    <Card className="gap-2 p-4 text-[13px]">
      <div className="flex items-center gap-2">
        <FileCheck2 className="size-4" />
        <strong>Missing a Search Console property?</strong>
      </div>
      <p className="break-words text-muted-foreground">
        In{" "}
        <a
          href="https://search.google.com/search-console/welcome"
          target="_blank"
          rel="noreferrer"
          className="text-primary hover:underline"
        >
          Search Console
        </a>
        , add <span className="break-all text-foreground">{url}</span> as a
        URL-prefix property, verify ownership, then choose the property here.
      </p>
      {list.map((account) => (
        <Button
          className="w-fit max-w-full"
          variant="outline"
          key={account.id}
          disabled={pending}
          onClick={() => start(account.id, 0)}
        >
          <span className="truncate">
            Check and verify with {account.email}
          </span>
        </Button>
      ))}
      {result?.status === "waiting" && (
        <p role="status" className="break-all">
          Waiting for the file at {result.url} and confirmation from Google.{" "}
          {check && check.attempt >= 8
            ? "Check again once deployment finishes."
            : "Checking automatically for two minutes."}
        </p>
      )}
      {result?.status === "manual" && result.file && (
        <p className="break-all">
          Deploy a text file at {result.url} containing{" "}
          <code>google-site-verification: {result.file}</code>. Check again
          after deployment.
        </p>
      )}
      {result?.status === "ready" && (
        <p role="status">Search Console linked.</p>
      )}
      {result?.status === "review" && result.destination && check ? (
        <Modal
          title="Add a verification file"
          confirmation
          pending={pending}
          close={() => {
            setCheck(null);
            clearError();
          }}
        >
          <DialogDescription className="break-all">
            Commit {result.destination.file} to {result.destination.repository}{" "}
            on branch {result.destination.branch} at{" "}
            {result.destination.sha.slice(0, 10)}? This can deploy your website.
            Pedicule will check {result.url} and verify ownership in Google
            Search Console.
          </DialogDescription>
          <code className="break-all">
            google-site-verification: {result.file}
          </code>
          {error && <p role="alert">{error}</p>}
          <Button
            disabled={pending}
            onClick={() => start(check.grantId, 0, result.destination!)}
          >
            Commit file and verify
          </Button>
        </Modal>
      ) : (
        error && <p role="alert">{error}</p>
      )}
    </Card>
  );
}
