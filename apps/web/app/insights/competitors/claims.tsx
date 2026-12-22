"use client";

import {
  answer,
  claimInput,
  claimReviewInput,
  factInput,
  type ApprovedFact,
  type Claim,
  type CompetitorAnswer,
  type CompetitorReport,
} from "@repo/contracts";
import {
  ArrowUpRight,
  ChevronRight,
  MessageSquareQuote,
  Plus,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "../../dashboard/modal";
import { useMutation } from "../../dashboard/mutation";
import { carry, channels, periodName, type Query } from "../links";
import { displayExcerpt } from "./excerpt";
import { Context, FactFields, Facts, Reviewer, SubjectFields } from "./facts";
import ui from "../insights.module.css";
import css from "./claims.module.css";

type Props = {
  data: CompetitorReport;
  base: string;
  path: string;
  query: Query;
  canManage: boolean;
  snapshotId: string;
};

type Panel =
  | { type: "claims" }
  | { type: "reviews"; claim: Claim }
  | { type: "facts"; initial: ApprovedFact | Claim | null };

const statusNames = {
  supported: "Supported",
  contradicted: "Contradicted",
  stale: "Stale",
  unverified: "Unverified",
  disputed: "Disputed",
};

const saved = {
  claims: "Excerpt saved.",
  reviews: "Review saved.",
  facts: "Fact approved.",
};

function disputed(claim: Claim) {
  return claim.reviews[0]?.action === "dispute";
}

function answerLabel(row: CompetitorAnswer) {
  return [
    row.assistant,
    channels[row.channel],
    row.search ? "Search on" : "Search off",
  ].join(" · ");
}

function ClaimStatus({ status }: { status: keyof typeof statusNames }) {
  return (
    <span className={css.status} data-status={status}>
      {statusNames[status]}
    </span>
  );
}

function ClaimRow({
  item,
  data,
  answers,
  base,
  query,
  edit,
}: {
  item: Claim;
  data: CompetitorReport;
  answers: Map<string, CompetitorAnswer>;
  base: string;
  query: Query;
  edit: ((panel: Panel) => void) | null;
}) {
  const total = new Set(item.evidence.map((e) => e.answerId)).size;
  const states = new Set(item.evidence.map((e) => e.status));
  const prompts =
    carry(base.replace("/competitors?", "/prompts?"), query, [
      "mode",
      "tab",
      "rival",
    ]) + "&origin=competitors";
  const register = carry(base, query, ["mode"]) + "&tab=facts";
  return (
    <details className={css.claim}>
      <summary>
        <ChevronRight aria-hidden size={16} />
        <span className={css.label}>
          <strong>
            {item.company} · {item.attribute}
          </strong>
          <Context data={data} item={item} />
        </span>
        <strong>{item.value}</strong>
        <span className={css.count}>
          {total} {total === 1 ? "answer" : "answers"}
        </span>
        <span className={css.states}>
          {disputed(item) && <ClaimStatus status="disputed" />}
          {[...states].map((status) => (
            <ClaimStatus key={status} status={status} />
          ))}
        </span>
      </summary>
      <div className={css.evidence}>
        <div className={ui.spread}>
          <Link prefetch={false} href={register}>
            Approved facts <ArrowUpRight aria-hidden size={14} />
          </Link>
          {edit && (
            <div className={ui.row}>
              <Button
                size="sm"
                variant="outline"
                onClick={() => edit({ type: "reviews", claim: item })}
              >
                {disputed(item) ? "Resolve dispute" : "Dispute claim"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => edit({ type: "facts", initial: item })}
              >
                Review fact
              </Button>
            </div>
          )}
        </div>
        {item.reviews.length > 0 && (
          <section className={css.reviews}>
            <h3>Review history</h3>
            {item.reviews.map((entry, index) => (
              <div key={entry.createdAt + index}>
                <strong>
                  {entry.action === "dispute" ? "Disputed" : "Resolved"}
                </strong>{" "}
                <Reviewer
                  actorName={entry.actorName}
                  createdAt={entry.createdAt}
                />
                <p>{entry.reason}</p>
              </div>
            ))}
          </section>
        )}
        {item.evidence.map((entry) => {
          const row = answers.get(entry.answerId);
          return (
            <article
              key={entry.answerId + "-" + entry.start}
              className={css.excerpt}
            >
              <div className={ui.spread}>
                <div className={ui.row}>
                  <ClaimStatus status={entry.status} />
                  <span className={ui.muted}>
                    {periodName(entry.day, entry.day)}
                    {row && " · " + answerLabel(row)}
                  </span>
                </div>
                {row && (
                  <Link
                    prefetch={false}
                    href={
                      prompts +
                      "&promptIdDetail=" +
                      row.promptId +
                      "&observationId=" +
                      row.observationId
                    }
                  >
                    Open answer <ArrowUpRight aria-hidden size={14} />
                  </Link>
                )}
              </div>
              {row && <h3>{row.question}</h3>}
              <blockquote>{displayExcerpt(entry.excerpt)}</blockquote>
            </article>
          );
        })}
      </div>
    </details>
  );
}

function Quotation({ resource }: { resource: string }) {
  const [source, setSource] = useState<string | null>(null);
  const [excerpt, setExcerpt] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(resource, {
          signal: controller.signal,
          cache: "no-store",
          redirect: "error",
        });
        if (!response.ok) throw new Error();
        const original = answer.parse(await response.json());
        setSource(original.text);
      } catch {
        if (!controller.signal.aborted) setSource("");
      }
    }
    void load();
    return () => controller.abort();
  }, [resource]);
  if (source === null) return <p role="status">Loading answer…</p>;
  if (!source)
    return (
      <p role="alert">
        Could not open this answer. Choose a different answer or refresh.
      </p>
    );
  return (
    <>
      <label>
        Select text in the saved answer
        <textarea
          rows={5}
          readOnly
          value={source}
          onSelect={({ currentTarget: field }) => {
            if (field.selectionEnd > field.selectionStart)
              setExcerpt(
                source.slice(field.selectionStart, field.selectionEnd),
              );
          }}
        />
      </label>
      <label>
        Exact excerpt
        <textarea
          rows={2}
          name="excerpt"
          value={excerpt}
          maxLength={1500}
          required
          placeholder="Select the company, attribute, value and any named plan together."
          onChange={(event) => setExcerpt(event.target.value)}
        />
      </label>
      {excerpt && !source.includes(excerpt) && (
        <p role="alert">Copy the exact wording from the answer.</p>
      )}
    </>
  );
}

