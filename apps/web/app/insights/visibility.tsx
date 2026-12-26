import { ReportSheet } from "@/components/ui/detail-sheet";
import {
  dashboardRecords,
  dashboardRecordsQuery,
  groupBy,
  metricName,
  reportGroups,
  type ReportGroup,
  type VisibilityReport,
} from "@repo/contracts";
import Link from "next/link";
import { notFound } from "next/navigation";
import { read } from "../dashboard/api";
import { metricNames } from "../dashboard/reports/metrics";
import { Icon } from "./glyph";
import { carry, channels, percent, type Query } from "./links";
import {
  AnswerFacts,
  Change,
  defaultResult,
  evidenceLink,
  Rate,
  Summary,
} from "./summary";
import { BreakdownSelect } from "./toolbar";
import { VisibilityTrend, type Daily } from "./trend";
import ui from "./insights.module.css";
import css from "./visibility.module.css";

type Props = {
  report: VisibilityReport;
  query: Query;
  base: string;
  live: string;
  path: string;
};
const dimensions = {
  assistant: "Assistant",
  journey: "Buyer journey",
  specificity: "Specificity",
  targetUrl: "Target page",
  productId: "Product",
  topicId: "Topic",
  buyerId: "Buyer",
  market: "Country",
  language: "Language",
  day: "Date",
  promptId: "Question",
};
const position = ["by", "groupCursor"];
const scope = [...position, "group", "groupChannel", "metric"];

function Pages({
  first,
  param,
  next,
  query,
}: {
  first: string;
  param: string;
  next: string | null;
  query: Query;
}) {
  if (!query[param] && !next) return null;
  return (
    <nav className={ui.bar} aria-label="Pagination">
      {query[param] && (
        <Link prefetch={false} className={ui.button} href={first}>
          First page
        </Link>
      )}
      {next && (
        <Link
          prefetch={false}
          className={ui.button}
          href={first + "&" + param + "=" + next}
        >
          Next page <Icon name="arrow" />
        </Link>
      )}
    </nav>
  );
}

function sample(day: string, { channel, metrics }: ReportGroup): Daily {
  const {
    mentionRate,
    recommendationAmongAnswers,
    judgmentCoverage,
    averageRank,
    ownedPage,
    positive,
  } = metrics;
  return {
    day,
    channel,
    mentionRate,
    recommendationAmongAnswers,
    judgmentCoverage,
    averageRank,
    ownedPage,
    positive,
  };
}

async function dailyMetrics(endpoint: string) {
  const params = new URLSearchParams({ by: "day", limit: "100" });
  const rows: Daily[] = [];
  while (true) {
    const page = await read(endpoint + params, reportGroups);
    for (const row of page.rows) rows.push(sample(row.value, row));
    if (!page.next) return rows.reverse();
    params.set("cursor", page.next);
  }
}

