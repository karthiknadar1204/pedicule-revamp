import {
  bestRank,
  domainDifficulty,
  type KeywordReceipt,
  type KeywordDashboard,
  type DomainStrength,
  type KeywordResponse,
} from "@repo/contracts";
import { ChevronRight, History } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableHead,
  TableHeader,
  TableRow,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import { Modal } from "../../modal";
import { useMutation } from "../../mutation";
import { time, usd } from "../../providers/format";
import { amount, dateLabel } from "../performance";
import css from "../readings.module.css";
import { marketName } from "./market";
import { Overview } from "./rankings";
import {
  errors,
  names,
  canReviewSaved,
  SourceLink,
  ReceiptStatus,
  type Actions,
  type OpenRequest,
} from "./shared";

export function Schedule({ path, data, updated, close }: Actions) {
  const { schedule, country, language, readiness } = data;
  const [enabled, setEnabled] = useState(schedule.enabled);
  const [hosts, edit] = useState(schedule.competitors.join("\n"));
  const [review, setReview] = useState(false);
  const { run, error, pending, clearError } = useMutation();
  const competitors = [
    ...new Set(
      hosts
        .toLowerCase()
        .split(/[,\n]/)
        .map((host) => host.trim())
        .filter(Boolean),
    ),
  ];
  function save() {
    run(async (send) => {
      await send(
        path + "/schedule",
        "POST",
        { country, language, enabled, competitors },
        errors,
      );
      updated("Tracking settings saved.", "Rankings");
    });
  }
  return (
    <Modal title="Tracking settings" pending={pending} close={close}>
      <div className="grid gap-4 text-sm">
        <p className="text-muted-foreground">
          {marketName(data)} · {data.tracked.length} tracked
        </p>
        <label className="grid gap-1.5">
          Competitor domains
          <Textarea
            value={hosts}
            onChange={(e) => edit(e.target.value)}
            placeholder="One domain per line"
          />
        </label>
        <p className="text-xs text-muted-foreground">
          Compare up to 20 domains in future checks. Each comparison uses the
          same search results.
        </p>
        <label className="flex items-center gap-2">
          <Checkbox checked={enabled} onCheckedChange={setEnabled} />
          Schedule paid checks
        </label>
        <p>
          Active terms in the top 30 are checked daily. Monday checks cover the
          top 100 and AI Overviews. Dormant terms rotate every four weeks.
        </p>
        {enabled && readiness !== "ready" && (
          <p role="alert">
            Check DataForSEO access before enabling recurring work.
          </p>
        )}
        {!review && error && <p role="alert">{error}</p>}
        <Button
          disabled={
            pending ||
            competitors.length > 20 ||
            (enabled && readiness !== "ready")
          }
          onClick={() =>
            enabled && !schedule.enabled ? setReview(true) : save()
          }
        >
          Save settings
        </Button>
      </div>
      {review && (
        <Modal
          title="Enable scheduled checks?"
          pending={pending}
          confirmation
          close={() => {
            setReview(false);
            clearError();
          }}
        >
          <DialogDescription>
            {marketName(data)} · {data.domain}
          </DialogDescription>
          <p>
            DataForSEO will charge your account for scheduled rank checks,
            deeper confirmations and domain refreshes until you disable this
            schedule. Adding more keywords can increase costs.
          </p>
          {error && <p role="alert">{error}</p>}
          <Button disabled={pending} onClick={save}>
            Enable recurring checks
          </Button>
        </Modal>
      )}
    </Modal>
  );
}

