import {
  googleTraffic,
  type GoogleTraffic,
  type VisibilityReport,
} from "@repo/contracts";
import { Activity, ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import { read } from "../../dashboard/api";
import {
  importing,
  propertyName,
  serviceNames,
  SyncDetails,
  SyncStatus,
} from "../../dashboard/google/status";
import { percent, periodName } from "../links";
import { Refresh } from "./controls";
import { Outside } from "./common";
import ui from "../insights.module.css";
import css from "./traffic.module.css";

const counts = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
const count = (value: number | null) =>
  value === null ? "—" : counts.format(value);
const searchColumns = ["Clicks", "Impressions", "CTR", "Avg. position"];
const analyticsColumns = ["Sessions", "Key events", "Signups", "Purchases"];
type Page = GoogleTraffic["pages"][number];

function searchMetrics({
  clicks,
  impressions,
  ctr,
  position,
}: Pick<Page, "clicks" | "impressions" | "ctr" | "position">) {
  return [count(clicks), count(impressions), percent(ctr), count(position)];
}

function analyticsMetrics({
  sessions,
  keyEvents,
  signups,
  purchases,
}: Pick<Page, "sessions" | "keyEvents" | "signups" | "purchases">) {
  return [sessions, keyEvents, signups, purchases].map(count);
}

function Overview({ data }: { data: GoogleTraffic }) {
  return (
    <div className={ui.grid}>
      {data.links.map((link) => {
        const search = link.property.service === "search";
        const columns = search ? searchColumns : analyticsColumns;
        const values = search
          ? data.search && searchMetrics(data.search)
          : data.analytics && analyticsMetrics(data.analytics);
        const outside =
          link.from && link.to && (link.from > data.to || link.to < data.from);
        const partial =
          link.from && link.to && (link.from > data.from || link.to < data.to);
        return (
          <section className={ui.panel} key={link.id}>
            <div className={ui.spread}>
              <h2>{serviceNames[link.property.service]}</h2>
              <SyncStatus link={link} />
            </div>
            {values ? (
              <dl className="grid grid-cols-2 gap-4 min-[1130px]:grid-cols-4">
                {columns.map((name, index) => (
                  <div key={name}>
                    <dt className={ui.muted}>{name}</dt>
                    <dd className="text-[22px] font-medium tracking-tight">
                      {values[index]}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className={ui.muted}>
                {importing(link)
                  ? "Waiting for the first import."
                  : "No data available for these dates."}
              </p>
            )}
            <div className="grid gap-1 border-t pt-3 text-[13px]">
              <p>{propertyName(link.property)}</p>
              <SyncDetails link={link} />
              {partial && (
                <p className="text-chart-4">
                  {outside
                    ? "Choose dates within the imported period."
                    : "Imported dates cover only part of the selected period."}
                </p>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function Table({
  title,
  description,
  label,
  columns,
  rows,
  children,
}: {
  title: string;
  description: string;
  label: string;
  columns: string[];
  rows: { key: string; name: ReactNode; values: string[] }[];
  children?: ReactNode;
}) {
  return (
    <section className={ui.card + " " + css.report}>
      <div className="grid gap-1 px-5 py-4">
        <h2>{title}</h2>
        <p className={ui.muted}>{description}</p>
      </div>
      {rows.length ? (
        <div className={css.scroll}>
          <table className={ui.table + " " + css.table} aria-label={title}>
            <thead>
              <tr>
                <th scope="col">{label}</th>
                {columns.map((column) => (
                  <th scope="col" key={column}>
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  <th scope="row">{row.name}</th>
                  {row.values.map((value, index) => (
                    <td key={columns[index]} data-label={columns[index]}>
                      {value}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className={ui.detail}>No results for these dates.</p>
      )}
      {children}
    </section>
  );
}

export async function Traffic({
  path,
  report,
  settings,
  base,
  batch,
}: {
  path: string;
  report: VisibilityReport;
  settings: string | null;
  base: string;
  batch: string | undefined;
}) {
  const { from, to, timeZone } = report.filters;
  const params = new URLSearchParams({
    from,
    to,
    snapshotId: report.snapshotId,
  });
  const data = await read(path + "/traffic?" + params, googleTraffic);
  if (!data.links.length)
    return (
      <section className={ui.start}>
        <Activity size={27} aria-hidden />
        <h2>Compare AI citations with website traffic</h2>
        <p>
          Search Console shows clicks from Google Search. Google Analytics 4
          shows where visitors came from and what they did next.
        </p>
        {settings ? (
          <Link href={settings} prefetch={false} className={buttonVariants()}>
            Connect Google <ArrowRight />
          </Link>
        ) : (
          <p>Ask a project administrator to link a Google property.</p>
        )}
      </section>
    );
  const pageSize = 25;
  const maxPage = Math.ceil(data.pages.length / pageSize);
  const page = Math.max(
    1,
    Math.min(maxPage, Number.parseInt(batch ?? "1", 10) || 1),
  );
  const start = (page - 1) * pageSize;
  const rows = data.pages.slice(start, start + pageSize);
  const hasSearch = data.links.some((l) => l.property.service === "search");
  const hasAnalytics = data.links.some(
    (l) => l.property.service === "analytics",
  );
  return (
    <>
      <Refresh active={data.links.some(importing)} />
      <div className={ui.spread}>
        <p className={ui.muted}>
          AI citations · {periodName(from, to)} · {timeZone}
        </p>
        {settings && (
          <Link href={settings} prefetch={false}>
            Manage connections <ArrowRight size={13} />
          </Link>
        )}
      </div>
      <Overview data={data} />
      {data.links.some((link) => link.property.timeZone !== timeZone) && (
        <p className={ui.muted}>
          Each property uses its own reporting time zone. The same calendar
          dates can cover different hours.
        </p>
      )}
      {data.truncated && (
        <p className={ui.loss}>
          Showing a limited set of rows. Narrow the date range for more detail.
        </p>
      )}
      <Table
        title="Page performance"
        description="Question filters apply only to AI citations. Google reports cover the linked properties. A citation alone cannot explain a visit. A dash means data is unavailable."
        label="Page"
        columns={[
          "AI citations",
          ...(hasSearch ? searchColumns : []),
          ...(hasAnalytics ? analyticsColumns : []),
        ]}
        rows={rows.map((row) => ({
          key: row.page,
          name: (
            <Outside
              href={row.page}
              label={row.page.replace(/^https?:\/\//, "")}
            />
          ),
          values: [
            count(row.citations),
            ...(hasSearch ? searchMetrics(row) : []),
            ...(hasAnalytics ? analyticsMetrics(row) : []),
          ],
        }))}
      >
        {maxPage > 1 && (
          <div className={ui.bar}>
            <p className={ui.muted}>
              {start + 1}–{start + rows.length} of {data.pages.length}
            </p>
            <div className={ui.row}>
              {page > 1 && (
                <Link
                  prefetch={false}
                  className={ui.button}
                  href={base + "&batch=" + (page - 1)}
                >
                  <ChevronLeft size={14} /> Previous
                </Link>
              )}
              {page < maxPage && (
                <Link
                  prefetch={false}
                  className={ui.button}
                  href={base + "&batch=" + (page + 1)}
                >
                  Next <ChevronRight size={14} />
                </Link>
              )}
            </div>
          </div>
        )}
      </Table>
      {hasAnalytics && (
        <Table
          title="Session sources"
          description="GA4 uses the selected web stream and its configured hostname when available. Signups and purchases count sign_up and purchase events separately. Some may also count as key events."
          label="Source"
          columns={analyticsColumns}
          rows={data.sources.map((row) => ({
            key: row.source,
            name: row.source || "Unattributed",
            values: analyticsMetrics(row),
          }))}
        />
      )}
      {hasSearch && (
        <Table
          title="Search queries"
          description="Search Console omits anonymized queries. These rows may add up to less than the property totals."
          label="Query"
          columns={searchColumns}
          rows={data.queries.map((row) => ({
            key: row.query,
            name: row.query,
            values: searchMetrics(row),
          }))}
        />
      )}
    </>
  );
}
