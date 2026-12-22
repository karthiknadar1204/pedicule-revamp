import type { Decision, Proposals } from "@repo/contracts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { title } from "../library/fields";
import ui from "../workspace.module.css";
import styles from "../library/library.module.css";

type Props = {
  proposals: Proposals;
  decision: Decision | null;
  owner: boolean;
  reviewed: boolean;
  path: string;
  back: string;
};

function Result({ accepted }: { accepted: boolean }) {
  return (
    <span className={accepted ? styles.good : styles.badge}>
      {accepted ? "Accepted" : "Rejected"}
    </span>
  );
}

export function Suggestions({
  proposals,
  decision,
  owner,
  reviewed,
  path,
  back,
}: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState<number[]>([]);
  const { variation, items } = proposals;
  const first = items[0]!;
  const canReview = owner && !decision;
  function submit(data: FormData) {
    const choice: Decision = {
      company: data.has("company"),
      accepted: data.getAll("accepted").map(Number),
    };
    setError("");
    start(async () => {
      try {
        const response = await fetch(path + "/review", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(choice),
          signal: AbortSignal.timeout(30000),
          redirect: "error",
        });
        if (!response.ok) {
          const { code } = await response.json();
          if (code !== "ALREADY_REVIEWED") {
            setError(
              code === "PRODUCT_LIMIT"
                ? "The project can have up to 20 products. Select fewer new products."
                : code === "INVALID_SELECTION"
                  ? "Check the selected suggestions."
                  : "Could not save decisions. Check your access and website profile.",
            );
          }
        } else if (variation) {
          const { imported } = await response.json();
          const skipped = choice.accepted.length - imported;
          setNotice(
            "Imported " +
              imported +
              (imported === 1 ? " draft." : " drafts.") +
              (skipped
                ? " Skipped " +
                  skipped +
                  (skipped === 1 ? " duplicate." : " duplicates.")
                : ""),
          );
        }
        router.refresh();
      } catch {
        setError(
          "Could not confirm your decisions. Reload this check to see what was saved.",
        );
      }
    });
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (canReview) submit(new FormData(event.currentTarget));
      }}
    >
      <fieldset className={styles.stack} disabled={pending} aria-busy={pending}>
        {variation ? (
          <section className={styles.card}>
            <h2>{first.topic}</h2>
            <p>
              {first.product} · {first.buyer}
            </p>
            <p>
              {items.length} unique{" "}
              {items.length === 1 ? "question" : "questions"} from{" "}
              {variation.count} requested. Existing questions are skipped when
              importing drafts.
            </p>
            {!owner && !decision && (
              <p>
                Waiting for the workspace owner to review these suggestions.
              </p>
            )}
          </section>
        ) : (
          <section className={styles.card}>
            <h2>Company details</h2>
            <strong>{proposals.company}</strong>
            <p>{proposals.description}</p>
            {canReview && (
              <label className={styles.check}>
                <input type="checkbox" name="company" />
                Apply company details
              </label>
            )}
            {decision && (
              <div>
                <Result accepted={decision.company} />
              </div>
            )}
            {!owner && !decision && (
              <p>
                Waiting for the workspace owner to review these suggestions.
              </p>
            )}
          </section>
        )}
        <section className={styles.card}>
          <h2>Suggested questions</h2>
          {canReview && variation && (
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={items.length === selected.length}
                onChange={(event) =>
                  setSelected(
                    event.target.checked ? items.map((_, i) => i) : [],
                  )
                }
              />
              Select all · {selected.length} selected
            </label>
          )}
          {canReview && !variation && (
            <p>
              Accept a question to save it as a draft along with its product,
              buyer and topic. Suggested competitors will need confirmation.
            </p>
          )}
          {proposals.items.map((item, index) => (
            <div key={index} className={styles.inset}>
              <strong>{item.question}</strong>
              {item.specificity ? (
                <div>
                  <span className={styles.badge}>
                    {title(item.specificity)}
                  </span>
                </div>
              ) : (
                <>
                  <p>Product · {item.product}</p>
                  <p>Buyer · {item.buyer}</p>
                  <p>Topic · {item.topic}</p>
                  {item.competitor && <p>Competitor · {item.competitor}</p>}
                  <p>Evidence · {item.evidence}</p>
                </>
              )}
              {canReview && (
                <label className={styles.check}>
                  <input
                    type="checkbox"
                    name="accepted"
                    value={index}
                    checked={selected.includes(index)}
                    onChange={(event) =>
                      setSelected(
                        event.target.checked
                          ? [...selected, index]
                          : selected.filter((i) => i !== index),
                      )
                    }
                  />
                  Accept suggestion {index + 1}
                </label>
              )}
              {decision && (
                <div>
                  <Result accepted={decision.accepted.includes(index)} />
                </div>
              )}
            </div>
          ))}
          {canReview && (
            <>
              <p>Unchecked items will be rejected. Decisions are final.</p>
              {error && <p role="alert">{error}</p>}
              <div>
                <button className={ui.primary} type="submit">
                  {variation && selected.length
                    ? "Save selected drafts"
                    : "Save decisions"}
                </button>
              </div>
            </>
          )}
          {decision && (
            <>
              {notice && <p role="status">{notice}</p>}
              <p>
                Decisions saved.{" "}
                {reviewed
                  ? "Review drafts in Buyer questions before including them in a measurement."
                  : "Review the website profile to open Buyer questions."}
              </p>
              <div>
                <Link
                  prefetch={false}
                  className={ui.primary}
                  href={reviewed ? back + "&view=library" : back}
                >
                  {reviewed ? "Buyer questions" : "Open project"}
                </Link>
              </div>
            </>
          )}
        </section>
      </fieldset>
    </form>
  );
}
