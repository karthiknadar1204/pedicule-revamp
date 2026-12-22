import type { CompetitorAnswer, ReportFilters } from "@repo/contracts";
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronDown,
  ExternalLink,
} from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { carry, channels, periodName, type Query } from "../links";
import { displayExcerpt } from "./excerpt";
import ui from "../insights.module.css";
import css from "./competitors.module.css";

type Entry = CompetitorAnswer["results"][number] & { answer: CompetitorAnswer };
export type Comparison = {
  name: string;
  channel: CompetitorAnswer["channel"];
  current: Entry[];
  previous: Entry[];
};

function hasCitationData(entry: Entry) {
  return entry.hasDomains && entry.answer.citations;
}

function hasCitation(entry: Entry) {
  return hasCitationData(entry) && entry.cited;
}

export const outcomes = {
  losses: {
    label: "Losses",
    match: (e: Entry) => e.mentioned && !e.answer.customer,
  },
  both: {
    label: "Co-mentions",
    match: (e: Entry) => e.mentioned && e.answer.customer,
  },
  citationOnly: {
    label: "Citation only",
    match: (e: Entry) => hasCitation(e) && !e.mentioned,
  },
  mentions: { label: "All mentions", match: (e: Entry) => e.mentioned },
  cited: { label: "Owned citations", match: hasCitation },
  ranked: {
    label: "Ranked",
    match: (e: Entry) => e.rank !== null && e.mentioned,
  },
  top: {
    label: "Top three",
    match: (e: Entry) => e.rank !== null && e.rank <= 3 && e.mentioned,
  },
};

type Outcome = keyof typeof outcomes;
const items = Object.keys(outcomes) as Outcome[];

function isCitation(key: Outcome) {
  return key === "citationOnly" || key === "cited";
}

export function outcomeCount(entries: Entry[], key: Outcome) {
  if (!entries.length) return null;
  if (key === "top" && !entries.some(outcomes.ranked.match)) return null;
  if (isCitation(key) && !entries.some(hasCitationData)) return null;
  return entries.filter(outcomes[key].match).length;
}

export function comparisons(answers: CompetitorAnswer[]) {
  const groups = new Map<string, Comparison>();
  for (const answer of answers) {
    for (const result of answer.results) {
      const key = answer.channel + ":" + result.name;
      let group = groups.get(key);
      if (!group) {
        group = {
          name: result.name,
          channel: answer.channel,
          current: [],
          previous: [],
        };
        groups.set(key, group);
      }
      group[answer.period].push({ ...result, answer });
    }
  }
  const losses = (row: Comparison) =>
    row.current.filter(outcomes.losses.match).length;
  return [...groups.values()].sort(
    (a, b) => losses(b) - losses(a) || a.name.localeCompare(b.name),
  );
}

type Props = {
  row: Comparison;
  base: string;
  home: string;
  query: Query;
  company: string;
  filters: ReportFilters;
};

