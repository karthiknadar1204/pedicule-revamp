"use client";

import {
  can,
  resourceId,
  siteState,
  type SiteDomain,
  type SiteState,
  type Workspace,
} from "@repo/contracts";
import {
  ArrowRight,
  Check,
  Copy,
  FileText,
  Globe,
  ListChecks,
  Server,
} from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useEffect, useState } from "react";
import { portfolio } from "./paths";
import { Preview, Profile, Review, type Edits } from "./site-profile";
import ui from "./workspace.module.css";
import styles from "./website.module.css";

type Step = "verify" | "review" | "profile";
type Post = (resource: string, data: object) => Promise<void>;

const proofLabels = {
  unverified: "Unverified",
  pending: "Proof pending",
  verified: "Verified",
  invalid: "Proof invalid",
  expired: "Proof expired",
};

function Progress({
  site,
  step,
}: {
  site: SiteState | null | undefined;
  step: Step;
}) {
  if (site === undefined || site?.profile.reviewed) return null;
  const current = !site ? 1 : step === "verify" ? 2 : 3;
  return (
    <span className={styles.progress}>
      Step {current} of 3
      {[1, 2, 3].map((step) => (
        <span key={step} aria-hidden="true" data-active={step <= current} />
      ))}
    </span>
  );
}

function ProofValue({ label, value }: { label: string; value: string }) {
  const [state, setState] = useState<"copied" | "failed">();
  useEffect(() => {
    if (!state) return;
    const timer = setTimeout(() => setState(undefined), 2400);
    return () => clearTimeout(timer);
  }, [state]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      setState("failed");
    }
  }
  return (
    <div>
      <span>{label}</span>
      <div className={styles.value}>
        <code>{value}</code>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={"Copy " + label}
          title={"Copy " + label}
          onClick={copy}
        >
          {state === "copied" ? <Check /> : <Copy />}
        </Button>
      </div>
      <span aria-live="polite">
        {state === "copied"
          ? "Copied"
          : state === "failed"
            ? "Select the text and copy it manually."
            : ""}
      </span>
    </div>
  );
}

function Verification({
  site,
  post,
  proceed,
  returnToProfile,
}: {
  site: SiteState;
  post: Post;
  proceed: () => void;
  returnToProfile: boolean;
}) {
  const [hostname, setHostname] = useState(site.hostname);
  const domain = site.domains.find((d) => d.hostname === hostname);
  if (!domain) return null;
  const { challenge, status, checking } = domain;
  const expired = status === "expired";
  const verified = status === "verified";
  const dns = challenge?.method === "dns";
  const record = dns
    ? "_pedicule." + hostname
    : "https://" + hostname + "/.well-known/pedicule-verification.txt";
  return (
    <div className={styles.stack}>
      <div className={styles.intro}>
        <div className={styles.title}>
          <h3>Verify ownership</h3>
          {!verified && <Badge variant="secondary">Optional for now</Badge>}
        </div>
        <p>
          {verified
            ? "Each hostname needs its own verification."
            : "Verify that you control this domain before scheduling recurring checks. You can finish setup and run manual checks without verification."}
        </p>
      </div>
      {site.domains.length > 1 && (
        <label>
          Hostname
          <select
            value={hostname}
            onChange={(event) => setHostname(event.target.value)}
          >
            {site.domains.map((d) => (
              <option key={d.hostname} value={d.hostname}>
                {d.hostname} · {d.status}
              </option>
            ))}
          </select>
        </label>
      )}
      {!verified && (
        <div className={ui.buttons}>
          {(["dns", "file"] as const).map((method) => (
            <Button
              key={method}
              type="button"
              variant="outline"
              aria-pressed={!expired && challenge?.method === method}
              disabled={checking || (!expired && challenge?.method === method)}
              onClick={() =>
                post("/verification-challenges", { hostname, method })
              }
            >
              {method === "dns" ? (
                <>
                  <Server /> DNS TXT
                </>
              ) : (
                <>
                  <FileText /> HTTPS file
                </>
              )}
            </Button>
          ))}
        </div>
      )}
      {challenge && !expired && (
        <div className={styles.proof}>
          <p>
            {verified
              ? "Keep the proof in place for future checks."
              : dns
                ? "Add a TXT record in your DNS provider’s dashboard. Pedicule only reads public DNS records and never edits your settings."
                : "Publish a text file at this address with the exact value below."}
          </p>
          <ProofValue
            key={record}
            label={dns ? "Record name" : "File URL"}
            value={record}
          />
          {dns && !verified && (
            <p>
              If the provider appends <strong>.{hostname}</strong>{" "}
              automatically, enter just <strong>_pedicule</strong> as the name.
            </p>
          )}
          <ProofValue
            key={challenge.id}
            label={dns ? "TXT value" : "File contents"}
            value={challenge.value}
          />
          {!dns && (
            <a
              download="pedicule-verification.txt"
              href={
                "data:text/plain;charset=utf-8," +
                encodeURIComponent(challenge.value)
              }
            >
              Download verification file
            </a>
          )}
          <p>
            {verified ? "Verification expires " : "Publish and check by "}
            <time dateTime={challenge.expiresAt}>
              {new Date(challenge.expiresAt).toLocaleString()}
            </time>
            .
          </p>
          {!verified && <p>Changing methods replaces this value.</p>}
        </div>
      )}
      <ProofNotice domain={domain} />
      <div className={ui.buttons}>
        {challenge && !expired && (
          <Button
            type="button"
            disabled={checking}
            onClick={() =>
              post("/verification-challenges/" + challenge.id + "/check", {})
            }
          >
            {checking
              ? "Checking…"
              : verified
                ? "Recheck verification"
                : "Check verification"}
          </Button>
        )}
        <Button
          type="button"
          variant={challenge && !expired ? "outline" : "default"}
          onClick={proceed}
        >
          {returnToProfile ? "Back to profile" : "Review profile"}{" "}
          <ArrowRight />
        </Button>
      </div>
    </div>
  );
}

