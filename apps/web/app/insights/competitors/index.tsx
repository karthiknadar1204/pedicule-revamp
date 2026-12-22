import { competitorReport, type VisibilityReport } from "@repo/contracts";
import { ArrowUpRight, Radar, RefreshCw } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { read } from "../../dashboard/api";
import { carry, channels, percent, periodName, type Query } from "../links";
import { Voice } from "./voice";
import { MissedQuestions } from "./missed";
import { Claims } from "./claims";
import { Candidates } from "./candidates";
import {
  comparisons,
  Detail,
  outcomeCount,
  outcomes,
  type Comparison,
} from "./detail";
import ui from "../insights.module.css";
import css from "./competitors.module.css";

const tabs = {
  overview: "Overview",
  discover: "Discover",
  claims: "Claims",
  facts: "Facts",
};
type Props = {
  path: string;
  report: VisibilityReport;
  query: Query;
  base: string;
  live: string;
  canManage: boolean;
};

export async function Competitors({
  path,
  report,
  query,
  base,
  live,
  canManage,
}: Props) {
  const tab = query.tab ?? "overview";
  const mode = query.mode;
  const endpoint = path + "/reports/" + report.snapshotId + "/competitors";
  const data = await read(endpoint + "?mode=" + mode, competitorReport);
  const page = query.snapshotId ? base : live;
  const home = page + "&mode=" + data.mode;
  const frozen = base + "&mode=" + data.mode;
  const current = page + "&mode=current";
  const pending = data.candidates.filter((c) => c.state === "pending");
  const rivals = data.rivals.filter((r) => r.confirmed);
  const rows = comparisons(data.answers);
  const answerCount = data.answers.filter((a) => a.period === "current").length;
  const original = data.mode === "original";
  const details = rows.find(
    (row) =>
      row.name === query.rival &&
      (!query.groupChannel || row.channel === query.groupChannel),
  );
  const candidateProps = {
    candidates: data.candidates,
    rivals,
    answers: data.answers
      .filter((a) => a.period === "current")
      .map(
        ({
          answerId,
          promptId,
          observationId,
          channel,
          question,
          day,
          market,
          assistant,
          search,
        }) => ({
          answerId,
          promptId,
          observationId,
          channel,
          question,
          day,
          market,
          assistant,
          search,
        }),
      ),
    canManage,
    current,
    base: frozen,
    endpoint: endpoint + "/candidates",
  };

  return (
    <>
      <div className={ui.spread}>
        <nav className={css.tabs} aria-label="Competitor reports">
          {Object.entries(tabs).map(([key, label]) => (
            <Link
              key={key}
              className={css.tab}
              prefetch={false}
              href={key === "overview" ? home : home + "&tab=" + key}
              aria-current={key === tab ? "page" : undefined}
            >
              {label}
              {key === "discover" && pending.length > 0 && (
                <span aria-hidden>{pending.length}</span>
              )}
            </Link>
          ))}
        </nav>
        {(tab === "overview" || tab === "claims") && (
          <nav className={css.modes} aria-label="Comparison set">
            <Link
              prefetch={false}
              href={carry(page + "&mode=original", query, ["tab"])}
              className={css.tab}
              aria-current={original ? "page" : undefined}
              title="Keep the competitors tracked when each answer was collected"
            >
              Original set
            </Link>
            <Link
              prefetch={false}
              href={carry(current, query, ["tab"])}
              className={css.tab}
              aria-current={!original ? "page" : undefined}
              title="Match today's confirmed competitors against the same answers at no additional cost"
            >
              <RefreshCw size={13} aria-hidden /> Recalculate
            </Link>
          </nav>
        )}
      </div>
      {tab === "claims" || tab === "facts" ? (
        <Claims
          key={[report.projectId, data.mode, query.tab, query.rival].join(":")}
          {...{ data, base, path, canManage }}
          snapshotId={report.snapshotId}
          query={{ ...query }}
        />
      ) : tab === "discover" ? (
        <Candidates key={report.projectId} {...candidateProps} />
      ) : query.rival && details ? (
        <Detail
          row={details}
          base={frozen}
          home={home}
          query={query}
          company={data.company}
          filters={report.filters}
        />
      ) : rows.length ? (
        <>
          {query.rival && (
            <p role="status" className={ui.muted}>
              No matching answers for this competitor in the selected
              comparison.
            </p>
          )}
          <div className={ui.spread}>
            <span className={ui.muted}>
              {original
                ? "Original competitors per answer"
                : "Current competitors · Recalculated from saved answers"}
            </span>
            <span className={ui.muted}>
              Losses count answers that name a competitor and omit{" "}
              {data.company}.
            </span>
          </div>
          {Object.entries(channels).map(([channel, label]) => {
            const section = rows.filter((row) => row.channel === channel);
            return section.length ? (
              <Standings
                key={channel}
                rows={section}
                label={label}
                base={frozen}
                filters={report.filters}
              />
            ) : null;
          })}
          <Voice data={data} />
          <MissedQuestions data={data} base={frozen} />
        </>
      ) : (
        <>
          <section className={ui.start}>
            <Radar size={25} aria-hidden />
            <h2>
              {!answerCount
                ? "No eligible answers in this view"
                : original && rivals.length
                  ? "No competitors in the original set"
                  : "Find competitors in your answers"}
            </h2>
            <p>
              {!answerCount
                ? "Change the question type or dates, or run a check from the question library."
                : original && rivals.length
                  ? "Use your current competitors to compare these answers. The original set stays unchanged."
                  : "Review the companies assistants mentioned. Compare accepted competitors across saved answers without running another check."}
            </p>
            {!!answerCount &&
              (original && rivals.length ? (
                <Link
                  prefetch={false}
                  className={buttonVariants()}
                  href={current}
                >
                  Compare current competitors <ArrowUpRight />
                </Link>
              ) : (
                <Link
                  prefetch={false}
                  className={buttonVariants()}
                  href={home + "&tab=discover"}
                >
                  Review competitors <ArrowUpRight />
                </Link>
              ))}
          </section>
          <Voice data={data} />
          {pending.length > 0 && (
            <section className={ui.card}>
              <div className={ui.bar}>
                <h2>Suggested competitors</h2>
                <span className={ui.muted}>{pending.length} to review</span>
              </div>
              {pending
                .sort((a, b) => b.count - a.count)
                .slice(0, 3)
                .map((c) => (
                  <Link
                    key={c.id}
                    className={css.suggestion}
                    href={home + "&tab=discover#candidate-" + c.id}
                    prefetch={false}
                  >
                    <strong>{c.name}</strong>
                    <span>
                      {c.count} {c.count === 1 ? "answer" : "answers"}
                    </span>
                    <ArrowUpRight size={15} aria-hidden />
                  </Link>
                ))}
            </section>
          )}
        </>
      )}
    </>
  );
}

