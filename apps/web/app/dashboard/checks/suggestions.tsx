import type { Decision, Proposals } from "@repo/contracts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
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
            <p>Waiting for the workspace owner to review these suggestions.</p>
          )}
        </section>
        <section className={styles.card}>
          <h2>Suggested questions</h2>
          {canReview && (
            <p>
              Accept a question to save it as a draft along with its product,
              buyer and topic. Suggested competitors will need confirmation.
            </p>
          )}
          {proposals.items.map((item, index) => (
            <div key={index} className={styles.inset}>
              <strong>{item.question}</strong>
              <p>Product · {item.product}</p>
              <p>Buyer · {item.buyer}</p>
              <p>Topic · {item.topic}</p>
              {item.competitor && <p>Competitor · {item.competitor}</p>}
              <p>Evidence · {item.evidence}</p>
              {canReview && (
                <label className={styles.check}>
                  <input type="checkbox" name="accepted" value={index} />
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
                  Save decisions
                </button>
              </div>
            </>
          )}
          {decision && (
            <>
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
