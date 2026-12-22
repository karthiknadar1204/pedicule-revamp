import type {
  LibraryContext,
  LibraryState,
  Question,
  QuestionSet,
  Review,
} from "@repo/contracts";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import type { Actions } from ".";
import { nameOf, title } from "./fields";
import { EntryInfo } from "./setup";
import ui from "../workspace.module.css";
import styles from "./library.module.css";

const timestamp = new Intl.DateTimeFormat("en", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
  timeZoneName: "short",
});

function Attribution({
  record,
}: {
  record: { actorName: string; createdAt: string };
}) {
  return (
    <p>
      {record.actorName} ·{" "}
      <time dateTime={record.createdAt}>
        {timestamp.format(new Date(record.createdAt))}
      </time>
    </p>
  );
}

export function QuestionInfo({
  question: q,
  context,
  full,
}: {
  question: Question;
  context: LibraryContext;
  full?: boolean;
}) {
  const details = (
    <div className={styles.info}>
      <p>
        {nameOf(context.products, q.productId)} ·{" "}
        {nameOf(context.buyers, q.buyerId)} · {q.language}
      </p>
      <p>
        {title(q.source)} · Revision {q.revision}
      </p>
      <p>
        {title(q.journey)} · {q.intent}
      </p>
      <p>{q.targetUrl}</p>
      {q.constraints && <p>Constraints · {q.constraints}</p>}
      {q.evidence && <p>Evidence · {q.evidence}</p>}
    </div>
  );
  return (
    <div className={styles.info}>
      <strong>{q.text}</strong>
      <div className={ui.buttons}>
        <span className={q.status === "approved" ? styles.good : styles.badge}>
          {title(q.status)}
        </span>
        <span>
          {nameOf(context.topics, q.topicId)} · {q.market} · {title(q.kind)}
          {q.specificity && " · " + title(q.specificity)}
          {" · "}
          {title(q.track)}
        </span>
      </div>
      {full ? (
        details
      ) : (
        <details>
          <summary>Details</summary>
          {details}
        </details>
      )}
    </div>
  );
}

export function History({
  entries,
  context,
}: {
  entries: Review[];
  context: LibraryContext;
}) {
  return (
    <ol className={styles.questions}>
      {entries.map((entry, index) => (
        <li key={index} className={styles.record}>
          <QuestionInfo question={entry.question} context={context} full />
          <Attribution record={entry} />
        </li>
      ))}
    </ol>
  );
}

export function Sets({
  state,
  actions,
  planHref,
}: {
  state: LibraryState;
  actions: Actions;
  planHref: string | null;
}) {
  const count = state.prompts.filter(
    (q) => q.status === "approved" && q.track === "monitoring",
  ).length;
  return (
    <>
      <div className={styles.card}>
        <div className={ui.row}>
          <h2>
            {count} {count === 1 ? "question" : "questions"} ready
          </h2>
          <div className={ui.buttons}>
            {actions.manage && (
              <button
                className={state.sets.length ? ui.secondary : ui.primary}
                disabled={!count}
                onClick={() =>
                  actions.save(
                    "/prompt-sets",
                    "POST",
                    {},
                    "Approved set created.",
                  )
                }
              >
                Create set
              </button>
            )}
            {planHref && state.sets.length > 0 && (
              <Link
                className={buttonVariants()}
                prefetch={false}
                href={planHref}
              >
                Plan a check
              </Link>
            )}
          </div>
        </div>
        <p>
          Each set saves your approved monitoring questions, target pages,
          aliases and confirmed competitors. Experiments stay in the library.
        </p>
      </div>
      {state.sets.length === 0 && <p>No approved sets yet.</p>}
      {state.sets.map((set) => (
        <div className={styles.entry} key={set.id}>
          <div>
            <button
              className={styles.action}
              onClick={() => actions.load("/prompt-sets/" + set.id)}
            >
              Version {set.version}
            </button>
            <Attribution record={set} />
          </div>
          <p>
            {set.count} {set.count === 1 ? "question" : "questions"}
          </p>
        </div>
      ))}
    </>
  );
}

export function Snapshot({ set }: { set: QuestionSet }) {
  const { context } = set;
  return (
    <div className={styles.stack}>
      <div>
        <strong>
          Version {set.version} · {context.company} · {context.hostname}
        </strong>
        {Boolean(context.brandNames?.aliases.length) && (
          <p>Brand aliases · {context.brandNames?.aliases.join(", ")}</p>
        )}
        {Boolean(context.brandNames?.exclusions.length) && (
          <p>Ignored phrases · {context.brandNames?.exclusions.join(", ")}</p>
        )}
        <Attribution record={set} />
      </div>
      <ol className={styles.questions}>
        {set.questions.map((q) => (
          <li key={q.id} className={styles.record}>
            <QuestionInfo question={q} context={context} full />
          </li>
        ))}
      </ol>
      <h2>Products</h2>
      {context.products.map((item) => (
        <EntryInfo key={item.id} entry={item} />
      ))}
      <h2>Confirmed competitors</h2>
      {context.competitors.length === 0 && (
        <p>No confirmed competitors in this version.</p>
      )}
      {context.competitors.map((item) => (
        <EntryInfo key={item.id} entry={item} />
      ))}
    </div>
  );
}
