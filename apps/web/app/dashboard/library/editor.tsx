import {
  classifyQuestion,
  duplicateKey,
  previewQuestions,
  questionInput,
  questionTemplate,
  questionVariant,
  type LibraryState,
  type Question,
  type QuestionInput,
  type QuestionKind,
} from "@repo/contracts";
import { useMemo, useRef, useState } from "react";
import type { Actions } from ".";
import { Fields, kinds, nameOf, Options, title } from "./fields";
import ui from "../workspace.module.css";
import styles from "./library.module.css";

export type Draft =
  | { type: "New question" | "Import CSV" }
  | { type: "Edit question" | "Variant"; question: Question };

function initial(state: LibraryState, draft: Draft): QuestionInput {
  if ("question" in draft) {
    const q = draft.question;
    const variant = draft.type === "Variant";
    return {
      text: q.text,
      language: q.language,
      market: q.market,
      productId: q.productId,
      buyerId: q.buyerId,
      topicId: q.topicId,
      specificity: q.specificity,
      journey: q.journey,
      intent: q.intent,
      constraints: variant ? "" : q.constraints,
      targetUrl: q.targetUrl,
      source: variant ? "variant" : q.source,
      track: variant ? "experiment" : q.track,
      evidence: q.evidence,
    };
  }
  return {
    text: "",
    language: state.language,
    market: state.market,
    productId: state.products[0]!.id,
    buyerId: state.buyers[0]!.id,
    topicId: state.topics[0]!.id,
    journey: "consideration",
    intent: "Evaluate options",
    constraints: "",
    targetUrl: state.url,
    source: draft.type === "Import CSV" ? "csv" : "manual",
    track: "monitoring",
    evidence: "",
  };
}

type EditorProps = {
  state: LibraryState;
  draft: Draft;
  save: Actions["save"];
};