function Strength({ entry }: { entry: DomainStrength }) {
  return (
    <dl className="grid grid-cols-2 gap-4 text-sm tabular-nums md:grid-cols-3">
      {(
        [
          ["Domain rating", entry.rating],
          ["Backlinks", entry.backlinks],
          ["Referring domains", entry.referringDomains],
          ["Referring root domains", entry.referringMainDomains],
          ["Spam score", entry.spamScore],
          ["Target difficulty ceiling", domainDifficulty(entry.rating)],
        ] as const
      ).map(([label, value]) => (
        <div key={label}>
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="text-lg font-medium">{amount(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Domain({
  data,
  request,
}: {
  data: KeywordDashboard;
  request: OpenRequest;
}) {
  const [latest] = data.strength;
  return (
    <section className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3>Domain strength</h3>
          <p className="text-xs text-muted-foreground">
            {data.domain} · Shared across markets
          </p>
        </div>
        {data.canManage && (
          <Button
            variant="outline"
            disabled={data.readiness !== "ready" && !canReviewSaved(data)}
            onClick={() => request("domain", [])}
          >
            Check domain
          </Button>
        )}
      </div>
      {!latest ? (
        <p className="text-muted-foreground">
          No backlink measurements available.
        </p>
      ) : (
        <>
          <Strength entry={latest} />
          {data.firstReferringAt && (
            <p>
              First referring domain seen on {dateLabel(data.firstReferringAt)}.
            </p>
          )}
          <Table className={css.readings + " tabular-nums"}>
            <TableHeader>
              <TableRow>
                {[
                  "Checked",
                  "Rating",
                  "Backlinks",
                  "Referring domains",
                  "Spam score",
                ].map((label) => (
                  <TableHead key={label}>{label}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.strength.map((s) => (
                <TableRow key={s.checkedAt}>
                  <TableCell>{time(s.checkedAt)}</TableCell>
                  <TableCell data-label="Rating">{s.rating}</TableCell>
                  <TableCell data-label="Backlinks">
                    {amount(s.backlinks)}
                  </TableCell>
                  <TableCell data-label="Domains">
                    {amount(s.referringDomains)}
                  </TableCell>
                  <TableCell data-label="Spam">{amount(s.spamScore)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      )}
    </section>
  );
}

export function Receipts({
  rows,
  select,
}: {
  rows: KeywordReceipt[];
  select: (r: KeywordReceipt) => void;
}) {
  const [limit, setLimit] = useState(25);
  if (!rows.length)
    return (
      <p className="text-muted-foreground">
        No DataForSEO requests in this market yet.
      </p>
    );
  return (
    <ul className="divide-y">
      {rows.slice(0, limit).map((r) => (
        <li key={r.id}>
          <Button
            variant="ghost"
            className="h-auto w-full flex-wrap justify-between gap-x-3 gap-y-1 py-3 text-left font-normal whitespace-normal"
            onClick={() => select(r)}
          >
            <span className="grid min-w-0 flex-1 basis-56 gap-1">
              <span className="font-medium">
                {r.input.keywords[0] ?? r.input.domain}
                {r.input.keywords.length > 1 &&
                  " + " + (r.input.keywords.length - 1)}
              </span>
              <span className="text-xs text-muted-foreground">
                {names[r.input.operation]} · {time(r.createdAt)}
              </span>
            </span>
            <span className="inline-flex items-center gap-3">
              <ReceiptStatus receipt={r} />
              <span className="tabular-nums">
                {r.response ? usd(r.response.costMicros) : "—"}
              </span>
              <ChevronRight className="text-muted-foreground" />
            </span>
          </Button>
        </li>
      ))}
      {rows.length > limit && (
        <li>
          <Button variant="ghost" onClick={() => setLimit(limit + 25)}>
            Show more
          </Button>
        </li>
      )}
    </ul>
  );
}

function SearchResults({
  response,
  domain,
}: {
  response: KeywordResponse;
  domain: string;
}) {
  const {
    results,
    aiOverview,
    aiReferences,
    relatedSearches,
    peopleAlsoAsk,
    forumBlocks,
  } = response;
  if (!results) return null;
  const best = bestRank(results, domain);
  return (
    <>
      <h3>Organic results</h3>
      <p className="text-muted-foreground">
        {best
          ? domain + " ranked #" + best.position
          : domain + " did not appear in these results."}
        {forumBlocks != null && " · Forum blocks " + amount(forumBlocks)}
      </p>
      <Overview seen={aiOverview ?? null} references={aiReferences ?? []} />
      {results.map((r) => (
        <div key={r.position} className="flex items-start gap-3">
          <span className="text-muted-foreground tabular-nums">
            {r.position}
          </span>
          <div className="grid gap-1">
            <SourceLink url={r.url}>
              {r.title ?? r.url ?? r.domain ?? "Untitled"}
            </SourceLink>
            <span className="text-xs text-muted-foreground">
              {r.domain}
              {r.publishedAt && " · " + dateLabel(r.publishedAt)}
            </span>
          </div>
        </div>
      ))}
      {[
        { title: "People also ask", items: peopleAlsoAsk },
        { title: "Related searches", items: relatedSearches },
      ].map(({ title, items }) =>
        items?.length ? (
          <section key={title}>
            <h3>{title}</h3>
            <ul className="mt-2 grid gap-1 text-muted-foreground">
              {items.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </section>
        ) : null,
      )}
    </>
  );
}

const sourceNames = {
  manual: "On demand",
  research: "Research",
  daily: "Daily check",
  sweep: "Weekly sweep",
  confirm: "Deep confirmation",
  refresh: "Domain refresh",
};

const receiptMessages: Record<string, string> = {
  INSUFFICIENT_BALANCE: errors.INSUFFICIENT_BALANCE,
  BALANCE_UNAVAILABLE: errors.BALANCE_UNAVAILABLE,
  balance: errors.INSUFFICIENT_BALANCE,
  credentials: "Check website verification and your DataForSEO connection.",
  untracked: "Tracking stopped before this check started.",
  disabled: "Scheduled checks were turned off.",
  interrupted: "The worker stopped before recording a receipt.",
  expired: "The task expired without a confirmed result.",
  invalid:
    "DataForSEO could not process this request. Review the terms and market.",
  transient: "DataForSEO reported a temporary error.",
  unavailable:
    "Check whether your DataForSEO account has access to this service.",
  reviewed: "Closed after checking the provider history.",
};

export function Receipt({
  data,
  path,
  receipt,
  close,
  updated,
  select,
}: Actions & { receipt: KeywordReceipt; select: (keyword: string) => void }) {
  const { input, response, source, id, status, reason } = receipt;
  const issue = reason ?? response?.failure;
  const { run, pending, error, clearError } = useMutation();
  const [providerId, setProviderId] = useState("");
  const [confirm, setConfirm] = useState(false);
  const isRank = input.operation === "rank";
  function resolve(task: string | null) {
    run(async (send) => {
      await send(path + "/resolve", "POST", { id, providerId: task }, errors);
      updated("Receipt updated.", "Activity");
    });
  }
  return (
    <Modal wide title={names[input.operation]} pending={pending} close={close}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <ReceiptStatus receipt={receipt} />
        <Badge variant="outline">{sourceNames[source]}</Badge>
        <span className="text-muted-foreground">{marketName(input)}</span>
      </div>
      <p className="max-h-32 overflow-auto">
        {input.keywords.join(", ") || input.domain}
      </p>
      <dl className="grid grid-cols-2 gap-3 border-y py-4 text-sm">
        <div>
          <dt className="text-muted-foreground">Requested</dt>
          <dd>{time(receipt.createdAt)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Provider cost</dt>
          <dd>
            {response ? usd(response.costMicros) + " USD" : "Unconfirmed"}
          </dd>
        </div>
        {receipt.postedAt && (
          <div>
            <dt className="text-muted-foreground">Posted</dt>
            <dd>{time(receipt.postedAt)}</dd>
          </div>
        )}
        {(isRank ||
          input.operation === "live" ||
          input.operation === "snapshot") && (
          <div>
            <dt className="text-muted-foreground">Search depth</dt>
            <dd>
              {response?.effectiveDepth &&
              response.effectiveDepth !== input.depth
                ? response.effectiveDepth + " of " + input.depth + " requested"
                : input.depth}
            </dd>
          </div>
        )}
        {response?.attempts && response.attempts.length > 1 && (
          <div className="col-span-full">
            <dt className="text-muted-foreground">Provider attempts</dt>
            {response.attempts.map((attempt, i) => (
              <dd key={i} className="mt-1 wrap-anywhere text-xs">
                Top {attempt.depth} · Code {attempt.code} ·{" "}
                {attempt.id ?? "No task ID"}
              </dd>
            ))}
          </div>
        )}
        {response?.id && (
          <div className="col-span-full">
            <dt className="text-muted-foreground">DataForSEO task ID</dt>
            <dd className="select-all font-mono text-xs">{response.id}</dd>
          </div>
        )}
      </dl>
      {issue && (
        <p role={status === "closed" ? "status" : "alert"}>
          {receiptMessages[issue] ?? issue}
        </p>
      )}
      {data.canManage && status === "pending" && (
        <Button
          variant="outline"
          disabled={pending}
          onClick={() =>
            run(async (send) => {
              await send(path + "/collect", "POST", { id }, errors);
              updated(
                "Requested an update for the existing task. No new charge.",
                "Activity",
              );
            })
          }
        >
          <History />
          Check for results
        </Button>
      )}
      {data.canManage && status === "uncertain" && (
        <section className="grid gap-3">
          <p>
            DataForSEO may have accepted this request. Check its task history
            before retrying.
          </p>
          {isRank && (
            <>
              <Input
                aria-label="DataForSEO task ID"
                placeholder="Existing DataForSEO task ID"
                value={providerId}
                onChange={(e) => setProviderId(e.target.value)}
              />
              <Button
                disabled={pending || !providerId.trim()}
                onClick={() => resolve(providerId.trim())}
              >
                Recover existing task
              </Button>
            </>
          )}
          <Button
            disabled={pending}
            variant="outline"
            onClick={() => setConfirm(true)}
          >
            Close after review
          </Button>
        </section>
      )}
      {error && !confirm && <p role="alert">{error}</p>}
      {confirm && (
        <Modal
          title="Close this request?"
          confirmation
          pending={pending}
          close={() => {
            setConfirm(false);
            clearError();
          }}
        >
          <DialogDescription>
            Confirm you checked DataForSEO and found no task to recover. Closing
            allows a new paid request and does not refund any prior charge.
          </DialogDescription>
          {error && <p role="alert">{error}</p>}
          <Button disabled={pending} onClick={() => resolve(null)}>
            I verified the provider history
          </Button>
        </Modal>
      )}
      {response?.metrics && (
        <>
          <h3>Measured keywords · {response.metrics.length}</h3>
          <Table className={css.readings}>
            <TableHeader>
              <TableRow>
                {["Keyword", "Volume", "Difficulty", "CPC", "Competition"].map(
                  (title) => (
                    <TableHead key={title}>{title}</TableHead>
                  ),
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {response.metrics.map((item) => (
                <TableRow key={item.keyword}>
                  <TableCell className="whitespace-normal">
                    <Button
                      variant="link"
                      className="h-auto px-0 text-left whitespace-normal"
                      onClick={() => select(item.keyword)}
                    >
                      {item.keyword}
                    </Button>
                  </TableCell>
                  <TableCell data-label="Volume">
                    {amount(item.volume)}
                  </TableCell>
                  <TableCell data-label="Difficulty">
                    {amount(item.difficulty)}
                  </TableCell>
                  <TableCell data-label="CPC">
                    {item.cpc == null ? "—" : "$" + amount(item.cpc)}
                  </TableCell>
                  <TableCell data-label="Competition">
                    {item.competition === null
                      ? "—"
                      : amount(item.competition * 100) + "%"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      )}
      {response?.strength && <Strength entry={response.strength} />}
      {response && <SearchResults response={response} domain={input.domain} />}
    </Modal>
  );
}
