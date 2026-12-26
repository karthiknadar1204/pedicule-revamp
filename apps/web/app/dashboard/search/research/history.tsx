import type { ResearchDashboard, ResearchReport } from "@repo/contracts";
import { CheckCircle2, CircleAlert, LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Modal } from "../../modal";
import { time, usd } from "../../providers/format";
import { amount } from "../performance";

export const active = (run: ResearchReport) =>
  run.status === "queued" || run.status === "running";

export function description(run: ResearchReport) {
  const mode = run.shadow
    ? "Comparison"
    : run.scheduled
      ? "Scheduled"
      : "One-time";
  return [
    time(run.createdAt),
    mode,
    run.policy === "v2" ? "V2" : "Default",
  ].join(" · ");
}

export function Charge({ run }: { run: ResearchReport }) {
  return <ReceiptTotal receipts={run.receipts} />;
}

function ReceiptTotal({ receipts }: { receipts: ResearchReport["receipts"] }) {
  const fresh = receipts.filter((r) => !r.cached);
  const cached = receipts.length - fresh.length;
  const total = fresh.reduce((n, row) => n + (row.costMicros ?? 0), 0);
  const unknown = fresh.filter((row) => row.costMicros === null).length;
  return (
    <span className="text-xs text-muted-foreground">
      {usd(total)} recorded · {cached} cached
      {unknown > 0 &&
        " · " + unknown + (unknown === 1 ? " unknown cost" : " unknown costs")}
    </span>
  );
}

