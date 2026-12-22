import {
  evidenceQuery,
  reportEvidence,
  type ReportRecord,
  type VisibilityReport,
} from "@repo/contracts";
import Link from "next/link";
import { notFound } from "next/navigation";
import { read } from "../api";
import styles from "../library/library.module.css";
import ui from "../workspace.module.css";
import { channels, metricNames } from "./metrics";
import css from "./reports.module.css";

function Result({ row }: { row: ReportRecord }) {
  if (!row.answered)
    return <span>{(row.excluded ?? row.outcome).replaceAll("_", " ")}</span>;
  const state = [
    row.mentions + (row.mentions === 1 ? " mention" : " mentions"),
    row.occurrences +
      (row.occurrences === 1 ? " tracked occurrence" : " tracked occurrences"),
    row.rank !== null && "Rank " + row.rank,
    row.recommended === true && "Recommended",
    row.recommended === false && "Not recommended",
    row.mentions > 0 && row.recommended === null && "Recommendation unknown",
    row.mentions > 0 && "Tone · " + row.tone,
    !row.citations && "Citation data unavailable",
    row.citations && (row.owned ? "Owned page cited" : "No owned citation"),
    row.citations && row.exact && "Exact target cited",
  ];
  return <span>{state.filter(Boolean).join(" · ")}</span>;
}

export async function Evidence({
  path,
  back,
  snapshot,
  report,
  query,
}: {
  path: string;
  back: string;
  snapshot: string;
  report: VisibilityReport;
  query: Record<string, string | undefined>;
}) {
  const parsed = evidenceQuery.safeParse({
    metric: query.metric === "all" ? undefined : query.metric,
    period: query.period,
    offset: query.offset,
  });
  if (!parsed.success) notFound();
  const { metric, period, offset } = parsed.data;
  if (period === "previous" && !report.trend) notFound();
  const limit = 50;
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset ?? 0),
  });
  if (metric) params.set("metric", metric);
  if (period) params.set("period", period);
  const data = await read(
    path + "/" + report.snapshotId + "/evidence?" + params,
    reportEvidence,
  );
  const last = data.offset + data.rows.length;
  const base = snapshot + "&metric=" + (metric ?? "all");
  const page = (n: number) =>
    base + "&period=" + (period ?? "current") + "&offset=" + n + "#records";
  return (
    <section className={styles.card + " " + css.records} id="records">
      <div className={ui.row}>
        <h2>
          {metric ? metricNames[metric] + " evidence" : "All observations"}
        </h2>
        <Link className={ui.secondary} prefetch={false} href={snapshot}>
          Back to report
        </Link>
      </div>
      {report.trend && (
        <div className={ui.buttons}>
          <span>
            {period === "previous" ? "Previous period" : "Current period"}
          </span>
          <Link
            className={ui.secondary}
            prefetch={false}
            href={
              base +
              "&period=" +
              (period === "previous" ? "current" : "previous") +
              "#records"
            }
          >
            {period === "previous"
              ? "Show current period"
              : "Show previous period"}
          </Link>
        </div>
      )}
      {data.rows.length ? (
        <>
          <p>
            Observations {data.offset + 1}–{last} of {data.total} ·{" "}
            {report.filters.timeZone}
          </p>
          <ul className={styles.questions}>
            {data.rows.map((row) => {
              const revision = row.analysisRevision;
              const url =
                back +
                "&view=checks&check=" +
                row.checkId +
                (revision === null
                  ? "#observation"
                  : "&revision=" + revision + "#answer");
              return (
                <li key={row.observationId} className={styles.record}>
                  <div className={styles.info}>
                    <Link href={url} className={css.record} prefetch={false}>
                      {row.question}
                    </Link>
                    <span>
                      {row.day} · {row.assistant} · {channels[row.channel]} ·{" "}
                      {row.market} · Repeat {row.repeat}
                    </span>
                    <Result row={row} />
                    <details>
                      <summary>
                        Observation details
                        {revision !== null ? " · Analysis v" + revision : ""}
                      </summary>
                      <div>
                        <p>Observation ID · {row.observationId}</p>
                        {row.answerId && <p>Answer ID · {row.answerId}</p>}
                        <p>
                          Question v{row.revision} · {row.language} ·{" "}
                          {row.supplier} · {row.model} · Search{" "}
                          {row.search ? "on" : "off"}
                        </p>
                        <p>Company · {row.company}</p>
                        {row.rivals.length > 0 && (
                          <p>Competitors · {row.rivals.join(", ")}</p>
                        )}
                        {row.targetUrl && <p>Target page · {row.targetUrl}</p>}
                      </div>
                    </details>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <p>No eligible data</p>
      )}
      {(data.offset > 0 || last < data.total) && (
        <div className={ui.buttons}>
          {data.offset > 0 && (
            <Link
              className={ui.secondary}
              prefetch={false}
              href={page(Math.max(0, data.offset - limit))}
            >
              Previous observations
            </Link>
          )}
          {last < data.total && (
            <Link className={ui.secondary} prefetch={false} href={page(last)}>
              Next observations
            </Link>
          )}
        </div>
      )}
    </section>
  );
}
