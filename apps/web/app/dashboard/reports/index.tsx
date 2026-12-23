import {
  reportQuery,
  resourceId,
  visibilityReport,
  type Project,
  type Workspace,
  type VisibilityReport,
} from "@repo/contracts";
import Link from "next/link";
import { notFound } from "next/navigation";
import { read } from "../api";
import { ReportsLink } from "../../reports/link";
import styles from "../library/library.module.css";
import { portfolio, workspacePath } from "../paths";
import ui from "../workspace.module.css";
import { Evidence } from "./evidence";
import { Filters } from "./filters";
import { ByChannel, Breakdown, Comparison, Measures } from "./metrics";
import css from "./reports.module.css";

const timestamp = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

function Coverage({
  report,
  snapshot,
}: {
  report: VisibilityReport;
  snapshot: string;
}) {
  const { metrics, excluded, excludedCohort, analysisVersions } = report;
  const {
    scheduled,
    eligible,
    collection,
    judgmentCoverage,
    citationCoverage,
  } = metrics;
  const partial =
    eligible < scheduled ||
    citationCoverage.numerator < eligible ||
    judgmentCoverage.numerator < judgmentCoverage.denominator;
  return (
    <section className={styles.card}>
      <div className={ui.row}>
        <h2>Coverage</h2>
        {partial && <span className={styles.warning}>Partial coverage</span>}
      </div>
      <dl className={css.figures}>
        <div>
          <dt>Scheduled checks</dt>
          <dd>{scheduled}</dd>
        </div>
        <div>
          <dt>Observed results</dt>
          <dd>{collection.numerator}</dd>
        </div>
        <div>
          <dt>Eligible answers</dt>
          <dd>{eligible}</dd>
        </div>
        <div>
          <dt>Complete citation data</dt>
          <dd>{citationCoverage.numerator}</dd>
        </div>
      </dl>
      {excludedCohort > 0 && (
        <p>Outside the selected cohort · {excludedCohort}</p>
      )}
      <Breakdown counts={excluded} />
      {scheduled === 0 && <p>No eligible data</p>}
      {scheduled > 0 && (
        <div className={ui.row}>
          <p>
            {analysisVersions.length
              ? "Analysis versions · " +
                analysisVersions.map((n) => "v" + n).join(", ")
              : "No saved analysis"}
          </p>
          <Link
            className={ui.secondary}
            prefetch={false}
            href={snapshot + "&metric=all#records"}
          >
            All observations
          </Link>
        </div>
      )}
    </section>
  );
}

export async function Reports({
  workspace,
  project,
  query,
}: {
  workspace: Workspace;
  project: Project;
  query: Record<string, string | undefined>;
}) {
  const path =
    workspacePath(workspace.id) + "/projects/" + project.id + "/reports";
  const back = portfolio(workspace.id) + "&project=" + project.id;
  const base = back + "&view=reports";
  const params = new URLSearchParams();
  if (query.snapshotId !== undefined) {
    if (!resourceId.safeParse(query.snapshotId).success) notFound();
    params.set("snapshotId", query.snapshotId);
  } else {
    const requested = Object.fromEntries(
      Object.keys(reportQuery.shape)
        .filter((key) => query[key])
        .map((key) => [key, query[key]]),
    );
    const filters = reportQuery.safeParse(requested);
    if (!filters.success)
      return (
        <div className={styles.stack}>
          <h1>Reports</h1>
          <p role="alert">
            Check your filters and time zone. Each date range needs a start and
            end date in order. The previous period must end before the current
            one starts.
          </p>
          <div>
            <Link className={ui.secondary} prefetch={false} href={base}>
              Reset filters
            </Link>
          </div>
        </div>
      );
    for (const [key, value] of Object.entries(filters.data))
      params.set(key, value);
  }
  const report = await read(path + "?" + params, visibilityReport);
  const snapshot = base + "&snapshotId=" + report.snapshotId;
  return (
    <>
      <div className={styles.stack}>
        <div className={ui.row}>
          <h1>Reports</h1>
          <div className="flex flex-wrap gap-2">
            <ReportsLink workspace={workspace.id} project={project.id} />
            <Link className={ui.secondary} prefetch={false} href={snapshot}>
              Snapshot link
            </Link>
          </div>
        </div>
        <p>
          Metrics v{report.filters.version} · Snapshot{" "}
          {timestamp.format(new Date(report.createdAt))} UTC
          {report.freshness &&
            " · Latest observation " +
              timestamp.format(new Date(report.freshness)) +
              " UTC"}
        </p>
        <Filters key={report.snapshotId} report={report} base={base} />
        {query.metric !== undefined && (
          <Evidence
            path={path}
            back={back}
            snapshot={snapshot}
            report={report}
            query={query}
          />
        )}
        <Coverage report={report} snapshot={snapshot} />
        {report.trend && <Comparison trend={report.trend} />}
        <ByChannel groups={report.channels} />
        {report.metrics.scheduled > 0 && (
          <Measures report={report} snapshot={snapshot} />
        )}
      </div>
    </>
  );
}
