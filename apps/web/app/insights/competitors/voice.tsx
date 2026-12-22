import { shareOfVoice, type CompetitorReport } from "@repo/contracts";
import { channels, percent } from "../links";
import ui from "../insights.module.css";
import css from "./competitors.module.css";

export function Voice({ data }: { data: CompetitorReport }) {
  return Object.entries(channels).map(([channel, label]) => {
    const answers = data.answers.filter(
      (a) => a.period === "current" && a.channel === channel,
    );
    if (!answers.length) return null;
    const { rows, covered, interval, total, signal } = shareOfVoice(
      answers,
      data.company,
    );
    return (
      <section
        key={channel}
        className={ui.card}
        aria-label={"Share of voice · " + label}
      >
        <header className={ui.bar}>
          <h2>Share of voice</h2>
          <span className={ui.muted}>
            {label} · {total} mentions
          </span>
        </header>
        <div className={ui.detail}>
          <div className={ui.spread}>
            <span>
              {covered} of {answers.length} answers mention a tracked company{" "}
              {interval && (
                <span className={ui.muted}>
                  {" "}
                  · 95% interval {percent(interval[0])}–{percent(interval[1])}
                </span>
              )}
            </span>
            {signal && <span className={ui.tag}>{signal}</span>}
          </div>
        </div>
        <table
          className={ui.table}
          aria-label={"Share of voice by company · " + label}
        >
          <thead>
            <tr>
              <th>Company</th>
              <th>Share of voice</th>
              <th>Avg. prominence</th>
              <th>Recommended</th>
              <th>Sentiment</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const tones = Object.entries(r.tone)
                .filter(([, n]) => n)
                .map(([tone, n]) => n + " " + tone);
              return (
                <tr key={String(r.brand) + r.name}>
                  <th scope="row">
                    {r.name}
                    {r.brand && <small>Your brand</small>}
                  </th>
                  <td data-label="Share of voice">
                    <div className={css.share}>
                      {percent(r.share)}
                      <span>
                        <i
                          data-brand={r.brand}
                          style={{ width: (r.share ?? 0) * 100 + "%" }}
                        />
                      </span>
                    </div>
                    <small>
                      {r.mentions} / {total} mentions
                    </small>
                  </td>
                  <td data-label="Avg. prominence">
                    {percent(r.average)}
                    <small>
                      {r.positions} {r.positions === 1 ? "answer" : "answers"}
                    </small>
                  </td>
                  <td data-label="Recommended">
                    {percent(r.rate)}
                    {r.answered > 0 && (
                      <small>
                        {r.assessed
                          ? r.recommended + " / " + r.assessed
                          : r.reviewed
                            ? "No clear advice"
                            : "Not assessed"}
                        {r.assessed > 0 &&
                          r.assessed < r.answered &&
                          " · Partial"}
                      </small>
                    )}
                  </td>
                  <td data-label="Sentiment">
                    {tones.length
                      ? tones.join(" · ")
                      : r.answered
                        ? "Not assessed"
                        : "—"}
                    {r.reviewed > 0 && r.reviewed < r.answered && (
                      <small>
                        {r.reviewed} of {r.answered} assessed
                      </small>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className={ui.detail}>
          Share counts all confirmed name mentions. Prominence measures how
          early the first mention appears, from 100% at the start to 0% at the
          end. Recommendation rates use explicit advice for or against a
          company. Unclear advice is excluded.
        </p>
      </section>
    );
  });
}
