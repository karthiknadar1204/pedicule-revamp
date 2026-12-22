import type { Answer } from "@repo/contracts";
import type { ReactNode } from "react";
import styles from "../library/library.module.css";
import css from "./checks.module.css";

function Source({ url, label }: { url: string; label: string }) {
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return label;
  }
  if (
    !["https:", "http:"].includes(target.protocol) ||
    target.username ||
    target.password
  )
    return label;
  return (
    <a
      className={css.link}
      href={target.href}
      title={target.hostname}
      target="_blank"
      rel="noopener noreferrer nofollow"
    >
      {label}
    </a>
  );
}

function CitedText({ text, citations }: Pick<Answer, "text" | "citations">) {
  const parts: ReactNode[] = [];
  let offset = 0;
  for (const { start, end, url } of [...citations].sort(
    (a, b) => a.start - b.start,
  )) {
    if (start < offset || start >= end || end > text.length) continue;
    parts.push(text.slice(offset, start));
    parts.push(<Source key={start} url={url} label={text.slice(start, end)} />);
    offset = end;
  }
  parts.push(text.slice(offset));
  return <div className={css.text}>{parts}</div>;
}

function Links({ urls }: { urls: string[] }) {
  return (
    <ul className={css.sources}>
      {urls.map((url, index) => (
        <li key={index}>
          <Source label={url} url={url} />
        </li>
      ))}
    </ul>
  );
}

export function Evidence({ answer }: { answer: Answer }) {
  const { citations, bodyLinks, searches, entities } = answer;
  return (
    <>
      <section className={styles.card}>
        <h2>Answer</h2>
        <CitedText text={answer.text} citations={citations} />
        <div className={styles.inset}>
          <strong>Names found in the answer</strong>
          <p>
            {entities.length ? entities.join(" · ") : "No literal matches."}
          </p>
        </div>
      </section>
      <section className={styles.card}>
        <h2>Sources and evidence</h2>
        <strong>Citations ({citations.length})</strong>
        {citations.length ? (
          <ol className={css.sources}>
            {citations.map(({ url, title }, index) => (
              <li key={index}>
                <Source url={url} label={title || url} />
                {title && <p>{url}</p>}
              </li>
            ))}
          </ol>
        ) : (
          <p>No citations returned.</p>
        )}
        <strong>Search actions ({searches.length})</strong>
        {searches.length ? (
          searches.map(({ type, queries, urls }, index) => (
            <div className={styles.inset} key={index}>
              <strong>{type}</strong>
              {queries === null ? (
                <p>Query text unknown</p>
              ) : (
                queries.map((query, i) => <p key={i}>{query}</p>)
              )}
              {urls.length ? (
                <details>
                  <summary>Returned URLs ({urls.length})</summary>
                  <Links urls={urls} />
                </details>
              ) : (
                <p>No URLs returned.</p>
              )}
            </div>
          ))
        ) : (
          <p>No search actions reported.</p>
        )}
        <strong>Links in the answer ({bodyLinks.length})</strong>
        {bodyLinks.length ? (
          <Links urls={bodyLinks} />
        ) : (
          <p>No links found in the answer text.</p>
        )}
      </section>
    </>
  );
}
