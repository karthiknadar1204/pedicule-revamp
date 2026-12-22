import {
  type LibraryFilters,
  type LibraryState,
  type Question,
  type QuestionStatus,
} from "@repo/contracts";
import { useState } from "react";
import { Plus, Sparkles, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Actions } from ".";
import { kinds, Options, tracks } from "./fields";
import { QuestionInfo } from "./records";
import ui from "../workspace.module.css";
import styles from "./library.module.css";

const statuses = ["draft", "approved", "paused", "archived"] as const;

function matches(q: Question, filters: LibraryFilters) {
  const { query, ...fields } = filters;
  return (
    (!query || q.text.toLowerCase().includes(query.trim().toLowerCase())) &&
    Object.entries(fields).every(
      ([key, value]) => !value || q[key as keyof Question] === value,
    )
  );
}

function Filters({
  state,
  filters,
  actions,
  apply,
}: {
  state: LibraryState;
  filters: LibraryFilters;
  actions: Actions;
  apply: (next: LibraryFilters) => void;
}) {
  const [active, setActive] = useState("");
  const selected = state.views.find(({ id }) => id === active);
  function reset(next: LibraryFilters) {
    setActive("");
    apply(next);
  }
  const field = (key: keyof LibraryFilters) => ({
    value: filters[key] ?? "",
    onChange: (
      event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
    ) =>
      reset({
        ...filters,
        [key]: event.target.value || undefined,
      }),
  });
  const markets = [...new Set(state.prompts.map((q) => q.market))];
  const count = Object.values(filters).filter(Boolean).length;
  return (
    <>
      <div className={styles.toolbar}>
        <input
          {...field("query")}
          type="search"
          aria-label="Search questions"
          placeholder="Search questions"
          maxLength={1000}
        />
        {state.views.length > 0 && (
          <select
            aria-label="Saved views"
            value={selected?.id ?? ""}
            onChange={(event) => {
              const view = state.views.find(
                ({ id }) => id === event.target.value,
              );
              setActive(view?.id ?? "");
              apply(view?.filters ?? {});
            }}
          >
            <option value="">Saved views</option>
            {state.views.map((view) => (
              <option key={view.id} value={view.id}>
                {view.name}
              </option>
            ))}
          </select>
        )}
        {count > 0 && (
          <button className={styles.action} onClick={() => reset({})}>
            Clear filters
          </button>
        )}
        {actions.manage &&
          (selected ? (
            <button
              className={styles.action}
              onClick={() =>
                actions.save(
                  "/saved-views/" + selected.id,
                  "DELETE",
                  {},
                  "View deleted.",
                  () => reset({}),
                )
              }
            >
              Delete view
            </button>
          ) : (
            <button
              className={styles.action}
              onClick={() => actions.open({ type: "Save view", filters })}
            >
              Save view
            </button>
          ))}
      </div>
      <details>
        <summary>Filters{count > 0 && ` (${count})`}</summary>
        <div className={styles.grid}>
          <label>
            Product
            <select {...field("productId")}>
              <option value="">All products</option>
              <Options items={state.products} />
            </select>
          </label>
          <label>
            Buyer
            <select {...field("buyerId")}>
              <option value="">All buyers</option>
              <Options items={state.buyers} />
            </select>
          </label>
          <label>
            Topic
            <select {...field("topicId")}>
              <option value="">All topics</option>
              <Options items={state.topics} />
            </select>
          </label>
          <label>
            Market
            <select {...field("market")}>
              <option value="">All markets</option>
              {markets.map((market) => (
                <option key={market} value={market}>
                  {market}
                </option>
              ))}
            </select>
          </label>
          <label>
            Status
            <select {...field("status")}>
              <option value="">All statuses</option>
              <Options items={statuses} />
            </select>
          </label>
          <label>
            Kind
            <select {...field("kind")}>
              <option value="">All kinds</option>
              <Options items={kinds} />
            </select>
          </label>
          <label>
            Track
            <select {...field("track")}>
              <option value="">Both tracks</option>
              <Options items={tracks} />
            </select>
          </label>
        </div>
      </details>
    </>
  );
}

const changes: Record<QuestionStatus, string> = {
  approved: "Approve",
  paused: "Pause",
  archived: "Archive",
  draft: "Restore draft",
};