export async function Visibility({ report, query, base, live, path }: Props) {
  const parsed = groupBy.safeParse(query.by ?? "assistant");
  if (!parsed.success) notFound();
  const by = parsed.data;
  const citationKey = by === "targetUrl" ? "exactPage" : "ownedPage";
  const citationHeading =
    by === "targetUrl" ? "Exact page citations" : "Owned citations";
  const navigation = query.snapshotId ? base : live;
  const first = base + "&by=" + by;
  const params = new URLSearchParams({ by, limit: "20" });
  if (query.groupCursor) params.set("cursor", query.groupCursor);
  const endpoint = path + "/reports/" + report.snapshotId + "/groups?";
  const [groups, daily] = await Promise.all([
    read(endpoint + params, reportGroups),
    report.channels.length ? dailyMetrics(endpoint) : [],
  ]);
  const day = daily[0]?.day;
  const samples =
    day &&
    daily.at(-1)?.day === day &&
    by === "assistant" &&
    !query.groupCursor &&
    !groups.next
      ? groups.rows.map((row) => ({
          ...sample(day, row),
          assistant: row.label,
        }))
      : daily;
  return (
    <>
      {samples.length > 0 && (
        <VisibilityTrend
          key={report.projectId}
          rows={samples}
          from={report.filters.from}
          to={report.filters.to}
        />
      )}
      <section className={css.breakdown} aria-label="Breakdown">
        <div className={ui.spread}>
          <div className={ui.row}>
            <h2>Breakdown</h2>
            <BreakdownSelect
              by={by}
              dimensions={dimensions}
              base={navigation}
            />
          </div>
          <span className={ui.muted}>
            {by === "day" ? "Newest first" : "Lowest mention rate first"}
          </span>
        </div>
        {by === "specificity" && (
          <p className={ui.detail}>
            Saved labels take priority. For unlabeled questions, the estimate
            uses question length and constraint words. General has up to 14
            words and no constraints. Niche has over 22 words or at least two
            constraints. The rest are mid.
          </p>
        )}
        {by === "targetUrl" && (
          <p className={ui.detail}>
            A match requires a citation to the intended page. Other pages on the
            same domain count only toward owned citations. Only complete
            citation data is eligible.
          </p>
        )}
        {groups.rows.length ? (
          <table
            className={ui.table}
            aria-label={"Visibility by " + dimensions[by]}
          >
            <thead>
              <tr>
                <th>{dimensions[by]}</th>
                <th>Mentions</th>
                <th>Recommended</th>
                <th>{citationHeading}</th>
                {report.filters.previousFrom && <th>Change</th>}
              </tr>
            </thead>
            <tbody>
              {groups.rows.map(
                ({ value, label, channel, metrics: m, trend, estimated }) => {
                  const group =
                    carry(first, query, ["groupCursor"]) +
                    "&" +
                    new URLSearchParams({
                      group: value,
                      groupChannel: channel,
                    });
                  const mentions = m.mentionRate.numerator
                    ? evidenceLink(group, "mentionRate")
                    : group + "&metric=mentionRate&result=eligible";
                  const rateLink = (
                    metric:
                      "ownedPage" | "exactPage" | "recommendationAmongAnswers",
                  ) =>
                    m[metric].numerator
                      ? evidenceLink(group, metric)
                      : group + "&metric=" + metric + "&result=all";
                  return (
                    <tr key={channel + ":" + value}>
                      <th scope="row">
                        <Link
                          prefetch={false}
                          href={mentions}
                          className={css.label}
                        >
                          {by === "specificity"
                            ? label.charAt(0).toUpperCase() + label.slice(1)
                            : label}{" "}
                          <Icon name="up" />
                        </Link>
                        <small>
                          {channels[channel]} · {m.eligible} eligible
                          {estimated ? " · " + estimated + " estimated" : ""}
                        </small>
                      </th>
                      <td data-label="Mentions">
                        <Link prefetch={false} href={mentions}>
                          <Rate metric={m.mentionRate} />
                          <small>
                            {m.mentionRate.numerator} / {m.eligible}
                          </small>
                        </Link>
                      </td>
                      <td data-label="Recommended">
                        <Link
                          prefetch={false}
                          href={rateLink("recommendationAmongAnswers")}
                        >
                          {m.judgmentCoverage.value === 0
                            ? m.judgedTone
                              ? "No clear advice"
                              : "Not assessed"
                            : percent(m.recommendationAmongAnswers.value)}
                        </Link>
                        {m.judgmentCoverage.value !== 0 && m.eligible > 0 && (
                          <small>
                            {m.recommendationAmongAnswers.numerator} /{" "}
                            {m.recommendationAmongAnswers.denominator}
                            {m.judgmentCoverage.numerator <
                              m.judgmentCoverage.denominator && " · Partial"}
                          </small>
                        )}
                      </td>
                      <td data-label={citationHeading}>
                        {m[citationKey].denominator ? (
                          <>
                            <Link prefetch={false} href={rateLink(citationKey)}>
                              {percent(m[citationKey].value)}
                            </Link>
                            <small>
                              {m[citationKey].numerator} /{" "}
                              {m[citationKey].denominator}
                            </small>
                          </>
                        ) : (
                          <span className={ui.muted}>No citation data</span>
                        )}
                      </td>
                      {trend && (
                        <td data-label="Change">
                          <Change trend={trend} />
                        </td>
                      )}
                    </tr>
                  );
                },
              )}
            </tbody>
          </table>
        ) : (
          <p className={ui.detail}>No groups for these filters.</p>
        )}
        <Pages
          first={first}
          param="groupCursor"
          next={groups.next}
          query={query}
        />
      </section>
      <Summary report={report} base={carry(base, query, position)} full />
    </>
  );
}

