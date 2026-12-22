import {
  quoteInput,
  type BudgetBalance,
  type CostBreakdown,
  type Funding,
  type ProviderState,
  type QuoteInput,
  type SpendQuote,
} from "@repo/contracts";
import Link from "next/link";
import { useEffect, useState } from "react";
import { observations, payers, suppliers, time, usd } from "./format";
import ui from "../workspace.module.css";
import styles from "../library/library.module.css";
import css from "./providers.module.css";

export function Plan({
  state,
  back,
  preview,
}: {
  state: ProviderState;
  back: string;
  preview: (input: QuoteInput) => void;
}) {
  const [funding, setFunding] = useState<Funding>("trial");
  const [error, setError] = useState("");
  const budget = state.budgets.find((item) => item.funding === funding);
  const keys = state.connections.filter((item) => item.status === "verified");
  const markets = [
    ...new Set(state.targets.flatMap((target) => target.markets)),
  ];
  if (!state.sets.length)
    return (
      <div className={styles.welcome}>
        <h2>Choose questions first</h2>
        <p>
          Review the website profile, then create an approved set in Buyer
          questions to preview costs. You can set spending limits and connect a
          key now.
        </p>
        <Link className={ui.primary} prefetch={false} href={back}>
          Open project
        </Link>
      </div>
    );
  return (
    <form
      className={styles.stack}
      onChange={() => setError("")}
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const result = quoteInput.safeParse({
          setId: form.get("setId"),
          targetIds: form.getAll("target"),
          markets: form.getAll("market"),
          language: form.get("language"),
          repeats: Number(form.get("repeats")),
          inputTokens: Number(form.get("inputTokens")),
          outputTokens: Number(form.get("outputTokens")),
          retries: Number(form.get("retries")),
          judgment: form.has("judgment"),
          rendering: form.has("rendering"),
          funding,
          ...(funding === "customer" && {
            connectionId: form.get("connectionId"),
          }),
        });
        if (!result.success) {
          setError(
            "Select a question set, at least one assistant and a market. Check the funding and limits.",
          );
          return;
        }
        preview(result.data);
      }}
    >
      <section className={styles.card}>
        <h2>Estimate a run</h2>
        <div className={styles.grid}>
          <label>
            Question set
            <select name="setId" required>
              {state.sets.map((set) => (
                <option key={set.id} value={set.id}>
                  Version {set.version} · {set.count}{" "}
                  {set.count === 1 ? "question" : "questions"}
                </option>
              ))}
            </select>
          </label>
          <label>
            Funding
            <select
              value={funding}
              onChange={(event) => setFunding(event.target.value as Funding)}
            >
              {state.budgets.map((item) => (
                <option
                  key={item.funding}
                  value={item.funding}
                  disabled={!item.enabled}
                >
                  {payers[item.funding]}
                  {!item.enabled && " · Unavailable"}
                </option>
              ))}
            </select>
          </label>
        </div>
        {funding === "customer" &&
          (keys.length ? (
            <label>
              Verified connection
              <select name="connectionId" required defaultValue="">
                <option value="">Choose a key</option>
                {keys.map((key) => (
                  <option key={key.id} value={key.id}>
                    {suppliers[key.supplier]} · {key.masked} · Version{" "}
                    {key.version}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p>Add and verify a key in Connections to use your own account.</p>
          ))}
        {budget && (
          <p>
            {usd(budget.availableMicros)} and{" "}
            {observations(budget.availableUnits)} available this month. Manage
            project limits in Budgets.
          </p>
        )}
        <fieldset className={css.choices}>
          <legend>Assistants</legend>
          {state.targets.map((target) => (
            <label key={target.id} className={styles.check}>
              <input
                type="checkbox"
                name="target"
                value={target.id}
                aria-label={target.assistant}
                disabled={!!target.unavailable || !target.price}
              />
              <span>
                {target.assistant}
                <small>{target.unavailable ?? target.model}</small>
              </span>
            </label>
          ))}
        </fieldset>
        <fieldset className={css.choices}>
          <legend>Markets</legend>
          {markets.map((market) => (
            <label key={market} className={styles.check}>
              <input type="checkbox" name="market" value={market} />
              {market}
            </label>
          ))}
        </fieldset>
        <p>
          Markets describe the intended audience. Provider location is
          unverified.
        </p>
        <div className={styles.grid}>
          <label>
            Language
            <select name="language">
              <option value="en">English</option>
            </select>
          </label>
          <label>
            Repeats
            <input
              type="number"
              name="repeats"
              min={1}
              max={10}
              defaultValue={1}
              required
            />
          </label>
        </div>
      </section>
      <section className={styles.card}>
        <h2>Usage limits</h2>
        <div className={styles.grid}>
          <label>
            Input tokens
            <input
              type="number"
              name="inputTokens"
              min={1024}
              max={16384}
              defaultValue={4096}
              required
            />
          </label>
          <label>
            Output tokens
            <input
              type="number"
              name="outputTokens"
              min={128}
              max={4096}
              defaultValue={1024}
              required
            />
          </label>
          <label>
            Retries
            <input
              type="number"
              name="retries"
              min={0}
              max={2}
              defaultValue={0}
              required
            />
          </label>
        </div>
        <div className={styles.grid}>
          <label className={styles.check}>
            <input type="checkbox" name="judgment" />
            Include judgments
          </label>
          <label className={styles.check}>
            <input type="checkbox" name="rendering" />
            Include page rendering
          </label>
        </div>
        <p>
          Previews and reservations only. Neither sends questions to suppliers
          or creates a charge.
        </p>
        {error && <p role="alert">{error}</p>}
        <div>
          <button
            className={ui.primary}
            disabled={
              !budget?.enabled || (funding === "customer" && !keys.length)
            }
          >
            Preview quote
          </button>
        </div>
      </section>
    </form>
  );
}

const costs = {
  input: "Input tokens",
  output: "Output tokens",
  search: "Search tools",
  observation: "App observations",
  judgment: "Judgments",
  rendering: "Page rendering",
  retries: "Retries",
} satisfies Record<Exclude<keyof CostBreakdown, "total">, string>;

export function Review({
  quote,
  budget,
  reserve,
}: {
  quote: SpendQuote;
  budget: BudgetBalance | undefined;
  reserve: (() => void) | null;
}) {
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    const timer = setTimeout(
      () => setExpired(true),
      Date.parse(quote.expiresAt) - Date.now(),
    );
    return () => clearTimeout(timer);
  }, [quote.expiresAt]);
  const { plan, cost, eligible, planned } = quote;
  const affordable =
    budget?.enabled &&
    budget.availableMicros >= cost.total &&
    budget.availableUnits >= eligible;
  const targets = new Map(quote.targets.map((target) => [target.id, target]));
  return (
    <>
      <div className={styles.inset}>
        <div className={ui.row}>
          <strong>Maximum spend · USD</strong>
          <strong className={css.total}>{usd(cost.total)}</strong>
        </div>
        <div className={ui.buttons}>
          <span className={styles.badge}>{planned} planned</span>
          <span className={styles.good}>{eligible} eligible</span>
          <span
            className={planned === eligible ? styles.badge : styles.warning}
          >
            {planned - eligible} excluded
          </span>
        </div>
      </div>
      <div>
        <strong>{quote.products.join(", ")}</strong>
        <p>
          Set version {quote.setVersion} · {plan.language} · {plan.repeats}{" "}
          {plan.repeats === 1 ? "repeat" : "repeats"}
        </p>
        <p>
          {payers[plan.funding]}
          {quote.connectionMask &&
            " · " +
              quote.connectionMask +
              " · Version " +
              quote.connectionVersion}
        </p>
        <p>
          {plan.inputTokens} input tokens · {plan.outputTokens} output tokens ·{" "}
          {plan.retries} {plan.retries === 1 ? "retry" : "retries"}
        </p>
      </div>
      <table className={css.table}>
        <thead>
          <tr>
            <th>Assistant and market</th>
            <th>Count</th>
            <th>Maximum</th>
          </tr>
        </thead>
        <tbody>
          {quote.coverage.map((row) => (
            <tr key={row.targetId + row.market}>
              <td>
                {targets.get(row.targetId)?.assistant} · {row.market}
                {row.reason && <p className={css.reason}>{row.reason}</p>}
              </td>
              <td>{row.count}</td>
              <td>{row.reason ? "Excluded" : usd(row.cost.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className={css.fees}>
        {Object.entries(costs).map(([key, label]) => (
          <div key={key}>
            <dt>{label}</dt>
            <dd>{usd(cost[key as keyof CostBreakdown])}</dd>
          </div>
        ))}
      </dl>
      {(plan.judgment || plan.rendering) && (
        <p>
          Judgment and rendering amounts are internal allowances per attempt.
          Supplier token costs are listed separately.
        </p>
      )}
      {quote.targets.map((target) => (
        <p key={target.id}>
          {target.model} · {target.search ? "Search on" : "Search off"} · Price
          version {target.price?.id}
        </p>
      ))}
      {reserve && (
        <>
          <p>
            {expired
              ? "Quote expired. Preview the plan again."
              : "Quote expires " + time(quote.expiresAt) + "."}{" "}
            Only eligible observations will be reserved. No charges or supplier
            requests.
          </p>
          {!affordable && budget && (
            <p role="alert">
              This plan exceeds your available budget of{" "}
              {usd(budget.availableMicros)} and{" "}
              {observations(budget.availableUnits)}. Reduce the plan or review
              your limits in Budgets.
            </p>
          )}
          <button
            className={ui.primary}
            onClick={reserve}
            disabled={expired || !eligible || !affordable}
          >
            Reserve {observations(eligible)}
          </button>
        </>
      )}
    </>
  );
}
