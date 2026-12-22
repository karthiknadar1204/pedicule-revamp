import type {
  MetricName,
  Metrics,
  Trend,
  VisibilityReport,
} from "@repo/contracts";
import Link from "next/link";
import styles from "../library/library.module.css";
import ui from "../workspace.module.css";
import css from "./reports.module.css";

export const metricNames = {
  collection: "Collection success",
  overview: "Overview availability",
  mentionRate: "Brand mention rate",
  shareOfVoice: "Share of voice",
  judgmentCoverage: "Judgment coverage",
  recommendationAmongMentions: "Recommendations among mentions",
  recommendationAmongAnswers: "Recommendations among answers",
  citationCoverage: "Citation coverage",
  ownedPage: "Owned-page rate",
  exactPage: "Exact target-page rate",
  averageRank: "Average rank",
  topThree: "Top three",
  topicScore: "Topic score",
  positive: "Positive",
  neutral: "Neutral",
  negative: "Negative",
  mixed: "Mixed",
} satisfies Record<MetricName, string>;

const percentage = new Intl.NumberFormat("en", {
  style: "percent",
  maximumFractionDigits: 1,
});
const decimal = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });

function percent(value: number | null) {
  if (value === null) return "No eligible data";
  if (value > 0 && value < 0.001) return "<0.1%";
  if (value < 1 && value > 0.999) return ">99.9%";
  return percentage.format(value);
}

export const channels = { api: "Direct API", app: "App", router: "Router" };

function sample(key: MetricName, row: Metrics[MetricName]) {
  const { numerator, denominator } = row;
  if (!denominator) return null;
  if (key === "topicScore")
    return denominator + (denominator === 1 ? " question" : " questions");
  if (key === "averageRank")
    return (
      denominator + (denominator === 1 ? " ranked answer" : " ranked answers")
    );
  return numerator + " / " + denominator;
}

function Measure({
  name,
  metrics,
  snapshot,
}: {
  name: MetricName;
  metrics: Metrics;
  snapshot: string;
}) {
  const row = metrics[name];
  const label = metricNames[name];
  const { value, interval } = row;
  if (value === null)
    return (
      <div className={css.unavailable}>
        <span>{label}</span>
        <span>No eligible data</span>
      </div>
    );
  return (
    <Link
      prefetch={false}
      aria-label={label + " evidence"}
      aria-describedby={name}
      className={css.measure}
      href={snapshot + "&metric=" + name + "#records"}
    >
      <span>{label}</span>
      <span className={css.value} id={name}>
        <span>{sample(name, row)}</span>
        <strong>
          {name === "averageRank" ? decimal.format(value) : percent(value)}
        </strong>
        {interval && (
          <small>
            95% interval · {percent(interval[0])} to {percent(interval[1])}
          </small>
        )}
      </span>
      <span aria-hidden="true">→</span>
    </Link>
  );
}

export function Measures({
  report,
  snapshot,
}: {
  report: VisibilityReport;
  snapshot: string;
}) {
  const { metrics, rivals } = report;
  const rows = (...keys: MetricName[]) => (
    <div>
      {keys.map((name) => (
        <Measure key={name} name={name} metrics={metrics} snapshot={snapshot} />
      ))}
    </div>
  );
  return (
    <>
      <section className={styles.card}>
        <h2>Brand visibility</h2>
        <p>
          The mention rate pools eligible answers. The topic score gives each
          question equal weight. Share of voice counts every occurrence of a
          tracked company.
        </p>
        {rows("mentionRate", "topicScore", "shareOfVoice")}
        {rivals.length > 0 && <p>Tracked competitors · {rivals.join(", ")}</p>}
      </section>
      <section className={styles.card}>
        <h2>Collection and citations</h2>
        <p>
          Owned and exact page rates use answers with complete citation records,
          including confirmed zero citations.
        </p>
        {rows(
          "collection",
          "overview",
          "citationCoverage",
          "ownedPage",
          "exactPage",
        )}
      </section>
      <section className={styles.card}>
        <h2>Ranking and recommendations</h2>
        <p>
          Average rank and top three exclude {metrics.prose} unranked{" "}
          {metrics.prose === 1 ? "mention" : "mentions"}. Judgment coverage
          measures how often a recommendation could be assessed. Only confirmed
          recommendations receive credit.
        </p>
        {rows(
          "averageRank",
          "topThree",
          "judgmentCoverage",
          "recommendationAmongMentions",
          "recommendationAmongAnswers",
        )}
      </section>
      <section className={styles.card}>
        <h2>Sentiment</h2>
        <p>Answers with an assessed tone · {metrics.judgedTone}</p>
        {rows("positive", "neutral", "mixed", "negative")}
      </section>
    </>
  );
}

export function Breakdown({ counts }: { counts: Record<string, number> }) {
  const rows = Object.entries(counts).filter(([, n]) => n > 0);
  if (!rows.length) return null;
  return (
    <ul className={css.reasons}>
      {rows.map(([reason, n]) => (
        <li key={reason}>
          {reason.replaceAll("_", " ")} · {n}
        </li>
      ))}
    </ul>
  );
}

export function Comparison({ trend }: { trend: Trend }) {
  return (
    <section className={styles.card}>
      <div className={ui.row}>
        <h2>Comparable mention rate</h2>
        {trend.insufficient && (
          <span className={styles.warning}>Insufficient evidence</span>
        )}
      </div>
      <p>
        Each of the {trend.matchedQuestions} matched questions has equal weight
        across repeat checks.
        {trend.insufficient &&
          " Too few questions matched to estimate an interval."}
      </p>
      <dl className={css.figures}>
        <div>
          <dt>Previous · {trend.previousCount} answers</dt>
          <dd>{percent(trend.previous)}</dd>
        </div>
        <div>
          <dt>Current · {trend.currentCount} answers</dt>
          <dd>{percent(trend.current)}</dd>
        </div>
        {trend.changePoints !== null && (
          <div>
            <dt>Percentage point change</dt>
            <dd>
              {trend.changePoints > 0 ? "+" : ""}
              {decimal.format(trend.changePoints)}
            </dd>
          </div>
        )}
      </dl>
      {trend.interval && (
        <p>
          95% interval · {decimal.format(trend.interval[0])} to{" "}
          {decimal.format(trend.interval[1])} percentage points
        </p>
      )}
      <p>
        Excluded observations · {trend.excludedPrevious} previous,{" "}
        {trend.excludedCurrent} current
      </p>
      <Breakdown
        counts={Object.fromEntries(
          Object.entries(trend.reasons).map(([name, count]) => [
            name === "ineligible" || name === "unmatched"
              ? name
              : name + " changed",
            count,
          ]),
        )}
      />
    </section>
  );
}

export function ByChannel({
  groups,
}: {
  groups: VisibilityReport["channels"];
}) {
  if (groups.length < 2) return null;
  return (
    <section className={styles.card}>
      <h2>Mention rate by channel</h2>
      <dl className={css.figures}>
        {groups.map(({ channel, metrics }) => (
          <div key={channel}>
            <dt>
              {channels[channel]} · {metrics.mentionRate.numerator} /{" "}
              {metrics.mentionRate.denominator}
            </dt>
            <dd>{percent(metrics.mentionRate.value)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