function ProofNotice({ domain }: { domain: SiteDomain }) {
  if (domain.checking)
    return <p aria-live="polite">Checking ownership of {domain.hostname}…</p>;
  if (domain.status === "expired")
    return (
      <p role="alert">
        Verification expired. Monitoring is paused. Choose a method for a new
        challenge.
      </p>
    );
  if (domain.status === "verified")
    return (
      <p>
        Verified ownership of {domain.hostname}. A successful recheck renews
        verification for seven days.
      </p>
    );
  if (domain.status === "invalid")
    return (
      <p role="alert">
        Monitoring is paused. We could not find the correct proof. Check the
        published value and try again.
      </p>
    );
  if (domain.lastError)
    return (
      <p role="alert">
        Monitoring is paused. We could not reach the verification service. Try
        again later.
      </p>
    );
  if (!domain.challenge) return null;
  return (
    <p>
      Verification lasts seven days. An expired or failed check pauses
      monitoring for this hostname.
    </p>
  );
}

function resume(site: SiteState | null | undefined): Step {
  if (site?.profile.reviewed) return "profile";
  return site?.edited ? "review" : "verify";
}

export function Website({
  path,
  workspace,
  projectId,
}: {
  path: string;
  workspace: Workspace;
  projectId: string;
}) {
  const manage = can(workspace.role, "sites.manage");
  const [site, setSite] = useState<SiteState | null>();
  const [step, setStep] = useState<Step>();
  const [edits, setEdits] = useState<Edits>({});
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(false);
  const [denied, setDenied] = useState(false);
  const [url, setUrl] = useState("");
  const [duplicate, setDuplicate] = useState<string | null>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const polling = site?.reading || site?.domains.some((d) => d.checking);
  const current = manage ? (step ?? resume(site)) : "profile";
  const returnToProfile = Boolean(
    site?.profile.reviewed && Object.keys(edits).length === 0,
  );
  const primary = site?.domains.find(
    (domain) => domain.hostname === site.hostname,
  );

  useEffect(() => {
    if (saving || retry || denied || (site !== undefined && !polling)) return;
    const controller = new AbortController();
    const timer = setTimeout(
      async () => {
        try {
          const response = await fetch(path + "/site-profile", {
            cache: "no-store",
            redirect: "error",
            signal: AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(15000),
            ]),
          });
          if (controller.signal.aborted) return;
          if ([401, 403, 404].includes(response.status)) return setDenied(true);
          if (!response.ok) throw new Error();
          const data = await response.json();
          if (!controller.signal.aborted)
            setSite(data === null ? null : siteState.parse(data));
        } catch {
          if (!controller.signal.aborted) setRetry(true);
        }
      },
      polling ? 1500 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [site, polling, path, saving, retry, denied]);

  function show(next: Step) {
    setStep(next);
    setNotice("");
    setError("");
  }

  async function post(resource: string, data: object) {
    setError("");
    setNotice("");
    setSaving(true);
    const profile = resource === "/site-profile";
    try {
      const response = await fetch(path + resource, {
        method: profile ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      });
      if ([401, 403, 404].includes(response.status)) return setDenied(true);
      if (response.status === 429)
        return setError("Too many requests. Wait a few minutes and try again.");
      const body = await response.json();
      if (response.status === 409 && body.code === "DOMAIN_EXISTS") {
        const project = resourceId.safeParse(body.projectId);
        setDuplicate(project.success ? project.data : null);
        return;
      }
      if (response.status === 409 && body.code === "PRODUCT_IN_USE")
        return setError(
          "Reassign buyer questions before renaming or removing a product they use.",
        );
      if (response.status === 409)
        return setError(
          "Website settings changed. Refresh the page to see the latest details.",
        );
      if (response.status === 400)
        return setError(
          profile
            ? "Check the language code, time zone, subdomains and excluded paths."
            : "Enter a public website address, such as example.com.",
        );
      if (!response.ok) throw new Error();
      const saved = siteState.parse(body);
      setSite(saved);
      setRetry(false);
      if (profile) {
        setEdits({});
        show(saved.profile.reviewed ? "profile" : "review");
        if (!saved.profile.reviewed) setNotice("Draft saved.");
      }
    } catch {
      setError(
        "We could not save this change. Check your connection and try again.",
      );
    } finally {
      setSaving(false);
    }
  }

  if (!manage && !site?.profile.reviewed && !retry) return null;
  return (
    <section className={styles.site} aria-labelledby="website-title">
      <div className={styles.title}>
        <Globe size={17} aria-hidden="true" />
        <h2 id="website-title">Website</h2>
        {manage && !denied && <Progress site={site} step={current} />}
        {site && !denied && (
          <strong className={styles.host}>{site.hostname}</strong>
        )}
        {primary && !denied && (
          <Badge
            variant="secondary"
            className={
              primary.status === "verified" ? styles.verified : undefined
            }
          >
            {primary.checking ? "Checking…" : proofLabels[primary.status]}
          </Badge>
        )}
      </div>
      {denied ? (
        <p role="alert">
          Website access changed. Refresh the page to continue.
        </p>
      ) : (
        <>
          {retry ? (
            <div className={ui.buttons}>
              <p role="alert">Could not load the latest website details.</p>
              <Button variant="outline" onClick={() => setRetry(false)}>
                Retry
              </Button>
            </div>
          ) : (
            site === undefined && <p>Loading website…</p>
          )}
          <fieldset
            disabled={saving}
            className={styles.stack}
            aria-busy={saving}
          >
            {site === null && manage && (
              <form
                className={styles.stack}
                onSubmit={(event) => {
                  event.preventDefault();
                  post("/domains", { url });
                }}
              >
                <p>
                  Enter your website to fill in your company profile from its
                  public pages. You can review and edit everything before
                  saving.
                </p>
                <div className={styles.address}>
                  <label>
                    Website URL
                    <Input
                      type="text"
                      inputMode="url"
                      autoCapitalize="none"
                      spellCheck={false}
                      maxLength={2048}
                      placeholder="example.com"
                      required
                      value={url}
                      onChange={(event) => {
                        setUrl(event.target.value);
                        setDuplicate(undefined);
                        setError("");
                      }}
                    />
                  </label>
                  <Button type="submit" disabled={saving || !url.trim()}>
                    {saving ? "Adding…" : "Add website"} <ArrowRight />
                  </Button>
                </div>
                {duplicate !== undefined && (
                  <div className={styles.stack}>
                    <p>
                      This website already belongs to another project in this
                      workspace.
                    </p>
                    <div className={ui.buttons}>
                      {duplicate && (
                        <Link
                          className={buttonVariants({ variant: "outline" })}
                          href={
                            portfolio(workspace.id) + "&project=" + duplicate
                          }
                        >
                          Open existing project
                        </Link>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          post("/domains", { url, separate: true })
                        }
                      >
                        Use separate project
                      </Button>
                    </div>
                  </div>
                )}
              </form>
            )}
            {site && manage && (
              <Preview site={site} refresh={() => post("/site-reads", {})} />
            )}
            {site && current === "verify" && (
              <Verification
                site={site}
                post={post}
                returnToProfile={returnToProfile}
                proceed={() => show(returnToProfile ? "profile" : "review")}
              />
            )}
            {site && current === "review" && (
              <Review
                site={site}
                edits={edits}
                update={(next) => {
                  setEdits(next);
                  setNotice("");
                  setError("");
                }}
                save={(data) => post("/site-profile", data)}
                back={() => show("verify")}
                cancel={() => {
                  setEdits({});
                  show("profile");
                }}
              />
            )}
            {site && current === "profile" && (
              <>
                <Profile site={site} />
                <div className={ui.buttons}>
                  <Link
                    prefetch={false}
                    className={buttonVariants()}
                    href={
                      portfolio(workspace.id) +
                      "&project=" +
                      projectId +
                      "&view=library"
                    }
                  >
                    <ListChecks /> Buyer questions
                  </Link>
                  {manage && (
                    <>
                      <Button variant="outline" onClick={() => show("review")}>
                        Edit profile
                      </Button>
                      <Button variant="outline" onClick={() => show("verify")}>
                        Manage verification
                      </Button>
                    </>
                  )}
                </div>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            {notice && <p aria-live="polite">{notice}</p>}
          </fieldset>
        </>
      )}
    </section>
  );
}
