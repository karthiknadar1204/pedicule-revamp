import {
  externalEvidence,
  researchMinimum,
  type QueueItem,
  type ResearchFact,
  type ResearchDetails,
  type ResearchSheet,
  type ResearchSource,
} from "@repo/contracts";
import { CircleCheck, Clock3, LoaderCircle, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Observed, Outside } from "../../insights/sources/common";
import { Section } from "./opportunity-evidence";

type Status = NonNullable<QueueItem["research"]>;

const states = {
  pending: ["Research queued", Clock3, "text-muted-foreground"],
  researching: ["Checking sources", LoaderCircle, "text-chart-2"],
  ready: ["Research ready", CircleCheck, "text-chart-3"],
  insufficient: ["More evidence needed", TriangleAlert, "text-chart-4"],
  expired: ["Research expired", Clock3, "text-chart-4"],
} as const;

export function ResearchBadge({
  status,
  active,
}: {
  status: Status;
  active: boolean;
}) {
  if (!active && (status === "pending" || status === "researching"))
    return null;
  const [label, Icon, color] = states[status];
  return (
    <Badge variant="secondary" className={color}>
      <Icon
        aria-hidden
        className={
          status === "researching" ? "motion-safe:animate-spin" : undefined
        }
      />
      {label}
    </Badge>
  );
}

const origins = {
  owned: "Your website",
  search: "Search result",
  citation: "AI citation",
};

function Source({ source }: { source: ResearchSource }) {
  const { kind, position, title, url, finalUrl, retrievedAt, error } = source;
  return (
    <div className="grid gap-1">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <Badge variant="outline">
          {origins[kind]}
          {position !== null && " #" + position}
        </Badge>
        <span>
          {error ? "Attempted" : "Retrieved"} <Observed date={retrievedAt} />
        </span>
      </div>
      {title && <strong>{title}</strong>}
      <div>
        <Outside href={url} />
      </div>
      {finalUrl && finalUrl !== url && (
        <div className="text-[13px] text-muted-foreground">
          Redirected to <Outside href={finalUrl} />
        </div>
      )}
    </div>
  );
}

function Quotes({
  source,
  facts,
}: {
  source: ResearchSource;
  facts: (ResearchFact & { id: number })[];
}) {
  const [expanded, setExpanded] = useState(false);
  const preview = 3;
  return (
    <article className="grid min-w-0 grid-cols-1 gap-3">
      <Source source={source} />
      {(expanded ? facts : facts.slice(0, preview)).map(
        ({ quote, kind, claim, support, id }) => (
          <figure key={quote} className="grid gap-1 border-l-2 pl-3">
            <figcaption className="text-xs text-muted-foreground capitalize">
              #{id} · {kind}
              {support && support > 1 ? " · " + support + " sources" : ""}
            </figcaption>
            {claim && claim !== quote && <p>{claim}</p>}
            <blockquote className="text-muted-foreground">{quote}</blockquote>
          </figure>
        ),
      )}
      {facts.length > preview && (
        <Button
          className="w-fit"
          size="xs"
          variant="secondary"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Show less" : "Show all " + facts.length + " quotes"}
        </Button>
      )}
    </article>
  );
}

const issues = {
  conflict: "Conflicting evidence",
  unsupported: "Unsupported",
  irrelevant: "Unrelated",
};

