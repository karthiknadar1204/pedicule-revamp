import type { PageAudit, SourceCitation, SourcePage } from "@repo/contracts";
import { ArrowLeft, ArrowRight, History } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { ReportSheet } from "@/components/ui/detail-sheet";
import { PagePreview } from "../../dashboard/page-preview";
import { channels } from "../links";
import {
  external,
  latestDecision,
  Observed,
  outcomes,
  Outside,
  type PageVersion,
} from "./common";
import { Inspect, Review } from "./controls";
import ui from "../insights.module.css";
import css from "./sources.module.css";

type Props = {
  page: SourcePage | undefined;
  citations: SourceCitation[];
  back: string;
  href: string;
  endpoint: string;
  versionId: string | undefined;
  canManage: boolean;
};

export function Article({
  page,
  citations,
  back,
  href,
  endpoint,
  versionId,
  canManage,
}: Props) {
  const versions = page?.versions ?? [];
  const selected = versionId
    ? versions.find((v) => v.id === versionId)
    : versions[0];
  const citation = citations[0];
  const title =
    selected?.audit.title ??
    citation?.title ??
    citation?.domain ??
    (page && external(page.url)?.hostname) ??
    "Page details";
  const prompt =
    href.replace("/sources?", "/prompts?") +
    "&origin=sources" +
    (selected ? "&versionId=" + selected.id : "");
  return (
    <ReportSheet
      closeHref={back}
      title={
        <span className="line-clamp-2" title={title}>
          {title}
        </span>
      }
      navigation={
        <Link
          className={buttonVariants({ variant: "ghost", size: "sm" })}
          href={back}
          scroll={false}
          prefetch={false}
        >
          <ArrowLeft />
          Back to sources
        </Link>
      }
    >
      {page ? (
        <PageOverview
          page={page}
          selected={selected}
          citations={citations}
          canManage={canManage}
          endpoint={endpoint}
          href={href}
          versionId={versionId}
        />
      ) : (
        <section className={ui.panel}>
          {citation ? (
            <>
              <Outside href={citation.page} />
              <p className={ui.muted}>
                This URL falls outside the inspection inventory.
              </p>
            </>
          ) : (
            <p>This page is unavailable in the selected report.</p>
          )}
        </section>
      )}
      {(page || citation) && (
        <section id="citing-answers" className={ui.card + " " + css.section}>
          <div className={ui.bar}>
            <h2>Citing answers</h2>
            <span className={ui.tag}>{citations.length}</span>
          </div>
          {!citations.length && (
            <p className={ui.detail}>
              No verified citations for this page in the selected answers.
            </p>
          )}
          {citations.map((c) => (
            <div key={c.observationId} className={ui.detail}>
              <div className={ui.spread}>
                <span className={ui.muted}>
                  {c.assistant} · {channels[c.channel]} · {c.market} ·{" "}
                  <Observed date={c.createdAt} />
                </span>
                <span className={c.mentioned ? ui.tag : ui.loss}>
                  {c.brand} {c.mentioned ? "mentioned" : "missed"}
                </span>
              </div>
              <Link
                className="text-chart-1 hover:underline"
                href={
                  prompt +
                  "&promptIdDetail=" +
                  c.promptId +
                  "&observationId=" +
                  c.observationId
                }
                prefetch={false}
              >
                {c.question} <ArrowRight className="inline-block" size={13} />
              </Link>
              <div className={ui.spread}>
                <span className={ui.muted}>
                  {c.rivals.length
                    ? "Also mentioned " + c.rivals.join(", ")
                    : "No tracked competitors mentioned"}
                </span>
                <Outside href={c.originalUrl} label="Original citation" />
              </div>
            </div>
          ))}
        </section>
      )}
    </ReportSheet>
  );
}