export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-2 gap-4 text-sm tabular-nums sm:grid-cols-3">
      {rows.map(([name, value]) => (
        <div key={name}>
          <dt className="text-xs text-muted-foreground">{name}</dt>
          <dd className="mt-1 font-medium">{value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

export function RunStatus({ run }: { run: ResearchReport }) {
  return (
    <Badge
      role="status"
      className="capitalize"
      variant={run.status === "failed" ? "destructive" : "secondary"}
    >
      {active(run) ? (
        <LoaderCircle className="animate-spin" />
      ) : run.status === "completed" ? (
        <CheckCircle2 />
      ) : (
        <CircleAlert />
      )}
      {run.status}
    </Badge>
  );
}

export function RunDetails({
  run,
  close,
}: {
  run: ResearchReport;
  close: () => void;
}) {
  const providers = [...new Set(run.receipts.map((row) => row.provider))];
  return (
    <Modal wide title="Research details" close={close} pending={false}>
      <div className="grid gap-1">
        <span className="text-sm">{description(run)}</span>
        <div className="flex flex-wrap items-center gap-2">
          <RunStatus run={run} />
          {run.finishedAt && "Finished " + time(run.finishedAt)}
        </div>
        {run.reason && <p>{run.reason}</p>}
        {run.shadow && (
          <p>
            This comparison left the project’s ideas unchanged.
            {run.ignoreDead && " It retried previously unproductive searches."}
          </p>
        )}
      </div>
      <Facts
        rows={[
          ["Market", run.country + " · " + run.language],
          [
            "Search Console days",
            run.shadow ? "Skipped" : amount(run.searchDays),
          ],
          [
            "Search Console slots",
            run.shadow ? "Skipped" : amount(run.searchRoom),
          ],
          ["Keyword measurements", amount(run.measured)],
          ["Passed scoring", amount(run.passed)],
          ["Ranking shortlist", amount(run.shortlist.length)],
        ]}
      />
      {run.discovery && (
        <div className="grid gap-3 border-t pt-4">
          <h3>How the search narrowed</h3>
          <Facts
            rows={[
              ["AI suggestions", amount(run.discovery.proposed)],
              ["Suggestions with data", amount(run.discovery.measured)],
              ["Initial searches", amount(run.discovery.seeds)],
              ["Wider searches", amount(run.discovery.wider)],
              [
                "Difficulty recovered",
                amount(run.discovery.difficultyRecovered) +
                  " / " +
                  amount(run.discovery.difficultyAsked),
              ],
              ["AI reviews", amount(run.discovery.judged)],
            ]}
          />
          {run.discovery.thin && (
            <p className="text-sm text-muted-foreground">
              Few terms met the initial demand and difficulty criteria.
            </p>
          )}
          {run.discovery.stopped && run.discovery.stopped !== run.reason && (
            <p className="text-sm text-muted-foreground">
              {run.discovery.stopped}
            </p>
          )}
        </div>
      )}
      {run.shortlist.length > 0 && (
        <div className="grid gap-2 border-t pt-4">
          <h3>Before competition analysis</h3>
          <ol className="list-inside list-decimal space-y-1 text-sm">
            {run.shortlist.map((keyword, i) => (
              <li key={i}>{keyword}</li>
            ))}
          </ol>
        </div>
      )}
      {run.deadSeeds.length > 0 && (
        <section className="grid gap-2 border-t pt-4">
          <h3>Unproductive searches</h3>
          <p>{run.deadSeeds.join(" · ")}</p>
        </section>
      )}
      <section className="grid gap-2 border-t pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3>Provider activity</h3>
          <Charge run={run} />
        </div>
        {!run.receipts.length && <p>No requests recorded.</p>}
        {providers.length > 1 && (
          <Facts
            rows={providers.map((provider) => [
              provider,
              <ReceiptTotal
                key={provider}
                receipts={run.receipts.filter(
                  (row) => row.provider === provider,
                )}
              />,
            ])}
          />
        )}
        <ul className="divide-y text-sm">
          {run.receipts.map((r, i) => (
            <li
              key={i}
              className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 py-3"
            >
              <span className="font-medium">
                {r.provider} · {r.key}
              </span>
              <span className="text-right tabular-nums">
                {r.cached ? (
                  <Badge variant="outline">Cached</Badge>
                ) : r.costMicros === null ? (
                  "Unknown cost"
                ) : (
                  usd(r.costMicros)
                )}
              </span>
              <span className="col-span-full text-xs text-muted-foreground">
                {r.status}
                {r.id && " · " + r.id}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </Modal>
  );
}

export function Readiness({
  data,
  close,
}: {
  data: ResearchDashboard;
  close: () => void;
}) {
  const { readiness: r, schedule } = data;
  return (
    <Modal title="Research readiness" close={close} pending={false}>
      <div className="grid gap-2">
        <h3>{r.blockers.length ? "Setup required" : "Ready for research"}</h3>
        {r.blockers.map((reason, i) => (
          <p key={i}>{reason}</p>
        ))}
        {r.blockers.length > 0 && !r.comparisonBlockers.length && (
          <p>One-time comparisons are available.</p>
        )}
      </div>
      <Facts
        rows={[
          ["Scanned pages", amount(r.pages)],
          ["Search Console days", amount(r.searchDays)],
          ["Tracked keywords", amount(r.tracked)],
          ["Measured", amount(r.measured)],
          ["Previous refusals", amount(r.rejected)],
          ["Articles per week", amount(schedule.articlesPerWeek)],
          ["Approved ideas", amount(r.approved) + " / " + amount(r.target)],
          ["Total ideas", amount(r.inventory) + " / " + amount(r.backlog)],
          ["Ideas needed", amount(Math.max(0, r.backlog - r.inventory))],
        ]}
      />
      <div className="grid gap-1 border-t pt-4">
        <h3>Schedule {schedule.enabled ? "on" : "off"}</h3>
        {schedule.enabled && schedule.nextAt && (
          <p>Next check · {time(schedule.nextAt)}</p>
        )}
        {r.backoffUntil && (
          <p>Wider searches paused until {time(r.backoffUntil)}.</p>
        )}
        <p>
          Research checks existing ideas, published pages and Search Console
          demand before buying more keyword data.
        </p>
      </div>
    </Modal>
  );
}
