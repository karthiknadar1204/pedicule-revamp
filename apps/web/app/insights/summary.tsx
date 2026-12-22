import {
  rateMetric,
  type Metric,
  type MetricName,
  type ReportRecord,
  type Trend,
  type VisibilityReport,
} from "@repo/contracts";
import Link from "next/link";
import { Icon } from "./glyph";
import { channels, percent, periodName } from "./links";
import ui from "./insights.module.css";

const measures = {
  mentionRate: "Brand mention rate",
  recommendationAmongAnswers: "Recommended",
  ownedPage: "Owned citations",
  averageRank: "Average rank",
};
const tones = ["positive", "neutral", "mixed", "negative"] as const;

export function AnswerFacts({ row }: { row: ReportRecord }) {
  if (!row.answered) return null;
  const recommendation =
    row.recommended === null
      ? "No clear recommendation"
      : row.recommended
        ? "Recommended"
        : "Not recommended";
  const citation = row.citations
    ? row.owned
      ? "Owned page cited"
      : "No owned citation"
    : row.channel === "api" && !row.search
      ? "Search off"
      : "Citation data incomplete";
  return (
    <div className={ui.row}>
      {row.rank !== null && <span>Rank {row.rank}</span>}
      {row.mentions > 0 &&
        (row.recommended === null && row.tone === "unknown" ? (
          <span>Recommendation and tone unassessed</span>
        ) : (
          <>
            <span>{recommendation}</span>
            <span>Tone · {row.tone}</span>
          </>
        ))}
      <span>{citation}</span>
      {row.exact && <span>Exact target cited</span>}
    </div>
  );
}

export function defaultResult(metric: MetricName) {
  if (metric === "mentionRate") return "mentioned";
  if (metric === "collection" || !rateMetric.safeParse(metric).success)
    return "all";
  return "matched";
}

export function evidenceLink(scope: string, metric: MetricName) {
  return scope + "&metric=" + metric + "&result=" + defaultResult(metric);
}

export function Change({ trend }: { trend: Trend }) {
  if (trend.insufficient || trend.changePoints === null)
    return <span className={ui.muted}>Too few matches</span>;
  const n = trend.changePoints;
  return (
    <span className={n < 0 ? ui.loss : ui.tag}>
      {n > 0 ? "+" : ""}
      {n.toLocaleString("en", { maximumFractionDigits: 1 })} pp
    </span>
  );
}

export function Rate({ metric }: { metric: Metric }) {
  return (
    <span className={ui.rate}>
      <span className={ui.track} aria-hidden="true">
        <span style={{ width: (metric.value ?? 0) * 100 + "%" }} />
      </span>
      <strong>{percent(metric.value)}</strong>
    </span>
  );
}

function tileReading(
  key: keyof typeof measures,
  metrics: VisibilityReport["metrics"],
) {
  const { numerator, denominator, value } = metrics[key];
  if (key === "averageRank")
    return {
      value: value?.toFixed(1) ?? "—",
      note: denominator ? denominator + " ranked" : "No ranked mentions",
    };
  if (!denominator)
    return {
      value: "—",
      note: key === "ownedPage" ? "No citation data" : "No eligible data",
    };
  const coverage = metrics.judgmentCoverage;
  const partial =
    key === "recommendationAmongAnswers" &&
    coverage.numerator < coverage.denominator;
  if (partial && !coverage.numerator)
    return {
      value: "—",
      note: metrics.judgedTone ? "No clear advice" : "Not assessed",
    };
  return {
    value: percent(value),
    note: numerator + " / " + denominator + (partial ? " · Partial" : ""),
  };
}

export function Summary({
  report,
  base,
  full,
}: {
  report: VisibilityReport;
  base: string;
  full: boolean;
}) {
  const { previousFrom, previousTo } = report.filters;
  return (
    <>
      {!report.channels.length && (
        <div className={ui.panel}>
          <h2>No checks in this view</h2>
          <p className={ui.muted}>
            Try another date range or select all questions in Filters.
          </p>
        </div>
      )}
      {report.channels.map(({ channel, metrics: m, trend }) => {
        const scope = base + "&groupChannel=" + channel;
        const href = (metric: MetricName) => {
          if (metric === "mentionRate" && !m.mentionRate.numerator)
            return scope + "&metric=mentionRate&result=eligible";
          if (
            (metric === "ownedPage" ||
              metric === "recommendationAmongAnswers") &&
            !m[metric].numerator
          )
            return scope + "&metric=" + metric + "&result=all";
          return evidenceLink(scope, metric);
        };
        return (
          <section
            aria-label={channels[channel]}
            className={ui.card}
            key={channel}
          >
            <div className={ui.bar}>
              <h2>{channels[channel]}</h2>
              <Link
                prefetch={false}
                className={ui.muted}
                href={href("collection")}
              >
                {m.eligible} eligible · {m.scheduled}{" "}
                {m.scheduled === 1 ? "check" : "checks"} <Icon name="arrow" />
              </Link>
            </div>
            <div className={ui.tiles}>
              {(Object.keys(measures) as (keyof typeof measures)[]).map(
                (key) => {
                  const reading = tileReading(key, m);
                  const description = channel + "-" + key;
                  return (
                    <Link
                      key={key}
                      aria-label={measures[key]}
                      aria-describedby={description}
                      className={ui.tile}
                      prefetch={false}
                      href={href(key)}
                    >
                      <span>
                        {measures[key]} <Icon name="up" />
                      </span>
                      <strong>{reading.value}</strong>
                      <small id={description}>{reading.note}</small>
                    </Link>
                  );
                },
              )}
            </div>
            {trend &&
              previousFrom &&
              previousTo &&
              (full || !trend.insufficient) && (
                <div className={ui.detail}>
                  <div className={ui.row}>
                    <Change trend={trend} />
                    <strong>
                      Mentions vs. {periodName(previousFrom, previousTo)}
                    </strong>
                  </div>
                  <p className={ui.muted}>
                    {trend.insufficient
                      ? "At least 5 matched questions needed"
                      : "Matched rate " +
                        percent(trend.previous) +
                        " → " +
                        percent(trend.current)}{" "}
                    · {trend.matchedQuestions} matched · {trend.excludedCurrent}{" "}
                    current and {trend.excludedPrevious} previous checks
                    excluded
                  </p>
                </div>
              )}
            {full && (
              <div className={ui.detail}>
                <div className={ui.row}>
                  <strong>Sentiment</strong>
                  {m.judgedTone === 0 ? (
                    <span className={ui.muted}>
                      {m.mentionRate.numerator
                        ? "Not assessed"
                        : "No brand mentions"}
                    </span>
                  ) : (
                    tones.map((t) => (
                      <Link
                        prefetch={false}
                        key={t}
                        className={ui.tone}
                        href={href(t)}
                      >
                        {t} · {m[t].numerator}
                      </Link>
                    ))
                  )}
                  {m.judgedTone > 0 && (
                    <span className={ui.muted}>{m.judgedTone} classified</span>
                  )}
                </div>
                <p className={ui.muted}>
                  Complete citation data for {m.citationCoverage.numerator} of{" "}
                  {m.eligible} {m.eligible === 1 ? "answer" : "answers"} · Clear
                  advice for or against the brand in{" "}
                  {m.judgmentCoverage.numerator} of{" "}
                  {m.judgmentCoverage.denominator}{" "}
                  {m.judgmentCoverage.denominator === 1
                    ? "mention"
                    : "mentions"}
                </p>
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}
