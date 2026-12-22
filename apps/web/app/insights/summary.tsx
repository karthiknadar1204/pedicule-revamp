import type { Metric, Trend, VisibilityReport } from "@repo/contracts";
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
        const href = (metric: string) =>
          scope +
          "&metric=" +
          metric +
          (metric === "mentionRate" ? "&result=mentioned" : "");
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
                {m.eligible} eligible · {m.scheduled} checks{" "}
                <Icon name="arrow" />
              </Link>
            </div>
            <div className={ui.tiles}>
              {(Object.keys(measures) as (keyof typeof measures)[]).map(
                (key) => {
                  const { numerator, denominator, value } = m[key];
                  const rank = key === "averageRank";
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
                      <strong>
                        {rank ? (value?.toFixed(1) ?? "—") : percent(value)}
                      </strong>
                      <small id={description}>
                        {!denominator
                          ? "No eligible data"
                          : rank
                            ? denominator + " ranked"
                            : numerator + " / " + denominator}
                        {key === "recommendationAmongAnswers" &&
                          m.judgmentCoverage.denominator >
                            m.judgmentCoverage.numerator &&
                          " · Partial"}
                      </small>
                    </Link>
                  );
                },
              )}
            </div>
            {trend && previousFrom && previousTo && (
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
                  current and {trend.excludedPrevious} previous checks excluded
                </p>
              </div>
            )}
            {full && (
              <div className={ui.detail}>
                <div className={ui.row}>
                  <strong>Sentiment</strong>
                  {tones.map((t) => (
                    <Link
                      prefetch={false}
                      key={t}
                      className={ui.tone}
                      href={href(t)}
                    >
                      {t} · {m[t].numerator}
                    </Link>
                  ))}
                  <span className={ui.muted}>{m.judgedTone} classified</span>
                </div>
                <p className={ui.muted}>
                  Complete citation data for {m.citationCoverage.numerator} of{" "}
                  {m.eligible} answers · Recommendation assessed for{" "}
                  {m.judgmentCoverage.numerator} of{" "}
                  {m.judgmentCoverage.denominator} mentions
                </p>
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}