function PlanReview({ reviews }: Pick<ResearchDetails, "reviews">) {
  const [history, setHistory] = useState(false);
  const current = reviews.at(-1);
  if (!current) return null;
  const earlier = reviews.slice(0, -1);
  return (
    <Section
      title="Plan review"
      caption={earlier.length ? "Revised after review" : "Independent review"}
    >
      <p>{current.reason}</p>
      {!!current.unjudged?.length && (
        <div className="grid gap-2">
          <Badge variant="outline">Limited comparison</Badge>
          <p className="text-muted-foreground">
            The sources shared too few headings to assess {current.unjudged.map(s=>s.toLowerCase()).join(" or ")}.
          </p>
        </div>
      )}
      {!!current.repairs?.length && (
        <p className="text-xs text-muted-foreground">{current.repairs.join(" ")}</p>
      )}
      {!!current.problems.length && (
        <ul className="list-disc pl-5 text-muted-foreground">
          {current.problems.map((problem, i) => (
            <li key={i}>{problem}</li>
          ))}
        </ul>
      )}
      {!!earlier.length && (
        <Button
          className="w-fit"
          size="xs"
          variant="secondary"
          aria-expanded={history}
          onClick={() => setHistory((open) => !open)}
        >
          {history ? "Hide earlier feedback" : "Show earlier feedback"}
        </Button>
      )}
      {history &&
        earlier.map((review, i) => (
          <div
            key={i}
            className="grid gap-1 border-l-2 pl-3 text-muted-foreground"
          >
            <p>{review.reason}</p>
            <ul className="list-disc pl-5">
              {review.problems.map((problem, index) => (
                <li key={index}>{problem}</li>
              ))}
            </ul>
          </div>
        ))}
    </Section>
  );
}

