import {
  sourceInvestigation,
  sourceGroups,
  sourceFilters,
  publisher,
  sourceCsv,
  encodeSourceCsv,
  type SourcePage,
  type SourceGroup,
  type VisibilityReport,
} from "@repo/contracts";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import Link from "next/link";
import { read } from "../../dashboard/api";
import { carry, percent, type Query } from "../links";
import { Traffic } from "./traffic";
import { Article } from "./article";
import { Compare } from "./compare";
import { inspectionActive, PageState } from "./common";
import { Export, Refresh, SearchSources } from "./controls";
import ui from "../insights.module.css";
import css from "./sources.module.css";

type Props = {
  path: string;
  report: VisibilityReport;
  query: Query;
  base: string;
  live: string;
  canManage: boolean;
  canExport: boolean;
  googleSettings: string | null;
  collectorSettings: string | null;
};

const views = {
  domains: "Domains",
  pages: "Pages",
  owned: "Owned pages",
  opportunities: "Opportunities",
  compare: "Compare",
  traffic: "Traffic",
};
const headings = {
  domains: "Cited domains",
  pages: "Cited pages",
  owned: "Owned pages",
  opportunities: "Opportunities",
};
const keys = Object.keys(sourceFilters.shape);
const pageSize = 25;

export async function Sources({
  path,
  report,
  query,
  base,
  live,
  canManage,
  canExport,
  googleSettings,
  collectorSettings,
}: Props) {
  const filters = sourceFilters.parse(query);
  const view = filters.view ?? "domains";
  const home = query.snapshotId ? base : live;
  const tabs = (
    <nav className={css.tabs} aria-label="Source views">
      {Object.entries(views).map(([key, title]) => (
        <Link
          prefetch={false}
          aria-current={key === view ? "page" : undefined}
          href={home + "&view=" + key}
          key={key}
        >
          {title}
        </Link>
      ))}
    </nav>
  );
  if (view === "traffic")
    return (
      <>
        {tabs}
        <Traffic
          path={path}
          report={report}
          settings={googleSettings}
          collector={collectorSettings}
          base={home + "&view=traffic"}
          batch={query.batch}
        />
      </>
    );
  const endpoint = path + "/reports/" + report.snapshotId + "/sources";
  const data = await read(endpoint, sourceInvestigation);
  const {
    inventory,
    report: { citations },
  } = data;
  const list = carry(home, query, keys);
  const frozen = carry(base, query, [...keys, "batch"]);
  const openPage = (url: string) =>
    frozen + "&article=" + encodeURIComponent(url);
  const active = inventory.some((p) => inspectionActive(p.status));
  let article = null;
  if (query.article) {
    const page = inventory.find((p) => p.url === query.article);
    const evidence =
      sourceGroups(
        citations.filter((c) => c.page === query.article),
        {
          ...filters,
          view: view === "opportunities" ? view : "pages",
          q: view === "owned" ? undefined : filters.q,
        },
      )[0]?.citations ?? [];
    article = (
      <Article
        page={page}
        citations={evidence}
        back={frozen}
        href={openPage(query.article)}
        endpoint={endpoint}
        versionId={query.versionId}
        canManage={canManage}
      />
    );
  }
  if (view === "compare")
    return (
      <>
        <Refresh active={active} />
        {tabs}
        <Compare inventory={inventory} base={frozen} />
        {article}
      </>
    );
  const owned = view === "owned";
  const groups = sourceGroups(citations, owned ? { view: "owned" } : filters);
  const pages = new Map(inventory.map((p) => [p.url, p]));
  const rows = new Map(groups.map((group) => [group.key, group]));
  const term = filters.q?.toLowerCase();
  const sites = owned
    ? inventory.filter(
        (page) =>
          page.owned &&
          (!term ||
            [
              page.url,
              page.versions[0]?.audit.title,
              rows.get(page.url)?.title,
              ...page.origins,
            ].some((value) => value?.toLowerCase().includes(term))),
      )
    : [];
  const total = owned ? sites.length : groups.length;
  const pageCount = Math.ceil(total / pageSize);
  const batch = Math.max(
    1,
    Math.min(Number.parseInt(query.batch ?? "1", 10) || 1, pageCount),
  );
  const start = (batch - 1) * pageSize;
  const end = Math.min(start + pageSize, total);
  const rivals = [...new Set(citations.flatMap((row) => row.rivals))].sort();
  const filtered = keys.some((k) => k !== "view" && query[k]);
  const domains = view === "domains";
  const opportunities = view === "opportunities";
  const toDomain = (domain: string) =>
    carry(base, { ...query, view: "pages", domain }, keys);
  const description = owned
    ? data.boundary
    : opportunities
      ? "These external pages appeared in answers that missed " +
        data.company +
        ". Inspect a page to check what the article says."
      : "Each answer counts once per " +
        (domains ? "domain" : "page") +
        ". Brand presence measures how often those answers mention " +
        data.company +
        ".";
  return (
    <>
      <Refresh active={active} />
      <div className={ui.spread}>
        {tabs}
        {canExport && total > 0 && (
          <Export
            view={view}
            csv={owned ? inventoryCsv(sites, rows) : sourceCsv(groups)}
          />
        )}
      </div>
      <section className={ui.card + " " + css.report}>
        <div className={css.heading}>
          <div className={ui.spread}>
            <div className={ui.row}>
              <h2>{headings[view]}</h2>
              <span className={ui.tag}>{total}</span>
              {filters.domain && (
                <Link
                  prefetch={false}
                  className={ui.tag}
                  aria-label={"Remove domain filter " + filters.domain}
                  href={carry(
                    home,
                    query,
                    keys.filter((key) => key !== "domain"),
                  )}
                >
                  {filters.domain} <X size={12} />
                </Link>
              )}
            </div>
            {filtered && (
              <Link prefetch={false} href={home + "&view=" + view}>
                Clear filters
              </Link>
            )}
          </div>
          <p className={ui.muted}>{description}</p>
          <SearchSources
            key={list}
            base={home}
            filters={filters}
            rivals={rivals}
            publishers={publisher.options}
          />
        </div>
        {!total ? (
          <div className={ui.detail}>
            {filtered
              ? "No results match these filters."
              : owned
                ? "No owned URLs have been discovered yet."
                : opportunities
                  ? "No external pages appeared in answers that missed the brand."
                  : "No verified citations for these answers."}
          </div>
        ) : owned ? (
          <table
            className={ui.table + " " + css.results}
            aria-label="Owned pages"
          >
            <thead>
              <tr>
                <th>Page</th>
                <th>Discovered via</th>
                <th>First seen</th>
                <th>Answers</th>
                <th>Inspection</th>
              </tr>
            </thead>
            <tbody>
              {sites.slice(start, end).map((page) => {
                const group = rows.get(page.url);
                return (
                  <tr key={page.url}>
                    <th scope="row">
                      <PageLink
                        url={page.url}
                        href={openPage(page.url)}
                        title={page.versions[0]?.audit.title ?? group?.title}
                      />
                    </th>
                    <td data-label="Discovered via">
                      {page.origins.join(", ")}
                    </td>
                    <td data-label="First seen">
                      {page.firstSeen.slice(0, 10)}
                    </td>
                    <td data-label="Answers">{group?.answers ?? 0}</td>
                    <td data-label="Inspection">
                      <PageState page={page} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <table
            className={ui.table + " " + css.results}
            aria-label={headings[view]}
          >
            <thead>
              <tr>
                <th>{domains ? "Domain" : "Page"}</th>
                <th>{domains ? "Pages" : "Inspection"}</th>
                <th>{opportunities ? "Missed answers" : "Answers"}</th>
                <th>Questions</th>
                <th>{opportunities ? "Competitors" : "Brand presence"}</th>
                <th>Last cited</th>
              </tr>
            </thead>
            <tbody>
              {groups.slice(start, end).map((row) => {
                const page = row.page ? pages.get(row.page) : null;
                const presence = percent(row.mentioned / row.answers);
                return (
                  <tr key={row.key}>
                    <th scope="row">
                      {row.page ? (
                        <PageLink
                          url={row.page}
                          title={row.title}
                          href={openPage(row.page)}
                        />
                      ) : (
                        <Link
                          className={css.title}
                          prefetch={false}
                          href={toDomain(row.domain)}
                        >
                          {row.domain} <ChevronRight size={13} />
                        </Link>
                      )}
                      <small>
                        {row.owned ? "Owned" : "External"} · {row.publisher}
                      </small>
                    </th>
                    <td data-label={domains ? "Pages" : "Inspection"}>
                      {domains ? (
                        row.pages
                      ) : page ? (
                        <PageState page={page} />
                      ) : (
                        "Unavailable"
                      )}
                    </td>
                    <td
                      data-label={opportunities ? "Missed answers" : "Answers"}
                    >
                      {row.answers}
                    </td>
                    <td
                      data-label="Questions"
                      title={[
                        row.assistants.join(", "),
                        row.markets.join(", "),
                        ...row.rivals,
                      ].join(" · ")}
                    >
                      {row.questions}
                    </td>
                    <td
                      data-label={
                        opportunities ? "Competitors" : "Brand presence"
                      }
                    >
                      {opportunities ? (
                        row.rivals.join(", ") || "—"
                      ) : (
                        <div
                          className={ui.rate}
                          title={
                            row.mentioned + " of " + row.answers + " answers"
                          }
                        >
                          <div className={ui.track}>
                            <span
                              style={{
                                width:
                                  (row.mentioned / row.answers) * 100 + "%",
                              }}
                            />
                          </div>
                          {presence}
                        </div>
                      )}
                    </td>
                    <td data-label="Last cited" className={css.dim}>
                      {row.lastSeen}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {pageCount > 1 && (
          <div className={ui.bar}>
            <span className={ui.muted}>
              {start + 1}–{end} of {total}
            </span>
            <div className={ui.row}>
              {batch > 1 && (
                <Link
                  className={ui.button}
                  prefetch={false}
                  href={list + "&batch=" + (batch - 1)}
                >
                  <ChevronLeft size={14} />
                  Previous
                </Link>
              )}
              {batch < pageCount && (
                <Link
                  className={ui.button}
                  prefetch={false}
                  href={list + "&batch=" + (batch + 1)}
                >
                  Next
                  <ChevronRight size={14} />
                </Link>
              )}
            </div>
          </div>
        )}
      </section>
      {article}
    </>
  );
}

function PageLink({
  url,
  href,
  title,
}: {
  url: string;
  href: string;
  title: string | null | undefined;
}) {
  const short = url.replace(/^https?:\/\//, "");
  return (
    <Link
      className={css.title}
      prefetch={false}
      scroll={false}
      href={href}
      title={url}
      aria-haspopup="dialog"
    >
      {title || short}
      {title && <small>{short}</small>}
    </Link>
  );
}

function inventoryCsv(sites: SourcePage[], rows: Map<string, SourceGroup>) {
  return encodeSourceCsv([
    [
      "URL",
      "Title",
      "Discovered via",
      "First seen",
      "Answers",
      "Inspection",
      "Last inspected",
      "Checklist score",
    ],
    ...sites.map((page) => {
      const group = rows.get(page.url);
      const version = page.versions[0];
      return [
        page.url,
        version?.audit.title ?? group?.title ?? null,
        page.origins.join(" | "),
        page.firstSeen,
        group?.answers ?? 0,
        version?.audit.status ?? page.status,
        version?.observedAt ?? null,
        version?.audit.score ?? null,
      ];
    }),
  ]);
}