function PageOverview({
  page,
  selected,
  citations,
  canManage,
  endpoint,
  href,
  versionId,
}: Omit<Props, "back" | "page"> & {
  page: SourcePage;
  selected: PageVersion | undefined;
}) {
  const { url, versions, markets } = page;
  const citation = citations[0];
  return (
    <>
      <section className={ui.panel}>
        <div className={ui.spread}>
          <div className={ui.row}>
            <span className={ui.tag}>
              {page.owned ? "Owned" : (page.rival ?? "External")}
            </span>
            {citation && <span className={ui.tag}>{citation.publisher}</span>}
            {!page.owned && (
              <span className={ui.muted}>
                Domain rating {citation?.rating ?? "unavailable"}
              </span>
            )}
          </div>
          {canManage && page.url.length <= 2048 && markets.length > 0 && (
            <Inspect
              url={page.url}
              status={page.status}
              markets={markets}
              endpoint={endpoint}
              hasVersions={versions.length > 0}
              latest={versionId ? href : null}
            />
          )}
        </div>
        <div className={css.summary}>
          <Outside href={url} />
          <p className={ui.muted}>
            Found via {page.origins.join(", ")} · First seen{" "}
            <Observed date={page.firstSeen} /> · {markets.join(", ")}
          </p>
        </div>
        {page.owned && !versionId && (
          <PagePreview scope={href.split("?")[1] ?? ""} url={url} />
        )}
        {page.status === "cancelled" || page.status === "review" ? (
          <p role="alert">
            The latest inspection{" "}
            {page.status === "review" ? "could not finish" : "was canceled"}.
            {versions.length > 0 && " Earlier versions are still available."}
          </p>
        ) : null}
        {selected && (
          <nav className={css.anchors} aria-label="Page sections">
            <a href="#citing-answers">
              {citations.length} citing{" "}
              {citations.length === 1 ? "answer" : "answers"}
            </a>
            {!page.owned && <a href="#article-review">Article review</a>}
            {selected.audit.checks.length > 0 && (
              <a href="#audit-checklist">Audit checklist</a>
            )}
          </nav>
        )}
        <p className={ui.muted}>
          Inspections read the page HTML. Screenshots show verified pages from
          the latest crawl. AI analysis requires separate approval.
        </p>
      </section>
      {versions.length > 0 && (
        <>
          <div className={ui.spread}>
            <h2>Page inspection</h2>
            <details className={css.history}>
              <summary>
                <History className="inline-block" size={14} /> Version history (
                {versions.length})
              </summary>
              {versions.map((v, i) => (
                <Link
                  key={v.id}
                  prefetch={false}
                  scroll={false}
                  href={i === 0 ? href : href + "&versionId=" + v.id}
                  aria-current={v.id === selected?.id ? "page" : undefined}
                >
                  <Observed date={v.observedAt} /> · {v.market} ·{" "}
                  {v.audit.status}
                  {i === 0 ? " · Latest" : ""}
                </Link>
              ))}
            </details>
          </div>
          {selected ? (
            <Inspection
              key={selected.id}
              page={page}
              version={selected}
              endpoint={endpoint}
              canManage={canManage}
            />
          ) : (
            <div className={ui.panel}>
              This version is unavailable.{" "}
              <Link
                className="text-chart-1 hover:underline"
                href={href}
                prefetch={false}
              >
                View latest inspection
              </Link>
            </div>
          )}
        </>
      )}
    </>
  );
}

