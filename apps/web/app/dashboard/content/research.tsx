import {
  researchMinimum,
  type QueueItem,
  type ResearchFact,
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
  facts: ResearchFact[];
}) {
  const [expanded, setExpanded] = useState(false);
  const preview = 3;
  return (
    <article className="grid min-w-0 grid-cols-1 gap-3">
      <Source source={source} />
      {(expanded ? facts : facts.slice(0, preview)).map(({ quote, kind }) => (
        <figure key={quote} className="grid gap-1 border-l-2 pl-3">
          <figcaption className="text-xs text-muted-foreground capitalize">
            {kind}
          </figcaption>
          <blockquote>{quote}</blockquote>
        </figure>
      ))}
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

function Results({ sheet, active }: { sheet: ResearchSheet; active: boolean }) {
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
    facts: facts.filter((fact) => fact.url === source.url),
  }));
  const support = grouped.filter((group) => group.facts.length);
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
            status={expired ? "expired" : sheet.status}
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
        ) : sheet.status === "ready" ? (
          <>
            <strong>
              {facts.length} verified quotes from {support.length} sources
            </strong>
            <p className="text-xs text-muted-foreground">
              Research requires at least {researchMinimum.facts} relevant quotes
              across {researchMinimum.sources} sources.
            </p>
          </>
        ) : (
          sheet.reasons.map((reason) => <p key={reason}>{reason}</p>)
        )}
      </Card>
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
}: {
  active: boolean;
  item: QueueItem;
  sheet: ResearchSheet | undefined;
}) {
  const running = active && item.state === "selected";
  if (sheet)
    return <Results key={sheet.createdAt} sheet={sheet} active={running} />;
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