function Standings({
  rows,
  label,
  base,
  filters,
}: {
  rows: Comparison[];
  label: string;
  base: string;
  filters: VisibilityReport["filters"];
}) {
  const prior =
    filters.previousFrom &&
    filters.previousTo &&
    rows.some((row) => row.previous.length)
      ? periodName(filters.previousFrom, filters.previousTo)
      : null;
  return (
    <section className={ui.card} aria-label={label}>
      <div className={ui.bar}>
        <h2>{label}</h2>
        <span className={ui.muted}>
          {prior ? "vs. " + prior : "Most losses first"}
        </span>
      </div>
      <table
        className={ui.table + " " + css.standings}
        aria-label={"Competitors · " + label}
      >
        <thead>
          <tr>
            <th>Competitor</th>
            <th>Mentions</th>
            <th>Losses</th>
            <th>Co-mentions</th>
            <th>Avg. rank</th>
            <th>Top three</th>
            <th>Owned citations</th>
            <th>Citation only</th>
            {prior && <th>Loss rate Δ</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const { name, channel, current, previous } = row;
            const eligibility = current.length;
            const ranked = current.filter(outcomes.ranked.match);
            const rank = ranked.reduce(
              (sum, entry) => sum + (entry.rank ?? 0),
              0,
            );
            const names = current.filter(outcomes.mentions.match).length;
            const losses = current.filter(outcomes.losses.match).length;
            const ratio = eligibility ? names / eligibility : null;
            const root =
              base +
              "&" +
              new URLSearchParams({ rival: name, groupChannel: channel });
            const href = (key: string) => root + "&outcomeView=" + key;
            const cell = (
              key: keyof typeof outcomes,
              value: string | number | null,
            ) => {
              const title = outcomes[key].label;
              const eligible =
                key === "cited" || key === "citationOnly"
                  ? current.filter((e) => e.hasDomains && e.answer.citations)
                      .length
                  : key === "ranked" || key === "top"
                    ? ranked.length
                    : null;
              return (
                <td data-label={title}>
                  {value === null ? (
                    <span className={ui.muted}>—</span>
                  ) : (
                    <Link
                      prefetch={false}
                      href={href(key)}
                      aria-label={name + " · " + title + " · " + value}
                      className={
                        key === "losses" && value
                          ? ui.loss + " " + css.loss
                          : css.score
                      }
                    >
                      {value}
                      {eligible !== null && (
                        <small>
                          {key === "ranked"
                            ? eligible + (eligible === 1 ? " list" : " lists")
                            : "of " + eligible}
                        </small>
                      )}
                    </Link>
                  )}
                </td>
              );
            };
            return (
              <tr key={name}>
                <th scope="row">
                  <Link prefetch={false} className={css.company} href={root}>
                    {name} <ArrowUpRight size={14} aria-hidden />
                  </Link>
                </th>
                <td data-label="Mentions">
                  {!eligibility ? (
                    <span className={ui.muted}>—</span>
                  ) : (
                    <Link
                      prefetch={false}
                      className={css.score}
                      href={href("mentions")}
                      aria-label={
                        name +
                        " · All mentions · " +
                        names +
                        " of " +
                        eligibility
                      }
                    >
                      <strong>{percent(ratio)}</strong>
                      <small>
                        {names} / {eligibility}
                      </small>
                      {ratio !== null && (
                        <span className={css.track} aria-hidden>
                          <span style={{ width: ratio * 100 + "%" }} />
                        </span>
                      )}
                    </Link>
                  )}
                </td>
                {cell("losses", eligibility ? losses : null)}
                {cell("both", outcomeCount(current, "both"))}
                {cell(
                  "ranked",
                  ranked.length ? (rank / ranked.length).toFixed(1) : null,
                )}
                {cell("top", outcomeCount(current, "top"))}
                {cell("cited", outcomeCount(current, "cited"))}
                {cell("citationOnly", outcomeCount(current, "citationOnly"))}
                {prior && (
                  <td data-label="Loss rate change">
                    <Change
                      losses={losses}
                      eligible={eligibility}
                      previous={previous}
                    />
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className={ui.detail + " " + ui.muted}>
        Rank uses numbered lists. Citation counts use complete answers with a
        tracked domain. Citation only means the answer linked to the competitor
        without naming it.
      </p>
    </section>
  );
}

function Change({
  losses,
  eligible,
  previous,
}: {
  losses: number;
  eligible: number;
  previous: Comparison["previous"];
}) {
  if (!previous.length || !eligible) return <span className={ui.muted}>—</span>;
  const prior = previous.filter(outcomes.losses.match).length;
  if (Math.min(previous.length, eligible) < 5)
    return (
      <span className={ui.muted}>
        Was {prior}/{previous.length}
      </span>
    );
  const change = (losses / eligible - prior / previous.length) * 100;
  return (
    <span>
      {change.toLocaleString("en", {
        maximumFractionDigits: 1,
        signDisplay: "exceptZero",
      })}{" "}
      pp
    </span>
  );
}