export async function Evidence({
  report,
  query,
  base,
  path,
  page,
}: Props & { page: "home" | "visibility" }) {
  const metric = metricName.safeParse(query.metric);
  const by = groupBy.safeParse(query.by ?? "assistant");
  if (!metric.success || !by.success) notFound();
  const mentions = metric.data === "mentionRate";
  const args = dashboardRecordsQuery.safeParse({
    metric: metric.data,
    result: query.result ?? defaultResult(metric.data),
    ...(query.group ? { [by.data]: query.group } : {}),
    channel: query.groupChannel,
    cursor: query.recordCursor,
    limit: 20,
  });
  if (!args.success) notFound();
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(args.data))
    if (value !== undefined) params.set(key, String(value));
  const data = await read(
    path + "/reports/" + report.snapshotId + "/records?" + params,
    dashboardRecords,
  );
  const start = carry(base, query, scope);
  const first = carry(start, query, ["result"]);
  const prompt = carry(base.replace("/" + page + "?", "/prompts?"), query, [
    ...scope,
    "result",
    "recordCursor",
  ]);
  const tabs = mentions
    ? {
        mentioned: "Mentioned (" + data.mentioned + ")",
        eligible: "Eligible (" + data.eligible + ")",
        missed: "Missed (" + (data.eligible - data.mentioned) + ")",
      }
    : data.sample && {
        matched: "Matching (" + data.sample.matched + ")",
        all:
          (metric.data === "collection" ? "All checks" : "Eligible") +
          " (" +
          data.sample.total +
          ")",
      };
  const back = carry(base, query, position);
  return (
    <ReportSheet
      title={(mentions ? "Mention" : metricNames[metric.data]) + " evidence"}
      closeHref={back}
      navigation={
        <Link
          prefetch={false}
          href={back}
          className="inline-flex w-fit items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground"
        >
          <Icon name="back" /> Back to {page}
        </Link>
      }
      description={
        <>
          {args.data.channel && channels[args.data.channel] + " · "}
          {data.total} {data.total === 1 ? "record" : "records"}
        </>
      }
    >
      <section className={ui.card}>
        {tabs && (
          <nav className={ui.tabs} aria-label="Answers">
            {Object.entries(tabs).map(([key, label]) => (
              <Link
                prefetch={false}
                key={key}
                href={start + "&result=" + key}
                aria-current={key === args.data.result ? "page" : undefined}
              >
                {label}
              </Link>
            ))}
          </nav>
        )}
        {!data.rows.length && (
          <p className={ui.detail}>No matching records in this selection.</p>
        )}
        {data.rows.map((row) => (
          <article key={row.observationId} className={ui.bar}>
            <div>
              <Link
                prefetch={false}
                className="text-chart-1 hover:underline"
                href={
                  prompt +
                  "&origin=" +
                  page +
                  "&promptIdDetail=" +
                  row.promptId +
                  "&observationId=" +
                  row.observationId
                }
              >
                {row.question}
              </Link>
              <p className={ui.muted}>
                {row.day} · {row.assistant} · {channels[row.channel]} ·{" "}
                {row.market} · Repeat {row.repeat}
              </p>
              <AnswerFacts row={row} />
            </div>
            <span className={row.mentions ? ui.tag : ui.muted}>
              {!row.answered
                ? (row.excluded ?? row.outcome)
                : row.mentions
                  ? "Mentioned"
                  : "Missed"}
            </span>
          </article>
        ))}
        <Pages
          first={first}
          param="recordCursor"
          next={data.next}
          query={query}
        />
      </section>
    </ReportSheet>
  );
}