function Analysis({ details }: { details: ResearchDetails }) {
  const [expanded, setExpanded] = useState(false);
  const {
    coverage,
    medianWords,
    reviews,
    gaps,
    peopleAlsoAsk,
    relatedSearches,
  } = details;
  return (
    <>
      <PlanReview reviews={reviews} />
      {!!coverage.length && (
        <Section
          title="External coverage"
          caption={
            coverage.length +
            (coverage.length === 1 ? " supporting page" : " supporting pages") +
            (medianWords
              ? " · " +
                medianWords.toLocaleString("en-US") +
                " words at the median"
              : "")
          }
        >
          {!!details.sharedTopics?.length && (
            <p>Common topics · {details.sharedTopics.join(" · ")}</p>
          )}
          {!!details.reusedFacts && (
            <p className="text-xs text-muted-foreground">
              Reused {details.reusedFacts} verified quotes for the same keyword, language and market.
            </p>
          )}
          {gaps.length > 0 && (
            <ul className="grid list-disc gap-1 pl-5">
              {gaps.map((gap, i) => (
                <li key={i}>{gap}</li>
              ))}
            </ul>
          )}
          <Button
            className="w-fit"
            size="xs"
            variant="secondary"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? "Hide page details" : "Show page details"}
          </Button>
          {expanded &&
            coverage.map((page) => (
              <div className="grid gap-1" key={page.url}>
                <div>
                  <Outside href={page.url} label={page.title} />
                  {page.rival && (
                    <Badge variant="secondary" className="ml-2">
                      Competitor
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  {page.words.toLocaleString("en-US")} words
                </p>
                {!!page.headings.length && <p>{page.headings.join(" · ")}</p>}
              </div>
            ))}
        </Section>
      )}
      {!!peopleAlsoAsk.length && (
        <Section title="People also ask">
          {peopleAlsoAsk.map((q) => (
            <p key={q}>{q}</p>
          ))}
        </Section>
      )}
      {!!relatedSearches.length && (
        <Section title="Related searches">
          <p>{relatedSearches.join(" · ")}</p>
        </Section>
      )}
    </>
  );
}

function Results({ sheet, active, domain }: { sheet: ResearchSheet; active: boolean; domain:string|null }) {
  const router = useRouter();
  const { facts, sources, expiresAt } = sheet;
  const [now, setNow] = useState(() => Date.now());
  const remaining = Date.parse(expiresAt) - now;
  useEffect(() => {
    if (remaining <= 0) return;
    const timer = setTimeout(
      () => {
        setNow(Date.now());
        router.refresh();
      },
      Math.min(remaining, 2_000_000_000),
    );
    return () => clearTimeout(timer);
  }, [remaining, router]);

  const expired = remaining <= 0;
  const grouped = sources.map((source) => ({
    source,
    facts: facts.flatMap((fact, i) =>
      fact.url === source.url ? [{ ...fact, id: i + 1 }] : [],
    ),
  }));
  const support = grouped.filter((group) => group.facts.length);
  const external = externalEvidence(sheet,domain);
  const unavailable = sources.filter((source) => source.error);
  const claims = sheet.issues.filter((issue) => issue.kind !== "irrelevant");
  const excluded = grouped.filter(
    (group) => !group.source.error && !group.facts.length,
  );
  return (
    <div className="grid grid-cols-1 gap-5">
      <Card size="sm" className="gap-2 px-4" role="status">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ResearchBadge
            active={active}
            status={expired ? "expired" : external.ready ? sheet.status : "insufficient"}
          />
          <span className="text-xs text-muted-foreground">
            {expired ? "Expired" : "Expires"} <Observed date={expiresAt} />
          </span>
        </div>
        {expired ? (
          <p>
            This research is too old to use.
            {active && " Sources will be checked again automatically."}
          </p>
        ) : sheet.status === "ready" && external.ready ? (
          <>
            <strong>
              {facts.length} verified quotes from {support.length} sources
            </strong>
            <p className="text-xs text-muted-foreground">
              {external.facts} external facts across {external.sources} pages.
              Your site provides separate product evidence.
            </p>
          </>
        ) : (
          sheet.reasons.length ? sheet.reasons.map((reason) => <p key={reason}>{reason}</p>) :
          <p>This earlier research needs {researchMinimum.facts} external facts from at least {researchMinimum.sources} pages before writing.</p>
        )}
      </Card>
      {!expired && sheet.details && <Analysis details={sheet.details} />}
      {!expired && !sheet.details && sheet.status === "ready" && (
        <p className="text-muted-foreground">
          Your agent can use these preliminary quotes. Automatic writing
          requires a reviewed plan from AI analysis.
        </p>
      )}
      {!expired && sheet.contribution && (
        <Section title="What to add">
          <p>{sheet.contribution}</p>
        </Section>
      )}
      {support.length > 0 && (
        <Section
          title={expired ? "Previous quotes" : "Verified quotes"}
          caption="Each excerpt matched the page text when retrieved."
        >
          <div className="grid grid-cols-1 gap-5 pt-1">
            {support.map((group) => (
              <Quotes key={group.source.url} {...group} />
            ))}
          </div>
        </Section>
      )}
      {claims.length > 0 && (
        <Section
          title="Excluded claims"
          caption="These claims cannot be used in the article."
        >
          <ul className="grid gap-4">
            {claims.map(({ kind, reason, url, quote }, index) => (
              <li className="grid gap-1" key={index}>
                <Badge variant="secondary" className="text-chart-4">
                  {issues[kind]}
                </Badge>
                <p>{reason}</p>
                {quote && (
                  <blockquote className="border-l-2 pl-3 text-muted-foreground">
                    {quote}
                  </blockquote>
                )}
                {url && (
                  <div>
                    <Outside href={url} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {unavailable.length > 0 && (
        <Section title="Unavailable sources">
          {unavailable.map((source) => (
            <div className="grid gap-1 py-1" key={source.url}>
              <Source source={source} />
              <p className="text-chart-4">{source.error}</p>
            </div>
          ))}
        </Section>
      )}
      {excluded.length > 0 && (
        <Section
          title="Other pages checked"
          caption="No supporting quotes were kept from these pages."
        >
          {excluded.map(({ source }) => (
            <Source key={source.url} source={source} />
          ))}
        </Section>
      )}
      <p className="text-xs text-muted-foreground">
        Research saved <Observed date={sheet.createdAt} />
      </p>
    </div>
  );
}

export function Research({
  active,
  item,
  sheet,
  domain,
}: {
  active: boolean;
  item: QueueItem;
  sheet: ResearchSheet | undefined;
  domain:string|null;
}) {
  const running = active && item.state === "selected";
  if (sheet)
    return <Results key={sheet.createdAt} sheet={sheet} active={running} domain={domain} />;
  if (!running)
    return (
      <p className="text-muted-foreground">
        No research was saved for this brief.
        {item.state === "paused" && " Resume the brief to check sources."}
        {item.state === "selected" && " Automation is off."}
      </p>
    );
  return (
    <Card role="status" className="gap-2 px-4">
      <ResearchBadge
        active
        status={item.research === "researching" ? "researching" : "pending"}
      />
      <p>
        Pedicule checks your website and external sources for supporting quotes.
        You can close this brief while research runs.
      </p>
    </Card>
  );
}