function Import({
  state,
  save,
  defaults,
  update,
}: Omit<EditorProps, "draft"> & {
  defaults: QuestionInput;
  update: (fields: Partial<QuestionInput>) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [csv, setCsv] = useState("");
  const [error, setError] = useState("");
  const preview = useMemo(() => {
    if (!csv) return { rows: [] };
    try {
      return { rows: previewQuestions(csv, state, defaults) };
    } catch (cause) {
      return {
        rows: [],
        message: cause instanceof Error ? cause.message : "Invalid CSV file.",
      };
    }
  }, [csv, state, defaults]);
  const questions = preview.rows.flatMap(({ question, duplicate }) =>
    question && !duplicate ? [question] : [],
  );

  return (
    <div className={styles.stack}>
      <p>
        Include a text column and up to 100 rows. Use existing names for
        product, buyer and topic. Optional columns include market, language,
        journey, intent, specificity, track, constraints, targetUrl and
        evidence.
      </p>
      <details>
        <summary>Column defaults</summary>
        <div className={styles.stack}>
          <p>These values apply to blank or missing fields.</p>
          <Fields state={state} values={defaults} update={update} importing />
        </div>
      </details>
      <label>
        CSV file
        <input
          type="file"
          ref={input}
          accept=".csv,text/csv"
          onChange={async (event) => {
            const file = event.currentTarget.files?.[0];
            setCsv("");
            setError("");
            if (!file) return;
            if (file.size > 1024 * 1024)
              return setError("Choose a CSV file up to 1 MB.");
            try {
              const content = await file.text();
              if (file !== input.current?.files?.[0]) return;
              if (!content.trim()) return setError("The file is empty.");
              setCsv(content);
            } catch {
              setError("Could not read this file.");
            }
          }}
        />
      </label>
      {(error || preview.message) && (
        <p role="alert">{error || preview.message}</p>
      )}
      {preview.rows.length > 0 && (
        <>
          <p>
            {questions.length} of {preview.rows.length} ready. Duplicate and
            invalid rows will be skipped. Branded questions and comparisons
            measure perception.
          </p>
          <ol className={styles.preview}>
            {preview.rows.map(({ row, question, kind, duplicate, error }) => (
              <li key={row}>
                <strong>Row {row}</strong>
                {kind && <span className={styles.badge}>{title(kind)}</span>}
                {duplicate && <span className={styles.warning}>Duplicate</span>}
                {error && <p role="alert">{error}</p>}
                {question && (
                  <>
                    <div>{question.text}</div>
                    <p>
                      {nameOf(state.products, question.productId)} ·{" "}
                      {nameOf(state.buyers, question.buyerId)} ·{" "}
                      {nameOf(state.topics, question.topicId)} ·{" "}
                      {question.market} · {question.language} ·{" "}
                      {title(question.track)}
                    </p>
                    <p>{question.targetUrl}</p>
                  </>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
      <button
        className={ui.primary}
        disabled={!questions.length}
        onClick={() =>
          save("/prompts/import", "POST", { questions }, "Drafts imported.")
        }
      >
        Import drafts
      </button>
    </div>
  );
}

export function Editor({ state, draft, save }: EditorProps) {
  const [values, setValues] = useState(() => initial(state, draft));
  const [invalid, setInvalid] = useState("");
  const rivals = state.competitors.filter((rival) => rival.confirmed);
  const [competitor, setCompetitor] = useState(rivals[0]?.id ?? "");
  const editing = draft.type === "Edit question" ? draft.question : null;
  function update(change: Partial<QuestionInput>) {
    setInvalid("");
    setValues({ ...values, ...change });
  }
  function template(kind: QuestionKind) {
    const text = questionTemplate(
      kind,
      nameOf(state.products, values.productId),
      nameOf(state.buyers, values.buyerId),
      nameOf(state.topics, values.topicId),
      nameOf(rivals, competitor),
    );
    update({ text, source: "template" });
  }
  if (draft.type === "Import CSV")
    return (
      <Import state={state} defaults={values} update={update} save={save} />
    );

  const key = duplicateKey(values);
  const duplicate = state.prompts.some(
    (q) => q.id !== editing?.id && duplicateKey(q) === key,
  );
  const kind = classifyQuestion(values.text, state);
  const variant = draft.type === "Variant" ? draft.question : null;
  const unchanged = variant && values.text === variant.text;
  return (
    <form
      className={styles.stack}
      onSubmit={(event) => {
        event.preventDefault();
        const parsed = questionInput.safeParse(values);
        if (!parsed.success) {
          const key = parsed.error.issues[0]?.path[0];
          if (key === "language")
            return setInvalid("Use a language code such as en or en-IN.");
          if (key === "targetUrl")
            return setInvalid("Use an absolute HTTP or HTTPS target URL.");
          return setInvalid(
            "Check the question, market, intent and field lengths.",
          );
        }
        if (editing) {
          save(
            "/prompts/" + editing.id,
            "PATCH",
            { ...parsed.data, revision: editing.revision },
            "New revision saved as a draft.",
          );
        } else {
          save("/prompts", "POST", parsed.data, "Question saved as a draft.");
        }
      }}
    >
      {draft.type === "New question" && (
        <div className={styles.inset}>
          <p>
            Write a question or start with a template using the selections
            below.
          </p>
          {rivals.length > 1 && (
            <label>
              Competitor
              <select
                value={competitor}
                onChange={(event) => setCompetitor(event.target.value)}
              >
                <Options items={rivals} />
              </select>
            </label>
          )}
          <div className={ui.buttons}>
            {kinds.map((kind) => (
              <button
                className={ui.secondary}
                type="button"
                key={kind}
                disabled={kind === "comparison" && !competitor}
                onClick={() => template(kind)}
              >
                {title(kind)}
              </button>
            ))}
          </div>
          {!competitor && (
            <p>Confirm a competitor in Setup to enable comparisons.</p>
          )}
        </div>
      )}
      {editing && (
        <p>
          Saving creates a new draft. Previously approved sets keep their
          original wording.
        </p>
      )}
      <label>
        Question
        <textarea
          rows={3}
          maxLength={1000}
          required
          placeholder="What would a buyer ask?"
          value={values.text}
          onChange={(event) => update({ text: event.target.value })}
        />
      </label>
      {values.text.trim() && (
        <div className={ui.buttons}>
          <span className={kind === "discovery" ? styles.good : styles.warning}>
            {title(kind)}
          </span>
          {kind !== "discovery" && (
            <p>This question names a brand and measures perception.</p>
          )}
        </div>
      )}
      {duplicate && !unchanged && (
        <p role="alert">Duplicate question for this market and language.</p>
      )}
      <label>
        Constraints
        <textarea
          rows={2}
          maxLength={500}
          placeholder="For example, the budget must stay under $50 per month."
          value={values.constraints}
          onChange={(event) => update({ constraints: event.target.value })}
        />
      </label>
      {variant && (
        <div className={styles.inset}>
          <p>
            Append a constraint to the original question. Variants start as
            experiments.
          </p>
          <button
            type="button"
            className={ui.secondary}
            disabled={!values.constraints.trim()}
            onClick={() => {
              const text = questionVariant(variant.text, values.constraints);
              if (text.length > 1000)
                return setInvalid(
                  "Shorten the constraint to keep the question within 1,000 characters.",
                );
              update({ text });
            }}
          >
            Generate variant
          </button>
        </div>
      )}
      <Fields state={state} values={values} update={update} importing={false} />
      {invalid && <p role="alert">{invalid}</p>}
      <button
        className={ui.primary}
        disabled={duplicate || !values.text.trim() || !!unchanged}
      >
        Save draft
      </button>
    </form>
  );
}