export function Questions({
  state,
  actions,
  setup,
  generate,
  ready,
  sets,
}: {
  ready: boolean;
  sets: () => void;
  generate: boolean;
  state: LibraryState;
  actions: Actions;
  setup: () => void;
}) {
  const [filters, setFilters] = useState<LibraryFilters>({});
  const [selected, setSelected] = useState<string[]>([]);
  const { manage, open, load, save } = actions;
  const drafts = state.prompts.filter((q) => q.status === "draft").length;
  const approved = state.prompts.filter((q) => q.status === "approved");
  const visible = state.prompts.filter((q) => matches(q, filters));
  const chosen = visible.filter((q) => selected.includes(q.id));
  const all = chosen.length === visible.length;
  function review(status: QuestionStatus) {
    const items = chosen.map(({ id, revision }) => ({ id, revision }));
    save(
      "/prompts/review",
      "POST",
      { items, status },
      `Updated ${items.length} ${items.length === 1 ? "question" : "questions"}.`,
      () => setSelected([]),
    );
  }
  if (!ready)
    return (
      <div className={styles.welcome}>
        <h2>Start with your buyers</h2>
        <p>
          Choose a product, a buyer group and a topic before adding your first
          question.
        </p>
        <button className={ui.primary} onClick={setup}>
          Open setup
        </button>
      </div>
    );
  return (
    <>
      <div className={ui.row}>
        <p>
          {state.prompts.length} total · {drafts}{" "}
          {drafts === 1 ? "draft" : "drafts"} · {approved.length} approved
        </p>
        {manage && (
          <div className={ui.buttons}>
            {generate && (
              <Button
                variant="outline"
                onClick={() => open({ type: "Generate questions" })}
              >
                <Sparkles /> Generate questions
              </Button>
            )}
            <Button
              variant="outline"
              onClick={() => open({ type: "Import CSV" })}
            >
              <Upload /> Import CSV
            </Button>
            <Button onClick={() => open({ type: "New question" })}>
              <Plus /> New question
            </Button>
          </div>
        )}
      </div>
      {manage &&
        !state.sets.length &&
        approved.some((q) => q.track === "monitoring") && (
          <div className={styles.inset}>
            <div className={ui.row}>
              <span>Your approved questions are ready for a check.</span>
              <Button variant="outline" onClick={sets}>
                Review set
              </Button>
            </div>
          </div>
        )}
      {!state.prompts.length ? (
        <div className={styles.welcome}>
          <h2>No questions yet</h2>
          <p>
            {manage
              ? "Write a question, use a template or import a CSV file. Every new question starts as a draft."
              : "Questions will appear here after an editor adds them."}
          </p>
        </div>
      ) : (
        <div className={styles.card}>
          <Filters
            actions={actions}
            state={state}
            filters={filters}
            apply={(next) => {
              setSelected([]);
              setFilters(next);
            }}
          />
          {visible.length === 0 && <p>No questions match these filters.</p>}
          {!!visible.length && manage && (
            <div className={styles.bulk}>
              <label className={styles.check}>
                <input
                  type="checkbox"
                  aria-label="Select all"
                  checked={all}
                  disabled={visible.length > 100}
                  onChange={() =>
                    setSelected(all ? [] : visible.map((q) => q.id))
                  }
                />
                {chosen.length
                  ? chosen.length + " selected"
                  : visible.length + " shown"}
              </label>
              {chosen.length > 0 &&
                Object.entries(changes).map(([status, label]) => (
                  <button
                    key={status}
                    className={styles.action}
                    disabled={chosen.every((q) => q.status === status)}
                    onClick={() => review(status as QuestionStatus)}
                  >
                    {label}
                  </button>
                ))}
              {visible.length > 100 && (
                <p>Select up to 100 questions or narrow the filters.</p>
              )}
            </div>
          )}
          <ul className={styles.questions}>
            {visible.map((q) => {
              const checked = selected.includes(q.id);
              return (
                <li
                  key={q.id}
                  className={styles.question}
                  data-checked={checked}
                >
                  {manage && (
                    <input
                      type="checkbox"
                      aria-label={"Select " + q.text}
                      checked={checked}
                      disabled={!checked && chosen.length >= 100}
                      onChange={() =>
                        setSelected(
                          checked
                            ? selected.filter((id) => id !== q.id)
                            : [...selected, q.id],
                        )
                      }
                    />
                  )}
                  <div>
                    <QuestionInfo question={q} context={state} />
                    <div className={styles.links}>
                      {manage && (
                        <>
                          <button
                            className={styles.action}
                            onClick={() =>
                              open({ type: "Edit question", question: q })
                            }
                          >
                            Edit
                          </button>
                          <button
                            className={styles.action}
                            onClick={() =>
                              open({ type: "Variant", question: q })
                            }
                          >
                            Variant
                          </button>
                        </>
                      )}
                      <button
                        className={styles.action}
                        onClick={() => load("/prompts/" + q.id + "/history")}
                      >
                        History
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </>
  );
}
