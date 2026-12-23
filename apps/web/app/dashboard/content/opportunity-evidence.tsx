import type {
  ContentBrief,
  Opportunity,
  OpportunityQuestion,
  OpportunityReport,
} from "@repo/contracts";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { periodName } from "../../insights/links";
import { Outside } from "../../insights/sources/common";
import { PagePreview } from "../page-preview";

function number(value: number | null) {
  return value === null
    ? "—"
    : value.toLocaleString("en", { maximumFractionDigits: 2 });
}

function date(value: string) {
  return new Date(value).toLocaleDateString("en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function Section({
  title,
  caption,
  children,
}: {
  title: string;
  caption?: string;
  children: ReactNode;
}) {
  return (
    <section className="grid min-w-0 grid-cols-1 gap-2 border-t pt-4">
      <div>
        <h3 className="text-sm">{title}</h3>
        {caption && (
          <p className="text-xs leading-5 text-muted-foreground">{caption}</p>
        )}
      </div>
      {children}
    </section>
  );
}

type Period = Pick<ContentBrief, "from" | "to" | "timeZone">;

function BuyerQuestion({
  question,
  scope,
  period,
}: {
  question: OpportunityQuestion;
  period: Period | undefined;
  scope: string;
}) {
  const {
    answers,
    misses,
    markets,
    targets,
    recommended,
    lostCitations,
    observationIds,
  } = question;
  return (
    <li className="grid gap-1">
      <strong>{question.text}</strong>
      <p className="text-muted-foreground">
        {answers
          ? `${misses} of ${answers} AI answers omitted the brand · ${targets} ${targets === 1 ? "target" : "targets"} · ${markets.join(", ")}`
          : "No eligible AI answers yet."}
      </p>
      {recommended.length > 0 && (
        <p>AI recommended {recommended.join(", ")}.</p>
      )}
      {lostCitations > 0 && (
        <p>
          {lostCitations} lost {lostCitations === 1 ? "citation" : "citations"}
        </p>
      )}
      {question.targetUrl && (
        <div>
          Target page · <Outside href={question.targetUrl} />
        </div>
      )}
      {observationIds.length > 0 && (
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          {observationIds.map((id, i) => (
            <Link
              key={id}
              target="_blank"
              rel="noopener"
              prefetch={false}
              className="inline-flex items-center gap-1 text-chart-1 hover:underline"
              href={
                "/prompts?" +
                scope +
                "&" +
                new URLSearchParams({
                  cohort: "all",
                  ...(period && {
                    from: period.from,
                    to: period.to,
                    timeZone: period.timeZone,
                  }),
                  promptIdDetail: question.id,
                  observationId: id,
                })
              }
            >
              Answer {i + 1}
              <span className="sr-only"> (opens in a new tab)</span>
              <ArrowUpRight aria-hidden className="size-3" />
            </Link>
          ))}
        </div>
      )}
    </li>
  );
}

export function Evidence({
  scope,
  topic,
  data,
  showScore,
  period,
}: {
  period?: Period;
  scope: string;
  topic: Opportunity;
  data: Pick<
    OpportunityReport,
    "country" | "researchedAt" | "crawledAt" | "searchThrough" | "rating"
  >;
  showScore: boolean;
}) {
  const { questions, pages, keywords, search, sources, factors } = topic;
  const { country, researchedAt, crawledAt, searchThrough, rating } = data;
  const measured = keywords.some(
    (k) => k.volume !== null || k.difficulty !== null || k.checkedAt !== null,
  );
  return (
    <>
      {showScore && (
        <Section
          title="Priority score"
          caption={
            rating !== null ? "Domain strength " + rating + "/100" : undefined
          }
        >
          <dl className="grid gap-2">
            {factors.map(({ label, points, reason }) => (
              <div
                className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3"
                key={label}
              >
                <dt>
                  <strong>{label}</strong>{" "}
                  <span className="text-muted-foreground">{reason}</span>
                </dt>
                <dd>{number(points)}</dd>
              </div>
            ))}
            <div className="flex justify-between gap-2 border-t pt-2 font-medium">
              <dt>Total</dt>
              <dd>{number(topic.score)} pts</dd>
            </div>
          </dl>
        </Section>
      )}
      {pages.length > 0 && (
        <Section
          title="Website pages"
          caption={crawledAt ? "Scanned " + date(crawledAt) : undefined}
        >
          {pages.map(({ url, title, evidence }) => (
            <div key={url} className="grid gap-1">
              <strong>{title}</strong>
              <PagePreview url={url} scope={scope} />
              {evidence && (
                <p className="border-l-2 pl-3 text-muted-foreground">
                  {evidence}
                </p>
              )}
            </div>
          ))}
        </Section>
      )}
      {questions.length > 0 && (
        <Section
          title="Buyer questions"
          caption={
            period
              ? "AI answers across all markets · " +
                periodName(period.from, period.to)
              : "AI answers from the past 30 days across all markets"
          }
        >
          <ul className="grid gap-4">
            {questions.map((question) => (
              <BuyerQuestion
                key={question.id}
                question={question}
                period={period}
                scope={scope}
              />
            ))}
          </ul>
        </Section>
      )}
      {keywords.length > 0 && (
        <Section
          title="Keyword demand"
          caption={
            measured
              ? `DataForSEO · ${country}${researchedAt ? " · " + date(researchedAt) : ""} · A dash means the metric is unavailable.`
              : `No search volume or difficulty data available for ${country}.`
          }
        >
          <ul className="grid gap-2">
            {keywords.map(
              ({
                keyword,
                intent,
                volume,
                difficulty,
                position,
                checkedAt,
              }) => (
                <li key={keyword}>
                  <strong>{keyword}</strong>
                  <span className="capitalize text-muted-foreground">
                    {intent && " · " + intent}
                  </span>
                  {measured && (
                    <p className="text-muted-foreground">
                      {number(volume)} monthly searches · Difficulty{" "}
                      {number(difficulty)}
                      {checkedAt &&
                        " · " +
                          (position === null
                            ? "Outside results"
                            : "Google #" + position)}
                    </p>
                  )}
                </li>
              ),
            )}
          </ul>
        </Section>
      )}
      {search.length > 0 && (
        <Section
          title="Google Search Console"
          caption={
            country +
            " · 28 days" +
            (searchThrough ? " through " + date(searchThrough) : "")
          }
        >
          {search.map(({ query, page, clicks, impressions, position }) => (
            <div key={JSON.stringify([query, page])}>
              <strong>{query}</strong>
              <p className="text-muted-foreground">
                {number(impressions)} impressions · {number(clicks)} clicks ·
                Average position {number(position)}
              </p>
              <Outside href={page} />
            </div>
          ))}
        </Section>
      )}
      {sources.length > 0 && (
        <Section title="External sources">
          {sources.map(({ title, url, position }) => (
            <div key={url}>
              {position !== null && <span className="mr-2">#{position}</span>}
              <Outside href={url} label={title || url} />
            </div>
          ))}
        </Section>
      )}
    </>
  );
}
