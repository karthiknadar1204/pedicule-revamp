import type { AnalysisVersion, Mention, MentionReview } from "@repo/contracts";
import ui from "../workspace.module.css";
import styles from "../library/library.module.css";
import css from "./checks.module.css";

function recommendation(value: boolean | null) {
  if (value === null) return "Unknown";
  return value ? "Yes" : "No";
}

function Brand({
  items,
  version,
}: {
  items: Mention[];
  version: AnalysisVersion;
}) {
  const first = items[0]!;
  const ranked = items.find((m) => m.rank !== null);
  const judgment = version.judgments.find((j) => j.name === first.name);
  const position = first.prominence;
  return (
    <li className={styles.record}>
      <div className={styles.stack}>
        <div className={ui.row}>
          <strong>{first.name}</strong>
          <div className={css.roles}>
            <span className={styles.badge}>
              {items.length} {items.length === 1 ? "mention" : "mentions"}
            </span>
            {ranked ? (
              <span className={styles.good}>
                Rank {ranked.rank}
                {ranked.topThree && " · Top three"}
              </span>
            ) : (
              <span className={styles.badge}>Unranked</span>
            )}
          </div>
        </div>
        <p>
          First appearance · {first.order} in mention order
          {position !== null &&
            " · " + Math.round(position * 100) + "% into the answer"}
        </p>
        <details>
          <summary>Matched text</summary>
          <ol className={css.sources}>
            {items.map((item) => (
              <li key={item.start}>
                “{item.quote}” · {item.kind === "alias" ? "Alias" : "Name"}
                {item.product && " · Product · " + item.product} · Characters{" "}
                {item.start + 1}–{item.end}
                {item.rank !== null && " · Rank " + item.rank}
                {item.recommended !== null &&
                  " · Explicit recommendation · " +
                    recommendation(item.recommended)}
              </li>
            ))}
          </ol>
        </details>
        {judgment && (
          <div className={styles.inset}>
            <div className={ui.row}>
              <span className={css.tone}>Tone · {judgment.tone}</span>
              <span>Recommended · {recommendation(judgment.recommended)}</span>
            </div>
            {judgment.excerpt && <q>{judgment.excerpt}</q>}
            <p>
              {judgment.model} · {version.rule}
            </p>
          </div>
        )}
      </div>
    </li>
  );
}

type Props = {
  version: AnalysisVersion;
  text: string;
  review: ((choice: MentionReview) => void) | null;
  busy: boolean;
};

export function Mentions({ version, text, review, busy }: Props) {
  const brands = new Map<string, Mention[]>();
  const flagged: Mention[] = [];
  const domains = new Set<string>();
  for (const m of version.mentions) {
    if (m.review) flagged.push(m);
    else if (m.kind === "domain") domains.add(m.quote + " · " + m.name);
    else {
      const rows = brands.get(m.name);
      if (rows) rows.push(m);
      else brands.set(m.name, [m]);
    }
  }
  return (
    <>
      {brands.size ? (
        <ul className={styles.questions}>
          {Array.from(brands, ([name, items]) => (
            <Brand key={name} items={items} version={version} />
          ))}
        </ul>
      ) : (
        <p>No confirmed brand mentions.</p>
      )}
      {domains.size > 0 && (
        <div>
          <strong>Domain references</strong>
          <p>Domain references are counted separately from name mentions.</p>
          <ul className={css.sources}>
            {Array.from(domains, (domain) => (
              <li key={domain}>{domain}</li>
            ))}
          </ul>
        </div>
      )}
      {flagged.length > 0 && (
        <div className={styles.stack}>
          <div>
            <strong>Needs review ({flagged.length})</strong>
            <p>
              Only confirmed matches count.
              {review &&
                " Reviewing a match saves a new version of this analysis."}
            </p>
          </div>
          {flagged.map(({ name, start, end, quote, ...match }) => (
            <div key={name + "-" + start} className={styles.inset}>
              <div className={ui.row}>
                <strong>
                  {name}
                  {match.product && " · " + match.product}
                </strong>
                <span className={styles.warning}>
                  {match.review === "ambiguous" ? "Shared name" : "Common word"}
                </span>
              </div>
              <p>
                {start > 70 && "…"}
                {text.slice(Math.max(0, start - 70), start)}
                <strong>{quote}</strong>
                {text.slice(end, end + 70)}
                {text.length > end + 70 && "…"}
              </p>
              {review && (
                <div className={ui.buttons}>
                  <button
                    type="button"
                    aria-label={"Confirm " + name}
                    disabled={busy}
                    className={ui.primary}
                    onClick={() => review({ name, start, end, accept: true })}
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    aria-label={"Dismiss " + name}
                    disabled={busy}
                    className={ui.secondary}
                    onClick={() => review({ name, start, end, accept: false })}
                  >
                    Dismiss
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
