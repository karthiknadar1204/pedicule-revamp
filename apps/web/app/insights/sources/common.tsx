import type { PageAudit, SourcePage } from "@repo/contracts";
import { ArrowUpRight } from "lucide-react";
import { time } from "../../dashboard/providers/format";
import css from "./sources.module.css";

export const outcomes = {
  included: "Brand included",
  correction: "Correction needed",
  verified_omission: "Verified omission",
  outside_scope: "Outside scope",
  unknown: "Unknown",
} satisfies Record<PageAudit["articleStatus"], string>;

export type PageVersion = SourcePage["versions"][number];

export function latestDecision(page: SourcePage, version: PageVersion) {
  return (
    page.reviews.find((r) => r.versionId === version.id)?.decision ??
    version.audit.articleStatus
  );
}

export const inspectionActive = (status: SourcePage["status"]) =>
  status === "running" || status === "queued";

export function PageState({ page }: { page: SourcePage }) {
  if (inspectionActive(page.status))
    return <span className={css.badge}>Inspecting…</span>;
  if (page.status === "review" || page.status === "cancelled")
    return (
      <span className={css.badge}>
        {page.status === "review" ? "Inspection failed" : "Canceled"}
      </span>
    );
  const current = page.versions[0];
  if (!current) return <span className={css.dim}>Not inspected</span>;
  const { audit } = current;
  const outcome = latestDecision(page, current);
  if (!page.owned)
    return (
      <span className={css.badge} data-state={outcome}>
        {outcomes[outcome]}
      </span>
    );
  if (audit.status !== "ready")
    return (
      <span className={css.badge} data-state={audit.status}>
        {audit.status}
      </span>
    );
  return (
    <span className={css.badge}>
      {audit.score === null ? "Inspected" : audit.score + "% passed"}
    </span>
  );
}

export function external(url: string) {
  const parsed = URL.parse(url);
  return parsed &&
    ["https:", "http:"].includes(parsed.protocol) &&
    !parsed.username &&
    !parsed.password
    ? parsed
    : null;
}

export function Outside({ href, label }: { href: string; label?: string }) {
  if (!external(href)) return <span className={css.dim}>{href}</span>;
  return (
    <a
      className={css.outside}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={href}
    >
      {label ?? href} <ArrowUpRight aria-hidden size={13} />
    </a>
  );
}

export function Observed({ date }: { date: string }) {
  return <time dateTime={date}>{time(date)}</time>;
}
