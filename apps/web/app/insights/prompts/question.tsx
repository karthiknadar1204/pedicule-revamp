import {
  analysisHistory,
  competitorReport,
  answer,
  type DashboardRecords,
  type ReportRecord,
} from "@repo/contracts";
import Link from "next/link";
import { notFound } from "next/navigation";
import { read } from "../../dashboard/api";
import { AnswerText, Sources } from "../../dashboard/checks/evidence";
import { time } from "../../dashboard/providers/format";
import { Icon } from "../glyph";
import { channels } from "../links";
import { AnswerFacts } from "../summary";
import ui from "../insights.module.css";
import css from "./prompts.module.css";

function Header({ row }: { row: ReportRecord }) {
  return (
    <header className={css.intro}>
      <div className={css.meta}>
        <span className={ui.tag}>Version {row.revision}</span>
        <span>
          {row.kind} · {row.track}
        </span>
      </div>
      <p className={ui.muted}>
        Intended page · {row.targetUrl ?? "None specified"}
      </p>
    </header>
  );
}

function Repeat({ row }: { row: ReportRecord }) {
  return (
    <div className={css.info}>
      <strong>
        {row.assistant} · {channels[row.channel]} · Repeat {row.repeat}
      </strong>
      <p className={ui.muted}>
        <time dateTime={row.createdAt}>{time(row.createdAt)}</time> ·{" "}
        {row.model} · {row.market} · {row.language} · v{row.revision}
      </p>
    </div>
  );
}

function Outcome({ row }: { row: ReportRecord }) {
  if (!row.answered)
    return (
      <span className={ui.muted}>
        Excluded · {(row.excluded ?? row.outcome).replaceAll("_", " ")}
      </span>
    );
  return row.mentions ? (
    <span className={ui.tag}>Mentioned</span>
  ) : (
    <span className={css.missed}>Missed</span>
  );
}

export function Repeats({
  records,
  question,
}: {
  records: DashboardRecords;
  question: string;
}) {
  const first = records.rows[0]!;
  return (
    <section className={ui.card}>
      <Header row={first} />
      <div className={css.summary}>
        <strong>
          {records.total} {records.total === 1 ? "check" : "checks"}
        </strong>
        <span>
          {records.mentioned} with a mention · {records.eligible} eligible{" "}
          {records.eligible === 1 ? "answer" : "answers"}
        </span>
      </div>
      <ol className={css.list} aria-label="All repeats">
        {records.rows.map((row) => (
          <li key={row.observationId} className={css.repeat}>
            <div id={row.observationId} className={css.info}>
              <Repeat row={row} />
              <AnswerFacts row={row} />
              {row.question !== first.question && <p>{row.question}</p>}
              {row.targetUrl !== first.targetUrl && (
                <p className={ui.muted}>
                  Intended page · {row.targetUrl ?? "None specified"}
                </p>
              )}
            </div>
            <Outcome row={row} />
            {row.answerId && (
              <Link
                prefetch={false}
                scroll={false}
                href={question + "&observationId=" + row.observationId}
                aria-describedby={row.observationId}
                className={ui.button}
              >
                Open answer <Icon name="arrow" />
              </Link>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

export async function OriginalAnswer({
  row,
  path,
  compareId,
}: {
  compareId: string | null;
  row: ReportRecord;
  path: string;
}) {
  if (!row.answerId)
    return (
      <section className={ui.card}>
        <Header row={row} />
        <div className={css.repeat}>
          <Repeat row={row} />
          <Outcome row={row} />
        </div>
        <div className={css.intro}>
          <h2>No answer recorded</h2>
          <p>This check is excluded from the mention rate.</p>
        </div>
      </section>
    );
  const resource = path + "/answers/" + row.answerId;
  const [comparison, original, history] = await Promise.all([
    compareId
      ? read(
          path + "/reports/" + compareId + "/competitors?mode=current",
          competitorReport,
        )
      : null,
    read(resource, answer),
    row.answered && row.analysisRevision !== null
      ? read(resource + "/analysis", analysisHistory)
      : null,
  ]);
  const version = history?.versions.find(
    (v) => v.revision === row.analysisRevision,
  );
  if (original.id !== row.answerId || (row.answered && !version)) notFound();
  const recalculated = comparison?.answers.find(
    (a) => a.answerId === row.answerId,
  );
  const mentions =
    recalculated?.mentions ??
    version?.mentions.filter(
      (m) =>
        !m.review &&
        m.kind !== "domain" &&
        (m.name === row.company || row.rivals.includes(m.name)),
    ) ??
    [];
  const rivals = [
    ...new Set(
      mentions.filter((m) => m.name !== row.company).map((m) => m.name),
    ),
  ];

  return (
    <div className={ui.stack + " " + css.detail}>
      <section className={ui.card}>
        <Header row={row} />
        <div className={css.repeat}>
          <Repeat row={row} />
          <Outcome row={row} />
        </div>
      </section>
      <article className={ui.card + " " + css.answer}>
        <div className={css.summary}>
          <h2>Original answer</h2>
          {version && <span>Analysis v{version.revision}</span>}
        </div>
        {version && (
          <div className={css.legend}>
            <span>
              <strong>{row.company}</strong> · {row.mentions}{" "}
              {row.mentions === 1 ? "mention" : "mentions"}
            </span>
            <span>
              {(recalculated?.results.length ?? row.rivals.length) ? (
                <>
                  <strong>
                    {recalculated
                      ? "Recalculated rivals"
                      : "Tracked rivals mentioned"}
                  </strong>{" "}
                  · {rivals.length ? rivals.join(", ") : "None"}
                </>
              ) : (
                "No rivals tracked"
              )}
            </span>
            <AnswerFacts row={row} />
          </div>
        )}
        <AnswerText answer={original} mentions={mentions} />
      </article>
      {version &&
        row.answered &&
        !row.citations &&
        (row.search || original.citations.length > 0) && (
          <p className={ui.muted}>
            {original.citations.some((item) => !item.title)
              ? "A cited page is missing its title."
              : "Complete citation data was unavailable."}{" "}
            The mention rate includes this answer. The owned citation rate
            excludes it.
          </p>
        )}
      {version ? (
        <Sources evidence={version} />
      ) : (
        <p className={ui.muted}>
          Source analysis was unavailable for this answer in the report.
        </p>
      )}
    </div>
  );
}
