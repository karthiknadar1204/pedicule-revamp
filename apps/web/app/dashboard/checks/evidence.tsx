import type {
  Answer,
  AnswerSource,
  CheckDetail,
  Mention,
  SourceEvidence,
} from "@repo/contracts";
import { ArrowUpRight } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { logins, time } from "../providers/format";
import styles from "../library/library.module.css";
import ui from "../workspace.module.css";
import css from "./checks.module.css";

function reported(value: boolean | null | undefined) {
  if (value == null) return "Unknown";
  return value ? "Yes" : "No";
}

export function CaptureDetails({ check }: { check: CheckDetail }) {
  const { capture, answer } = check;
  const details = [
    ["Reported market", capture?.observedMarket],
    ["Reported login", capture?.observedLogin && logins[capture.observedLogin]],
    ["Reported model", answer?.observedModel],
    ["Search ran", reported(capture?.searchRan)],
    ["Query text captured", reported(capture?.queriesCaptured)],
    ["Citation capture complete", reported(capture?.citationsComplete)],
    ["Provider region", answer?.region],
    ["Observed", answer && time(answer.observedAt)],
  ];
  return (
    <>
      <dl className={styles.grid + " " + css.report}>
        {details.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value ?? "Unknown"}</dd>
          </div>
        ))}
      </dl>
      {answer && (
        <p>
          {answer.inputTokens ?? "Unknown"} input tokens ·{" "}
          {answer.cachedTokens ?? "Unknown"} cached ·{" "}
          {answer.outputTokens ?? "Unknown"} output tokens
          {check.route.channel === "api" &&
            " · " +
              (answer.searchCalls ?? "Unknown") +
              (answer.searchCalls === 1 ? " search call" : " search calls")}
        </p>
      )}
      {capture && capture.domains.length > 0 && (
        <div>
          <strong>Domains with no page URL</strong>
          <ul className={css.sources}>
            {capture.domains.map((domain) => (
              <li key={domain}>{domain}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function Source({
  url,
  label,
  citation,
}: {
  url: string;
  label: ReactNode;
  citation?: boolean;
}) {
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
      data-citation={citation}
      href={target.href}
      title={target.hostname}
      target="_blank"
      rel="noopener noreferrer nofollow"
    >
      {label}
      {citation && <ArrowUpRight aria-hidden size={12} />}
    </a>
  );
}

const inline =
  /\*\*([^*\n]+)\*\*|\x60([^\x60\n]+)\x60|(?<!!)\[([^[\]\n]+)\]\((https?:\/\/(?:[^()\s<>]|\([^()\s<>]*\))+)\)/gi;

const blocks = /^(#{1,6}[ \t]+)([^\r\n]+)|^([-*+] )(?=\S)/gm;

export function AnswerText({
  answer,
  mentions,
}: {
  answer: Answer;
  mentions: Mention[];
}) {
  const { text, citations } = answer;
  const ordered = [...mentions].sort((a, b) => a.start - b.start);
  let index = 0;
  function marked(from: number, to: number) {
    const nodes: ReactNode[] = [];
    let cursor = from;
    while (index < ordered.length) {
      const item = ordered[index]!;
      if (item.start >= to) break;
      if (item.end <= cursor || item.end > text.length) {
        index++;
        continue;
      }
      const start = Math.max(cursor, item.start);
      const end = Math.min(to, item.end);
      nodes.push(text.slice(cursor, start));
      nodes.push(
        <mark
          key={start}
          className={css.highlight}
          data-review={!!item.review}
          data-name={item.review ? undefined : item.name}
          data-kind={item.kind}
          title={item.review ? "Needs review" : item.name}
        >
          {text.slice(start, end)}
        </mark>,
      );
      cursor = end;
      if (item.end > to) break;
      index++;
    }
    nodes.push(text.slice(cursor, to));
    return nodes;
  }

  const hasMarkdown = text.search(inline) !== -1 || text.search(blocks) !== -1;
  function inlineParts(from: number, to: number, cited: boolean) {
    const parts: ReactNode[] = [];
    let cursor = from;
    for (const match of text.slice(from, to).matchAll(inline)) {
      const [token, bold, code, link, url] = match;
      const start = from + match.index;
      const end = start + token.length;
      const labelStart = start + (bold ? 2 : 1);
      const labelEnd = labelStart + (bold ?? code ?? link!).length;
      parts.push(marked(cursor, start));
      const label = marked(labelStart, labelEnd);
      let content: ReactNode = label;
      if (bold) content = <strong>{label}</strong>;
      if (code) content = <code>{label}</code>;
      if (url && !cited) content = <Source url={url} label={label} />;
      parts.push(
        <Fragment key={start}>
          <span className={css.syntax}>{text.slice(start, labelStart)}</span>
          {content}
          <span className={css.syntax}>{text.slice(labelEnd, end)}</span>
        </Fragment>,
      );
      cursor = end;
    }
    parts.push(marked(cursor, to));
    return parts;
  }

  function formatted(from: number, to: number, cited: boolean) {
    if (cited) return inlineParts(from, to, true);
    const parts: ReactNode[] = [];
    let cursor = from;
    for (const match of text.slice(from, to).matchAll(blocks)) {
      const [token, heading, , bullet] = match;
      const start = from + match.index;
      if (start && text[start - 1] !== "\n") continue;
      parts.push(inlineParts(cursor, start, false));
      cursor = start + token.length;
      parts.push(
        <Fragment key={start}>
          <span className={css.syntax}>{heading ?? bullet}</span>
          {heading ? (
            <strong className={css.heading}>
              {inlineParts(start + heading.length, cursor, false)}
            </strong>
          ) : (
            <span className={css.bullet} aria-hidden />
          )}
        </Fragment>,
      );
    }
    parts.push(inlineParts(cursor, to, false));
    return parts;
  }

  const parts: ReactNode[] = [];
  let offset = 0;
  for (const { start, end, url } of [...citations].sort(
    (a, b) => a.start - b.start,
  )) {
    if (start < offset || start >= end || end > text.length) continue;
    parts.push(formatted(offset, start, false));
    const wrapped =
      end - start > 4 &&
      text.startsWith("([", start) &&
      text.startsWith("))", end - 2);
    parts.push(
      <Fragment key={start}>
        {wrapped && <span className={css.syntax}>(</span>}
        <Source
          url={url}
          citation={wrapped}
          label={formatted(
            wrapped ? start + 1 : start,
            wrapped ? end - 1 : end,
            true,
          )}
        />
        {wrapped && <span className={css.syntax}>)</span>}
      </Fragment>,
    );
    offset = end;
  }
  parts.push(formatted(offset, text.length, false));
  return (
    <section className={css.reader}>
      <div className={css.text}>{parts}</div>
      {hasMarkdown && (
        <label className={css.toggle}>
          <input type="checkbox" /> Show Markdown
        </label>
      )}
    </section>
  );
}

const roles = {
  cited: "Cited",
  linked: "Linked",
  fetched: "Fetched",
  returned: "Returned in search",
  domain: "Domain only",
} satisfies Record<AnswerSource["role"], string>;

function groupPages(sources: AnswerSource[]) {
  const pages = new Map<string, AnswerSource[]>();
  for (const entry of sources) {
    const key = entry.page ?? entry.originalUrl ?? entry.host;
    const group = pages.get(key);
    if (group) group.push(entry);
    else pages.set(key, [entry]);
  }
  return [...pages.values()];
}

function PageEvidence({ entries }: { entries: AnswerSource[] }) {
  const first = entries.find((item) => item.role === "cited") ?? entries[0]!;
  const url = first.page;
  const kinds = new Set(entries.map((item) => item.role));
  return (
    <li className={styles.record}>
      <div className={styles.info}>
        <div className={css.roles}>
          <span className={css.host}>{first.host}</span>
          {[...kinds].map((kind) => (
            <span
              key={kind}
              className={kind === "cited" ? styles.good : styles.badge}
            >
              {roles[kind]}
            </span>
          ))}
        </div>
        <strong>
          {url ? <Source url={url} label={first.title || url} /> : first.host}
        </strong>
        {!url && first.originalUrl && <p>Destination unknown</p>}
        {first.originalUrl && (
          <details>
            <summary>Source records ({entries.length})</summary>
            {url && (
              <p>
                Page · <Source url={url} label={url} />
              </p>
            )}
            <ol className={css.sources}>
              {entries.map(
                ({ originalUrl, destination, role, start, end }, i) => (
                  <li key={i}>
                    {roles[role]}
                    {start !== null &&
                      end !== null &&
                      " · Characters " + (start + 1) + "–" + end}
                    {originalUrl && (
                      <p>
                        <Source url={originalUrl} label={originalUrl} />
                      </p>
                    )}
                    {destination && destination !== originalUrl && (
                      <p>
                        Destination ·{" "}
                        <Source url={destination} label={destination} />
                      </p>
                    )}
                  </li>
                ),
              )}
            </ol>
          </details>
        )}
      </div>
    </li>
  );
}

export function Sources({ evidence }: { evidence: SourceEvidence }) {
  const { sources, queries, queryState } = evidence;
  const pages = groupPages(sources);
  const cited = pages.filter((items) =>
    items.some((item) => item.firstCitation),
  );
  const other = pages.filter(
    (items) => !items.some((item) => item.firstCitation),
  );
  const list = (groups: AnswerSource[][]) => (
    <ul className={styles.questions}>
      {groups.map((entries, i) => (
        <PageEvidence entries={entries} key={i} />
      ))}
    </ul>
  );
  return (
    <section className={styles.card}>
      <div className={ui.row}>
        <h2>Sources and evidence</h2>
        <span className={styles.badge}>
          {cited.length} cited {cited.length === 1 ? "page" : "pages"}
        </span>
      </div>
      {cited.length ? list(cited) : <p>No page citations identified.</p>}
      {other.length > 0 && (
        <details>
          <summary>Other sources ({other.length})</summary>
          <p>Only citations with a known page count toward cited pages.</p>
          {list(other)}
        </details>
      )}
      <div>
        <strong>Search queries</strong>
        {queries.length > 0 && (
          <ol className={css.sources}>
            {queries.map((text, i) => (
              <li key={i}>{text}</li>
            ))}
          </ol>
        )}
        {queryState === "no_search" && <p>No search ran.</p>}
        {queryState === "unknown" && <p>Query text unknown.</p>}
        {queryState === "partial" && <p>Some query text was unavailable.</p>}
      </div>
    </section>
  );
}