function Inspection({
  page,
  version,
  canManage,
  endpoint,
}: Pick<Props, "canManage" | "endpoint"> & {
  page: SourcePage;
  version: PageVersion;
}) {
  const { audit, id, observedAt, market } = version;
  const outcome = latestDecision(page, version);
  const reviews = page.reviews.filter((r) => r.versionId === id);
  const latest = page.versions[0];
  return (
    <>
      <section className={ui.panel}>
        <div className={ui.spread}>
          <div className={ui.row}>
            <span className={css.badge} data-state={audit.status}>
              {audit.status}
            </span>
            {audit.httpStatus && (
              <span className={ui.tag}>HTTP {audit.httpStatus}</span>
            )}
            {audit.language && <span className={ui.tag}>{audit.language}</span>}
          </div>
          <span className={ui.muted}>
            {latest?.id === id ? "Latest version" : "Earlier version"} ·{" "}
            {market} · <Observed date={observedAt} />
          </span>
        </div>
        {audit.reason && <p>{audit.reason.replaceAll("_", " ")}</p>}
        {audit.renderingRequired && (
          <p className={ui.loss}>
            This page may require a browser. Request a separate quote for
            rendering.
          </p>
        )}
        {audit.excerpt && (
          <blockquote className={css.passage}>{audit.excerpt}</blockquote>
        )}
        {audit.finalUrl && (
          <p className={ui.muted}>
            Final URL <Outside href={audit.finalUrl} />
          </p>
        )}
        {audit.canonicalUrl && (
          <p className={ui.muted}>
            Canonical URL <Outside href={audit.canonicalUrl} />
          </p>
        )}
        <p className={ui.muted}>{audit.boundary}</p>
        <details className={css.history}>
          <summary>Inspection details</summary>
          <div className={css.summary}>
            <p>
              Requested <Outside href={audit.originalUrl} />
            </p>
            {audit.redirects.map((redirect, index) => (
              <p key={index}>
                {redirect.status} · <Observed date={redirect.observedAt} /> ·{" "}
                <Outside href={redirect.from} /> →{" "}
                <Outside href={redirect.to} />
              </p>
            ))}
            {audit.headings.length > 0 && (
              <p>Headings · {audit.headings.join(" · ")}</p>
            )}
            <p>
              Internal links ({audit.internalLinks.length}) · Sitemap URLs (
              {audit.sitemap.length})
            </p>
            {[...new Set([...audit.internalLinks, ...audit.sitemap])].map(
              (url) => (
                <Outside key={url} href={url} />
              ),
            )}
            {audit.fingerprint && (
              <p className={ui.muted}>
                Content fingerprint · {audit.fingerprint}
              </p>
            )}
            <p className={ui.muted}>Report · {version.snapshotId}</p>
          </div>
        </details>
      </section>
      {!page.owned && (
        <section id="article-review" className={ui.panel}>
          <div className={ui.spread}>
            <h2>Article review</h2>
            <span className={css.badge} data-state={outcome}>
              {outcomes[outcome]}
            </span>
          </div>
          <div className={css.summary}>
            <span className={ui.muted}>
              Automatic check · {outcomes[audit.articleStatus]}
            </span>
            <p>{audit.articleEvidence}</p>
            {audit.paidEvidence && (
              <p>Paid placement evidence · {audit.paidEvidence}</p>
            )}
          </div>
          {reviews.map((r, i) => (
            <div key={i} className={css.summary}>
              <span className={ui.muted}>
                {r.actorName} · <Observed date={r.createdAt} /> ·{" "}
                {outcomes[r.decision]}
              </span>
              <p>{r.evidence}</p>
            </div>
          ))}
          {canManage && (
            <Review
              versionId={version.id}
              audit={{
                status: audit.status,
                excerpt: audit.excerpt,
                articleStatus: audit.articleStatus,
                articleEvidence: audit.articleEvidence,
              }}
              endpoint={endpoint}
            />
          )}
        </section>
      )}
      {!!audit.checks.length && <Checklist audit={audit} />}
    </>
  );
}

const priority = { fail: 0, unknown: 1, pass: 2 };

function Checklist({ audit }: { audit: PageAudit }) {
  const checks = [...audit.checks].sort(
    (a, b) => priority[a.state] - priority[b.state],
  );
  const passed = checks.filter((c) => c.state === "pass").length;
  const applicable = checks.filter((c) => c.state !== "unknown").length;
  return (
    <section id="audit-checklist" className={ui.card + " " + css.section}>
      <div className={ui.bar}>
        <h2>Audit checklist</h2>
        <span className={ui.muted}>
          {audit.score === null
            ? "No checklist score available"
            : audit.score +
              "% · " +
              passed +
              " of " +
              applicable +
              " checks passed"}{" "}
          · Unknown checks excluded
        </span>
      </div>
      {checks.map((c) => (
        <div key={c.key} className={ui.detail}>
          <div className={ui.row}>
            <span className={css.badge} data-state={c.state}>
              {c.state}
            </span>
            <strong>{c.label}</strong>
          </div>
          <span className={ui.muted}>{c.evidence}</span>
        </div>
      ))}
    </section>
  );
}