function RecordFields({
  data,
  path,
}: {
  data: CompetitorReport;
  path: string;
}) {
  const answers = data.answers.filter((row) => row.period === "current");
  const [id, setId] = useState(answers[0]?.answerId);
  return (
    <>
      <label>
        Answer
        <select
          name="answerId"
          required
          value={id}
          onChange={(event) => setId(event.target.value)}
        >
          {answers.map((row, index) => (
            <option key={row.answerId} value={row.answerId}>
              {index + 1}. {row.day} · {answerLabel(row)} · {row.market} ·{" "}
              {row.question}
            </option>
          ))}
        </select>
      </label>
      {id && <Quotation key={id} resource={path + "/answers/" + id} />}
      <div className={css.grid}>
        <SubjectFields key={id} data={data} initial={null} />
      </div>
    </>
  );
}

function payload(panel: Panel, form: FormData) {
  const field = (name: string) => String(form.get(name) ?? "").trim();
  if (panel.type === "reviews")
    return claimReviewInput.safeParse({
      claimId: panel.claim.id,
      action: disputed(panel.claim) ? "resolve" : "dispute",
      reason: field("reason"),
    });
  const prior =
    panel.type === "facts" && panel.initial && "insteadOf" in panel.initial
      ? panel.initial
      : null;
  const fields = {
    company: prior?.company ?? field("company"),
    attribute: field("attribute"),
    value: field("value"),
    plan: field("plan"),
  };
  if (panel.type === "claims")
    return claimInput.safeParse({
      ...fields,
      answerId: field("answerId"),
      excerpt: field("excerpt"),
    });
  return factInput.safeParse({
    ...fields,
    productId: prior?.productId ?? field("productId"),
    market: field("market"),
    source: field("source"),
    independent: form.has("independent"),
    validFrom: field("validFrom"),
    validTo: field("validTo") || null,
    insteadOf: prior?.id ?? null,
  });
}