export function Detail({ row, base, home, query, company, filters }: Props) {
  const { name, channel } = row;
  const markets = [
    ...new Set(
      [...row.current, ...row.previous].map((entry) => entry.answer.market),
    ),
  ].sort();
  const selected = query.comparisonMarket;
  if (selected && !markets.includes(selected)) markets.push(selected);
  const matches = (e: Entry) => !selected || selected === e.answer.market;
  const current = row.current.filter(matches);
  const previous = row.previous.filter(matches);
  const comparison =
    filters.previousFrom && filters.previousTo
      ? periodName(filters.previousFrom, filters.previousTo)
      : null;
  const root =
    base + "&" + new URLSearchParams({ rival: name, groupChannel: channel });
  const focus = selected
    ? root + "&comparisonMarket=" + encodeURIComponent(selected)
    : root;
  const active =
    items.find((key) => query.outcomeView === key) ??
    items.find((key) => current.some(outcomes[key].match)) ??
    items.find((key) => previous.some(outcomes[key].match)) ??
    "losses";
  const view = outcomes[active];
  const location = focus + "&outcomeView=" + active;
  const clips = current.filter(view.match);
  const oldClips = previous.filter(view.match);
  const questions = new Set(clips.map((e) => e.answer.promptId)).size;
  const citation = isCitation(active);
  const eligible = citation
    ? current.filter(hasCitationData).length
    : current.length;
  const previousEligible = citation
    ? previous.filter(hasCitationData).length
    : previous.length;
  const compareMarket = (market: string | null) =>
    carry(
      market ? root + "&comparisonMarket=" + encodeURIComponent(market) : root,
      query,
      ["outcomeView"],
    );
  return (
    <section className={ui.stack}>
      <div className={ui.spread}>
        <Link prefetch={false} className={css.back} href={home}>
          <ArrowLeft size={14} aria-hidden /> All competitors
        </Link>
        <Link
          prefetch={false}
          className={buttonVariants({ variant: "outline", size: "sm" })}
          href={base + "&tab=claims&rival=" + encodeURIComponent(name)}
        >
          View claims <ArrowUpRight aria-hidden />
        </Link>
      </div>
      <div className={ui.spread}>
        <div>
          <h2 className={css.title}>{name}</h2>
          <p className={ui.muted}>
            {channels[channel]} · {eligible} eligible{" "}
            {eligible === 1 ? "answer" : "answers"}
          </p>
        </div>
        {markets.length > 1 ? (
          <nav className={css.modes} aria-label="Compare markets">
            <Link
              className={css.tab}
              href={compareMarket(null)}
              prefetch={false}
              aria-current={!selected ? "page" : undefined}
            >
              All markets
            </Link>
            {markets.map((market) => (
              <Link
                key={market}
                className={css.tab}
                href={compareMarket(market)}
                prefetch={false}
                aria-current={market === selected ? "page" : undefined}
              >
                {market}
              </Link>
            ))}
          </nav>
        ) : (
          <span className={ui.tag}>{markets[0]}</span>
        )}
      </div>
      <nav className={css.measures} aria-label="Competitor outcomes">
        {items.map((key) => {
          const item = outcomes[key];
          return (
            <Link
              key={key}
              className={css.measure}
              href={focus + "&outcomeView=" + key}
              prefetch={false}
              aria-label={item.label}
              aria-current={key === active ? "page" : undefined}
            >
              <span>{item.label}</span>
              <strong>{outcomeCount(current, key) ?? "—"}</strong>
              {comparison && previous.length > 0 && (
                <small>Was {outcomeCount(previous, key) ?? "—"}</small>
              )}
            </Link>
          );
        })}
      </nav>
      <section className={ui.card}>
        <div className={ui.bar}>
          <div>
            <h2>{view.label}</h2>
            <p className={ui.muted}>
              {outcomeCount(current, active) !== null ? (
                <>
                  {clips.length} of {eligible}{" "}
                  {eligible === 1 ? "answer" : "answers"} · {questions} distinct{" "}
                  {questions === 1 ? "question" : "questions"}
                </>
              ) : current.length ? (
                "No comparable data"
              ) : (
                "No eligible answers"
              )}
            </p>
          </div>
          <span className={ui.muted}>
            {periodName(filters.from, filters.to)}
          </span>
        </div>
        {active === "losses" && (
          <p className={ui.detail + " " + ui.muted}>
            Answers naming {name} without mentioning {company}.
          </p>
        )}
        {citation && eligible < current.length && (
          <p className={ui.detail + " " + ui.muted}>
            {current.some((e) => e.hasDomains)
              ? `Only ${eligible} of ${current.length} answers have both a tracked domain and complete citation data.`
              : "No tracked domain for this competitor in the selected answers."}
          </p>
        )}
        <Evidence rows={clips} location={location} />
        {citation && (
          <IncompleteCitations
            rows={current}
            location={location}
            only={active === "citationOnly"}
          />
        )}
      </section>
      {comparison && (
        <details className={ui.card} open={query.period === "previous"}>
          <summary className={ui.bar}>
            <strong className={ui.row}>
              <ChevronDown size={14} aria-hidden /> Previous period ·{" "}
              {outcomeCount(previous, active) !== null
                ? oldClips.length +
                  " of " +
                  previousEligible +
                  (previousEligible === 1 ? " answer" : " answers")
                : previous.length
                  ? "No comparable data"
                  : "No eligible answers"}
            </strong>
            <span className={ui.muted}>{comparison}</span>
          </summary>
          <Evidence rows={oldClips} location={location} />
          {citation && (
            <IncompleteCitations
              rows={previous}
              location={location}
              only={active === "citationOnly"}
            />
          )}
        </details>
      )}
    </section>
  );
}

function IncompleteCitations({
  rows,
  location,
  only,
}: {
  rows: Entry[];
  location: string;
  only: boolean;
}) {
  const partial = rows.filter(
    (entry) =>
      entry.hasDomains &&
      !entry.answer.citations &&
      entry.cited &&
      entry.url &&
      (!only || !entry.mentioned),
  );
  if (!partial.length) return null;
  return (
    <details>
      <summary className={ui.bar}>
        <strong className={ui.row}>
          <ChevronDown size={14} aria-hidden /> Incomplete citations ·{" "}
          {partial.length}
        </strong>
        <span className={ui.muted}>Excluded from citation counts</span>
      </summary>
      <Evidence rows={partial} location={location} />
    </details>
  );
}

function Evidence({ rows, location }: { rows: Entry[]; location: string }) {
  if (!rows.length)
    return <p className={ui.detail + " " + ui.muted}>No matching answers.</p>;
  return (
    <ol className={css.evidence}>
      {rows.map(({ answer, excerpt, rank, url, mentioned, cited }) => {
        const link = url ? URL.parse(url) : null;
        const args = new URLSearchParams({
          origin: "competitors",
          promptIdDetail: answer.promptId,
          observationId: answer.observationId,
          period: answer.period,
        });
        return (
          <li key={answer.observationId}>
            <div className={ui.spread}>
              <Link
                prefetch={false}
                className={css.question}
                href={
                  location.replace("/competitors?", "/prompts?") + "&" + args
                }
              >
                {answer.question} <ArrowUpRight size={14} aria-hidden />
              </Link>
              <div className={ui.row}>
                <span
                  className={mentioned && !answer.customer ? ui.loss : ui.tag}
                >
                  {!mentioned
                    ? "Citation only"
                    : answer.customer
                      ? "Co-mention"
                      : "Loss"}
                </span>
                {rank !== null && <span className={ui.tag}>Rank {rank}</span>}
              </div>
            </div>
            {excerpt && (
              <blockquote className={css.excerpt}>
                {displayExcerpt(excerpt)}
              </blockquote>
            )}
            <div className={css.meta}>
              <span>
                {answer.assistant} · Search {answer.search ? "on" : "off"} ·{" "}
                {answer.market} · {answer.day}
              </span>
              {cited &&
                link &&
                (link.protocol === "https:" || link.protocol === "http:") &&
                !link.username &&
                !link.password && (
                  <a
                    className={css.back}
                    href={link.href}
                    rel="noopener noreferrer nofollow"
                    target="_blank"
                  >
                    {link.hostname}
                    {!answer.citations && " · Incomplete citations"}{" "}
                    <ExternalLink size={12} aria-hidden />
                  </a>
                )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
