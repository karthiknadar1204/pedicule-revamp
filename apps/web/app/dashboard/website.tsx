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
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  FileText,
  Globe,
  ListChecks,
  Server,
  ShieldCheck,
  ChevronDown,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useEffect, useState } from "react";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { portfolio } from "./paths";
import { Inventory } from "./inventory";
import { Preview, Profile, Review, type Edits } from "./site-profile";
import ui from "./workspace.module.css";
import styles from "./website.module.css";

type Post = (resource: string, data: object) => Promise<void>;

const proofLabels = {
  unverified: "Unverified",
  pending: "Pending verification",
  verified: "Verified",
  invalid: "Verification failed",
  expired: "Verification expired",
};

function Progress({ site }: { site: SiteState | null }) {
  if (site?.profile.reviewed) return null;
  return (
    <span className={styles.progress}>
      Step {site ? 2 : 1} of 2
      <span aria-hidden="true" data-active="true" />
      <span aria-hidden="true" data-active={!!site} />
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

function Verification({ site, post }: { site: SiteState; post: Post }) {
  const [selected, setHostname] = useState(site.hostname);
  const domain =
    site.domains.find((d) => d.hostname === selected) ??
    site.domains.find((d) => d.hostname === site.hostname);
  if (!domain) return null;
  const hostname = domain.hostname;
  const options = site.domains.map(({ hostname, status }) => ({
    value: hostname,
    label: hostname + " · " + proofLabels[status],
  }));
  const { challenge, status, checking } = domain;
  const expired = status === "expired";
  const verified = status === "verified";
  const dns = challenge?.method === "dns";
  const record = dns
    ? "_pedicule." + hostname
    : "https://" + hostname + "/.well-known/pedicule-verification.txt";
  return (
    <details className={styles.fold}>
      <summary>
        <ShieldCheck size={16} />
        Verify ownership
        <ChevronDown size={14} />
      </summary>
      <div className={styles.stack}>
        <p>
          {verified
            ? "Verify each domain separately."
            : "Verify this domain to schedule checks or collect events. Manual checks work without verification."}
        </p>
        {site.domains.length > 1 && (
          <div className="grid min-w-0 grid-cols-1 gap-2">
            <Label htmlFor="verification-domain">Domain</Label>
            <Select
              items={options}
              value={hostname}
              onValueChange={(next) => {
                if (next) setHostname(next);
              }}
            >
              <SelectTrigger
                id="verification-domain"
                className="w-full min-w-0"
              >
                <SelectValue className="min-w-0 truncate" />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  {options.map(({ value, label }) => (
                    <SelectItem key={value} value={value}>
                      <span className="whitespace-normal wrap-anywhere">
                        {label}
                      </span>
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
        )}
        {!verified && (
          <div className={ui.buttons}>
            {(["dns", "file"] as const).map((method) => (
              <Button
                key={method}
                type="button"
                variant="outline"
                aria-pressed={!expired && challenge?.method === method}
                disabled={
                  checking || (!expired && challenge?.method === method)
                }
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
                  ? "Add a TXT record with your DNS provider. Pedicule reads the public record and never changes your DNS."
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
                automatically, enter just <strong>_pedicule</strong> as the
                name.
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
        {challenge && !expired && (
          <div>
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
          </div>
        )}
      </div>
    </details>
  );
}

function ProofNotice({ domain }: { domain: SiteDomain }) {
  if (domain.checking)
    return <p aria-live="polite">Checking ownership of {domain.hostname}…</p>;
  if (domain.status === "expired")
    return (
      <p role="alert">
        Verification expired. Choose a method to resume monitoring.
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

export function Website({
  path,
  workspace,
  projectId,
  verificationOnly = false,
  showReport = false,
}: {
  path: string;
  workspace: Workspace;
  projectId: string;
  verificationOnly?: boolean;
  showReport?: boolean;
}) {
  const router = useRouter();
  const manage = can(workspace.role, "sites.manage");
  const [site, setSite] = useState<SiteState | null>();
  const [editing, setEditing] = useState(false);
  const [edits, setEdits] = useState<Edits>({});
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(false);
  const [denied, setDenied] = useState(false);
  const [url, setUrl] = useState("");
  const [duplicate, setDuplicate] = useState<string | null>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const polling = site?.reading || site?.domains.some((d) => d.checking);
  const reviewing = manage && (!site?.profile.reviewed || editing);
  const needsProduct = manage && !site?.profile.products.length;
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

  function editProfile(active: boolean) {
    setEditing(active);
    setEdits({});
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
        editProfile(false);
        setNotice(saved.profile.reviewed ? "Profile saved." : "Draft saved.");
      }
    } catch {
      setError(
        "We could not save this change. Check your connection and try again.",
      );
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    if (verificationOnly && primary?.status === "verified") router.refresh();
  }, [verificationOnly, primary?.status, router]);

  const base = portfolio(workspace.id) + "&project=" + projectId;
  const inventory = site?.profile.reviewed &&
    !denied &&
    !reviewing &&
    primary?.status === "verified" && (
      <Inventory
        path={path}
        manage={manage}
        owner={workspace.role === "owner"}
        site={site}
        onSave={setSite}
        showReport={showReport}
        reportHref={base + "&report=website"}
        providers={base + "&view=providers&section=connections"}
      />
    );

  if (showReport)
    return (
      <div className="mx-auto grid w-full max-w-5xl min-w-0 grid-cols-1 gap-3 text-sm wrap-anywhere">
        <Link
          prefetch={false}
          className={buttonVariants({
            variant: "ghost",
            size: "sm",
            className: "-ml-2 w-fit text-muted-foreground",
          })}
          href={base}
        >
          <ArrowLeft className="size-4" /> Back to project
        </Link>
        {inventory || (
          <>
            <h1>Website intelligence</h1>
            {denied ? (
              <p role="alert">
                Website access changed. Refresh the page to continue.
              </p>
            ) : retry ? (
              <Button
                className="w-fit"
                variant="outline"
                onClick={() => setRetry(false)}
              >
                Reload website
              </Button>
            ) : site === undefined ? (
              <p role="status">Loading website…</p>
            ) : (
              <p>
                Complete website setup and verify ownership to open this report.
              </p>
            )}
          </>
        )}
      </div>
    );
  if (!manage && !site?.profile.reviewed && !retry) return null;
  if (verificationOnly)
    return (
      <fieldset className={styles.stack} disabled={saving} aria-busy={saving}>
        {site && manage && !denied && <Verification site={site} post={post} />}
        {retry && (
          <Button variant="outline" onClick={() => setRetry(false)}>
            Reload verification
          </Button>
        )}
        {denied && (
          <p role="alert">Access changed. Refresh to check your permissions.</p>
        )}
        {error && <p role="alert">{error}</p>}
      </fieldset>
    );
  return (
    <section className={styles.site} aria-labelledby="website-title">
      <div className={styles.title}>
        <Globe size={17} aria-hidden="true" />
        <h2 id="website-title">Website</h2>
        {manage && !denied && site !== undefined && <Progress site={site} />}
        {site && !denied && (
          <strong className={styles.host}>{site.hostname}</strong>
        )}
        {primary &&
          !denied &&
          (!reviewing || primary.status !== "unverified") && (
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
                  Add your website to fill in your brand details. You can edit
                  them before saving.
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
            {site && reviewing && (
              <>
                <Preview site={site} refresh={() => post("/site-reads", {})} />
                <Review
                  site={site}
                  edits={edits}
                  update={(next) => {
                    setEdits(next);
                    setNotice("");
                    setError("");
                  }}
                  save={(data) => post("/site-profile", data)}
                  cancel={() => editProfile(false)}
                />
              </>
            )}
            {site && !reviewing && (
              <>
                <Profile site={site} />
                <div className={ui.buttons}>
                  <Link
                    prefetch={false}
                    className={buttonVariants({
                      variant: needsProduct ? "outline" : "default",
                    })}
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
                    <Button
                      variant={needsProduct ? "default" : "outline"}
                      onClick={() => editProfile(true)}
                    >
                      Edit profile
                    </Button>
                  )}
                </div>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            {notice && <p aria-live="polite">{notice}</p>}
            {inventory}
            {site && manage && <Verification site={site} post={post} />}
            {site && manage && !reviewing && (
              <details className={styles.fold}>
                <summary>
                  <Globe size={16} />
                  Website preview
                  <ChevronDown size={14} />
                </summary>
                <Preview site={site} refresh={() => post("/site-reads", {})} />
              </details>
            )}
          </fieldset>
        </>
      )}
    </section>
  );
}
