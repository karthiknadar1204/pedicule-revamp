import {
  answer,
  type ResearchCandidate,
  type ResearchSignal,
} from "@repo/contracts";
import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Modal } from "../../modal";
import { time } from "../../providers/format";
import { amount, rate } from "../performance";
import { SourceLink } from "../keywords/shared";
import { Facts } from "./history";

export const statuses = {
  approved: "Approved",
  pending: "Reserve",
  rejected: "Rejected",
  deferred: "Deferred",
  skipped: "Skipped",
  unresolved: "Unresolved",
} satisfies Record<ResearchCandidate["status"], string>;

const signals = {
  question: "Buyer question",
  missing_brand: "Brand missing",
  competitor: "Competitor recommended",
  missing_citation: "Citation missing",
  insight: "Customer insight",
} satisfies Record<ResearchSignal["kind"], string>;

function SavedAnswer({ path, id }: { path: string; id: string }) {
  const [saved, setSaved] = useState<ReturnType<typeof answer.parse>>();
  const [pending, loading] = useState(false);
  const [failed, fail] = useState(false);
  async function read() {
    loading(true);
    fail(false);
    try {
      const response = await fetch(
        path.replace(/\/research$/, "/answers/") + encodeURIComponent(id),
        { cache: "no-store", redirect: "error" },
      );
      if (!response.ok) throw new Error();
      const data = answer.parse(await response.json());
      if (data.id !== id) throw new Error();
      setSaved(data);
    } catch {
      fail(true);
    } finally {
      loading(false);
    }
  }
  if (!saved)
    return (
      <>
        <Button
          variant="link"
          size="sm"
          className="w-fit px-0"
          disabled={pending}
          onClick={read}
        >
          {pending ? "Loading…" : "Read saved answer"}
        </Button>
        {failed && <p role="alert">The saved answer is unavailable.</p>}
      </>
    );
  return (
    <div className="grid gap-2 rounded-lg bg-muted p-4">
      <span className="text-xs text-muted-foreground">
        {[saved.observedModel, time(saved.observedAt)]
          .filter(Boolean)
          .join(" · ")}
      </span>
      <blockquote className="whitespace-pre-wrap">{saved.text}</blockquote>
      {saved.citations.map((c, i) => (
        <SourceLink key={i} url={c.url}>
          {c.title || c.url}
        </SourceLink>
      ))}
      <Button
        variant="link"
        size="sm"
        className="w-fit px-0"
        onClick={() => setSaved(undefined)}
      >
        Hide answer
      </Button>
    </div>
  );
}

export function Evidence({
  candidate: c,
  close,
  base,
  path,
  shadow,
}: {
  candidate: ResearchCandidate;
  close: () => void;
  base: string;
  path: string;
  shadow: boolean;
}) {
  const { competition } = c;
  return (
    <Modal wide title={c.keyword} pending={false} close={close}>
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge variant="secondary">
            {shadow && "Comparison · "}
            {statuses[c.status]}
          </Badge>
          {c.source === "search" ? "Search Console" : "Keyword discovery"}
          {c.cluster && (
            <Badge
              variant="outline"
              className="h-auto max-w-full whitespace-normal"
            >
              {c.cluster}
            </Badge>
          )}
        </div>
        <p>{c.reason}</p>
      </div>
      <Facts
        rows={[
          ["Monthly searches", amount(c.volume)],
          ["Difficulty", amount(c.difficulty)],
          ["Intent", c.intent],
          ...(c.source === "search"
            ? ([
                ["Impressions", amount(c.impressions)],
                ["Google position", amount(c.position)],
                ["Days seen", amount(c.days)],
              ] satisfies [string, string][])
            : []),
        ]}
      />
      <section className="grid gap-3 border-t pt-4">
        <h3>AI qualification</h3>
        <Facts
          rows={[
            ["Audience fit", rate(c.fit)],
            ["Evergreen potential", rate(c.evergreen)],
            ["Competitor promotion", rate(c.competitor)],
          ]}
        />
      </section>
      <section className="grid gap-3 border-t pt-4">
        <h3>Opportunity ranking</h3>
        <Facts
          rows={[
            ["Before competition", amount(c.shortlist)],
            ["After competition", amount(c.rank)],
            ["Pedicule priority", amount(c.priority)],
          ]}
        />
        {competition && (
          <>
            <Facts
              rows={[
                ["Opportunity score", amount(c.worth)],
                ["Forum results", amount(competition.forums)],
                ["Outdated results", amount(competition.outdated)],
              ]}
            />
            <p>
              {competition.aiOverview
                ? "AI Overview present"
                : "No AI Overview detected"}
            </p>
            <ol className="list-inside list-decimal space-y-1 text-sm">
              {competition.results.map((result, i) => (
                <li key={i}>
                  <SourceLink url={result.url}>
                    {result.title || result.url || "Untitled result"}
                  </SourceLink>
                </li>
              ))}
            </ol>
          </>
        )}
        <p className="text-xs text-muted-foreground">
          A dash means the value was unavailable or this step was skipped.
        </p>
      </section>
      <SignalEvidence items={c.signals} path={path} base={base} />
    </Modal>
  );
}

export function SignalEvidence({
  items,
  path,
  base,
}: {
  items: ResearchSignal[];
  path: string;
  base: string;
}) {
  if (!items.length) return null;
  const distinct = new Set(items.map((signal) => signal.kind)).size;
  return (
    <section className="grid gap-1 border-t pt-4">
      <h3>Pedicule evidence</h3>
      <p>
        {distinct} distinct {distinct === 1 ? "signal type" : "signal types"}{" "}
        matched. Research ranks ideas by the number of distinct signal types.
        Ties keep the original order.
      </p>
      <p className="text-xs text-muted-foreground">
        Answers cover all monitored markets in the 30 days ending on the run
        date.
      </p>
      <ul className="divide-y text-sm">
        {items.map((signal, i) => (
          <li className="grid gap-1 py-3" key={i}>
            <span className="font-medium">{signals[signal.kind]}</span>
            <span>{signal.text}</span>
            {signal.insightId && (
              <Link
                target="_blank"
                rel="noreferrer"
                className="text-primary hover:underline"
                href={
                  base.replace("/dashboard?", "/insights?") +
                  "&proposal=" +
                  encodeURIComponent(signal.insightId)
                }
              >
                Open insight
              </Link>
            )}
            {signal.answerId && (
              <SavedAnswer path={path} id={signal.answerId} />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