function Editor({
  panel,
  data,
  path,
  endpoint,
  close,
}: {
  panel: Panel;
  data: CompetitorReport;
  path: string;
  endpoint: string;
  close: (saved: boolean) => void;
}) {
  const { pending, run, error } = useMutation();
  const [invalid, setInvalid] = useState("");
  const router = useRouter();
  const resolve = panel.type === "reviews" && disputed(panel.claim);
  const title = {
    reviews: resolve ? "Resolve dispute" : "Dispute claim",
    facts:
      panel.type === "facts" && panel.initial && "insteadOf" in panel.initial
        ? "Revise fact"
        : "Approve fact",
    claims: "Record excerpt",
  };
  const labels = {
    reviews: "Save decision",
    facts: "Approve fact",
    claims: "Save excerpt",
  };
  const errors = {
    reviews: "Enter a reason for this decision.",
    facts:
      "Check the source URL and effective dates. The end date must be on or after the start date.",
    claims:
      "Select the exact wording from the answer, including the company, attribute, value and any named plan.",
  };
  const failure = error.includes("conflicts")
    ? "This record has changed. Refresh and check the latest version."
    : error.includes("Check the details")
      ? errors[panel.type]
      : error;
  return (
    <Modal
      title={title[panel.type]}
      pending={pending}
      close={() => close(false)}
      wide={panel.type !== "reviews"}
    >
      <form
        className={css.editor}
        onSubmit={(event) => {
          event.preventDefault();
          setInvalid("");
          const parsed = payload(panel, new FormData(event.currentTarget));
          if (!parsed.success) {
            setInvalid(errors[panel.type]);
            return;
          }
          run(async (send) => {
            await send(endpoint + "/" + panel.type, "POST", parsed.data);
            router.refresh();
            close(true);
          });
        }}
      >
        {panel.type === "facts" && (
          <FactFields data={data} initial={panel.initial} />
        )}
        {panel.type === "claims" && <RecordFields data={data} path={path} />}
        {panel.type === "reviews" && (
          <>
            <div className={css.label}>
              <strong>
                {panel.claim.company} · {panel.claim.attribute} ·{" "}
                {panel.claim.value}
              </strong>
              <Context data={data} item={panel.claim} />
            </div>
            <label>
              Reason
              <textarea name="reason" rows={3} maxLength={1000} required />
            </label>
          </>
        )}
        {(invalid || failure) && <p role="alert">{invalid || failure}</p>}
        <div className={css.actions}>
          <Button
            type="button"
            variant="outline"
            onClick={() => close(false)}
            disabled={pending}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : labels[panel.type]}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function Claims({
  data,
  base,
  path,
  query,
  canManage,
  snapshotId,
}: Props) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [notice, setNotice] = useState("");
  const [status, setStatus] = useState("");
  const [company, setCompany] = useState(query.rival ?? "");
  const companies = new Set([
    data.company,
    ...data.rivals.filter((r) => r.confirmed).map((r) => r.name),
    ...data.claims.map((claim) => claim.company),
  ]);
  if (company) companies.add(company);
  const answers = new Map(
    data.answers
      .filter((row) => row.period === "current")
      .map((row) => [row.answerId, row]),
  );
  const rows = data.claims.filter((claim) => {
    if (company && company !== claim.company) return false;
    if (status === "disputed") return disputed(claim);
    return !status || claim.evidence.some((entry) => entry.status === status);
  });
  return (
    <>
      {notice && !panel && (
        <p className={ui.muted} role="status">
          {notice}
        </p>
      )}
      {query.tab === "facts" ? (
        <Facts
          data={data}
          canManage={canManage}
          edit={(initial) => setPanel({ type: "facts", initial })}
        />
      ) : (
        <section className={ui.card}>
          <div className={ui.bar}>
            <div className={ui.row}>
              <h2>Claims</h2>
              <span className={ui.tag}>{rows.length}</span>
            </div>
            <div className={ui.row}>
              <select
                className={css.filter}
                aria-label="Filter by company"
                value={company}
                onChange={(event) => setCompany(event.target.value)}
              >
                <option value="">All companies</option>
                {[...companies].map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
              <select
                className={css.filter}
                aria-label="Filter by status"
                value={status}
                onChange={(event) => setStatus(event.target.value)}
              >
                <option value="">All statuses</option>
                {Object.entries(statusNames).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
              {canManage && answers.size > 0 && (
                <Button onClick={() => setPanel({ type: "claims" })}>
                  <Plus aria-hidden /> Record excerpt
                </Button>
              )}
            </div>
          </div>
          {!rows.length && (
            <div className={css.empty}>
              <MessageSquareQuote aria-hidden size={24} />
              <strong>No matching claims</strong>
              <p>
                {company || status
                  ? "Try a different company or status."
                  : "Claims appear when a saved answer includes a specific price or feature."}
              </p>
            </div>
          )}
          {rows.map((item) => (
            <ClaimRow
              key={item.id}
              item={item}
              data={data}
              answers={answers}
              base={base}
              query={{ ...query, rival: company }}
              edit={canManage ? setPanel : null}
            />
          ))}
        </section>
      )}
      {panel && canManage && (
        <Editor
          panel={panel}
          data={data}
          path={path}
          endpoint={path + "/reports/" + snapshotId + "/competitors"}
          close={(success) => {
            setNotice(success ? saved[panel.type] : "");
            setPanel(null);
          }}
        />
      )}
    </>
  );
}
