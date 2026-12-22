"use client";

import {
  SlidersHorizontal,
  Download,
  LoaderCircle,
  Search,
  ScanText,
} from "lucide-react";
import type { PageAudit, SourceFilters, SourcePage } from "@repo/contracts";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useRefresh } from "../../dashboard/refresh";
import { inspectionActive, outcomes } from "./common";
import ui from "../insights.module.css";
import css from "./sources.module.css";

export function Refresh({ active }: { active: boolean }) {
  useRefresh(active, 3500);
  return null;
}

export function Export({ csv, view }: { csv: string; view: string }) {
  return (
    <Button
      variant="outline"
      onClick={() => {
        const link = document.createElement("a");
        const url = URL.createObjectURL(
          new Blob([csv], { type: "text/csv;charset=utf-8" }),
        );
        link.href = url;
        link.download = "sources-" + view + ".csv";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }}
    >
      <Download size={15} />
      Export CSV
    </Button>
  );
}

export function SearchSources({
  filters,
  base,
  rivals,
  publishers,
}: {
  filters: SourceFilters;
  base: string;
  rivals: string[];
  publishers: string[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [expanded, setExpanded] = useState(
    Boolean(
      filters.ownership ||
      filters.publisher ||
      filters.presence ||
      filters.rival,
    ),
  );
  const opportunities = filters.view === "opportunities";
  const owned = filters.view === "owned";
  return (
    <form
      className={css.filters}
      onSubmit={(event) => {
        event.preventDefault();
        const params = new URLSearchParams();
        for (const [key, value] of new FormData(event.currentTarget)) {
          if (typeof value === "string" && value.trim())
            params.set(key, value.trim());
        }
        start(() => router.push(base + "&" + params, { scroll: false }));
      }}
    >
      <input type="hidden" name="view" value={filters.view ?? "domains"} />
      {filters.domain && (
        <input type="hidden" name="domain" value={filters.domain} />
      )}
      <div className={css.search}>
        <Search size={15} aria-hidden />
        <Input
          type="search"
          name="q"
          placeholder={owned ? "Search owned pages" : "Search sources"}
          aria-label="Search sources"
          defaultValue={filters.q}
          maxLength={160}
        />
      </div>
      {!owned && (
        <Button
          type="button"
          variant="outline"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <SlidersHorizontal />
          Source filters
        </Button>
      )}
      <Button variant="secondary" type="submit" disabled={pending}>
        {pending && <LoaderCircle className="animate-spin" />}Apply
      </Button>
      {!owned && (
        <div hidden={!expanded} className={css.options}>
          {!opportunities && (
            <select
              name="ownership"
              aria-label="Ownership"
              defaultValue={filters.ownership}
            >
              <option value="">All sources</option>
              <option value="external">External</option>
              <option value="owned">Owned</option>
            </select>
          )}
          <select
            name="publisher"
            aria-label="Publisher type"
            defaultValue={filters.publisher}
          >
            <option value="">All publishers</option>
            {publishers.map((value) => (
              <option key={value} value={value}>
                {value[0]!.toUpperCase() + value.slice(1)}
              </option>
            ))}
          </select>
          {!opportunities && (
            <select
              name="presence"
              aria-label="Brand presence"
              defaultValue={filters.presence}
            >
              <option value="">All answers</option>
              <option value="mentioned">Brand mentioned</option>
              <option value="missed">Brand missed</option>
            </select>
          )}
          {rivals.length > 0 && (
            <select
              name="rival"
              aria-label="Competitor"
              defaultValue={filters.rival}
            >
              <option value="">All competitors</option>
              {rivals.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          )}
        </div>
      )}
    </form>
  );
}

function useSourceAction() {
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  function submit(endpoint: string, payload: object, done: () => void) {
    setError("");
    start(async () => {
      try {
        const result = await fetch(endpoint, {
          method: "POST",
          body: JSON.stringify(payload),
          headers: { "Content-Type": "application/json" },
          redirect: "error",
          signal: AbortSignal.timeout(30000),
        });
        if (result.status === 401) return window.location.reload();
        if (!result.ok) {
          const message =
            result.status === 403
              ? "Your account cannot manage this site."
              : result.status === 409
                ? "The page changed. Refresh to see its latest inspection."
                : result.status === 429
                  ? "The inspection limit was reached. Try again later."
                  : "Check the selected page and evidence, then try again.";
          return setError(message);
        }
        done();
        router.refresh();
      } catch {
        setError("Unable to confirm the change. Refresh before trying again.");
      }
    });
  }
  return { error, pending, submit };
}

export function Inspect({
  url,
  status,
  markets,
  endpoint,
  hasVersions,
  latest,
}: {
  url: string;
  status: SourcePage["status"];
  markets: string[];
  endpoint: string;
  hasVersions: boolean;
  latest: string | null;
}) {
  const router = useRouter();
  const { pending, error, submit } = useSourceAction();
  const active = inspectionActive(status);
  return (
    <form
      className={css.controls}
      onSubmit={(event) => {
        event.preventDefault();
        const market = new FormData(event.currentTarget).get("market");
        submit(
          endpoint + "/inspect",
          { url, market, requestKey: crypto.randomUUID() },
          () => {
            if (latest) router.replace(latest);
          },
        );
      }}
    >
      <div className={ui.row}>
        {markets.length > 1 ? (
          <select
            name="market"
            aria-label="Inspection market"
            disabled={active || pending}
          >
            {markets.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        ) : (
          <input type="hidden" name="market" value={markets[0]} />
        )}
        <Button type="submit" disabled={pending || active}>
          {pending || active ? (
            <LoaderCircle className="animate-spin" />
          ) : (
            <ScanText />
          )}
          {active || pending
            ? "Inspecting…"
            : hasVersions
              ? "Inspect again"
              : "Inspect page"}
        </Button>
      </div>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

export function Review({
  versionId,
  audit,
  endpoint,
}: {
  versionId: string;
  audit: Pick<
    PageAudit,
    "status" | "excerpt" | "articleStatus" | "articleEvidence"
  >;
  endpoint: string;
}) {
  const [saved, setSaved] = useState(false);
  const [decision, choose] = useState(audit.articleStatus);
  const [invalid, setInvalid] = useState(false);
  const { pending, error, submit } = useSourceAction();
  const exact = decision === "included" || decision === "correction";
  const readable = audit.status === "ready" && !!audit.excerpt;
  const disabled = (status: string) =>
    status === "verified_omission"
      ? audit.articleStatus !== "verified_omission" || audit.status !== "ready"
      : (status === "included" || status === "correction") &&
        !readable &&
        audit.articleStatus !== status;
  return (
    <details className={css.review}>
      <summary>Review article</summary>
      <form
        className={css.controls}
        onSubmit={(event) => {
          event.preventDefault();
          const evidence = String(
            new FormData(event.currentTarget).get("evidence") ?? "",
          ).trim();
          if (
            !evidence ||
            (exact &&
              !(
                audit.articleStatus === decision &&
                audit.articleEvidence.includes(evidence)
              ) &&
              !(readable && audit.excerpt?.includes(evidence)))
          )
            return setInvalid(true);
          setInvalid(false);
          submit(endpoint + "/review", { versionId, decision, evidence }, () =>
            setSaved(true),
          );
        }}
        onChange={() => {
          setSaved(false);
          setInvalid(false);
        }}
      >
        <label>
          Review outcome
          <select
            name="decision"
            value={decision}
            disabled={pending}
            onChange={(event) => {
              const key = event.target.value;
              if (Object.hasOwn(outcomes, key)) choose(key as typeof decision);
            }}
          >
            {Object.entries(outcomes).map(([key, label]) => (
              <option key={key} value={key} disabled={disabled(key)}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Evidence
          <textarea
            key={decision}
            rows={3}
            required
            maxLength={500}
            name="evidence"
            disabled={pending}
            defaultValue={
              decision === audit.articleStatus ? audit.articleEvidence : ""
            }
            placeholder={
              exact
                ? "Copy a passage from this version"
                : "Explain the decision"
            }
          />
        </label>
        <p className={ui.muted}>
          {exact
            ? decision === audit.articleStatus
              ? "Use an exact passage from the inspection evidence or saved excerpt."
              : "Copy an exact passage from the saved excerpt."
            : "An omission can only be verified after a complete read."}
        </p>
        {(invalid || error) && (
          <p role="alert">
            {invalid
              ? exact
                ? "Copy the exact text from the inspected page."
                : "Enter evidence for this decision."
              : error}
          </p>
        )}
        <div className={ui.row}>
          <Button type="submit" disabled={pending || saved}>
            {pending && <LoaderCircle className="animate-spin" />}Save review
          </Button>
          {saved && <span role="status">Review saved.</span>}
        </div>
      </form>
    </details>
  );
}
