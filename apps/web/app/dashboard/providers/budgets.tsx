import {
  budgetInput,
  type BudgetBalance,
  type ProviderState,
} from "@repo/contracts";
import { useState } from "react";
import type { Actions } from ".";
import { decimal, observations, payers, time, usd } from "./format";
import ui from "../workspace.module.css";
import styles from "../library/library.module.css";
import css from "./providers.module.css";

function balances(budget: BudgetBalance) {
  return [
    {
      label: "Available",
      amount: budget.availableMicros,
      units: budget.availableUnits,
    },
    { label: "Reserved", amount: budget.heldMicros, units: budget.heldUnits },
    { label: "Spent", amount: budget.spentMicros, units: budget.spentUnits },
    {
      label: "Project limit",
      amount: budget.limitMicros,
      units: budget.limitUnits,
    },
  ];
}

export function Budgets({
  state,
  actions,
  inspect,
}: {
  state: ProviderState;
  actions: Actions;
  inspect: (id: string) => void;
}) {
  return (
    <>
      <div>
        <h2>Monthly budgets</h2>
        <p>
          Trial credits cover up to $1 and 100 observations per workspace each
          UTC month. The smaller of the remaining workspace allowance and
          project limit applies.
        </p>
      </div>
      {state.holds.length > 0 && (
        <section className={styles.card}>
          <h2>Reservations</h2>
          {state.holds.map((hold) => (
            <div className={styles.entry} key={hold.id}>
              <div>
                <div className={ui.buttons}>
                  <strong>
                    {usd(hold.amountMicros)} · {observations(hold.units)}
                  </strong>
                  <span
                    className={
                      hold.status === "reserved" ? styles.good : styles.badge
                    }
                  >
                    {hold.status}
                  </span>
                </div>
                <p>
                  {payers[hold.funding]} ·{" "}
                  {hold.status === "reserved"
                    ? "Expires " + time(hold.expiresAt)
                    : time(hold.createdAt)}
                </p>
                <button
                  className={styles.action}
                  onClick={() => inspect(hold.quoteId)}
                >
                  View quote
                </button>
              </div>
              {hold.status === "reserved" && (
                <button
                  className={ui.secondary}
                  onClick={() =>
                    actions.save(
                      "/holds/" + hold.id + "/release",
                      "POST",
                      {},
                      "Reservation released.",
                    )
                  }
                >
                  Release
                </button>
              )}
            </div>
          ))}
        </section>
      )}
      {state.budgets.map((budget) => (
        <section className={styles.card} key={budget.funding}>
          <div className={ui.row}>
            <div>
              <strong>{payers[budget.funding]}</strong>
              <p>
                {budget.period} · {budget.currency}
              </p>
            </div>
            <button
              className={ui.secondary}
              aria-label={"Edit " + budget.funding + " budget"}
              onClick={() => actions.open({ type: "Edit budget", budget })}
            >
              Edit limits
            </button>
          </div>
          {!budget.enabled && (
            <p>
              {budget.funding === "managed"
                ? "Managed usage needs an operator allowance."
                : "This funding source is unavailable."}
            </p>
          )}
          <dl className={css.balances}>
            {balances(budget).map(({ label, amount, units }) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>
                  {usd(amount)}
                  <small>{observations(units)}</small>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </>
  );
}

export function BudgetForm({
  budget,
  save,
}: {
  budget: BudgetBalance;
  save: Actions["save"];
}) {
  const [error, setError] = useState("");
  return (
    <form
      className={styles.stack}
      onChange={() => setError("")}
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const [whole, fraction = ""] = String(form.get("amount"))
          .trim()
          .split(".");
        const result = budgetInput.safeParse({
          funding: budget.funding,
          limitMicros: Number(whole + fraction.padEnd(6, "0")),
          limitUnits: Number(form.get("units")),
        });
        if (!result.success)
          return setError("Use up to $10,000 and 100,000 observations.");
        save("/budgets", "PATCH", result.data, "Project limits updated.");
      }}
    >
      <p>
        {payers[budget.funding]} · Both limits apply to this project. A zero
        limit stops new reservations.
      </p>
      <label>
        Monthly amount (USD)
        <input
          name="amount"
          inputMode="decimal"
          pattern="[0-9]{1,5}([.][0-9]{1,6})?"
          required
          title="Use a dollar amount with up to six decimal places."
          defaultValue={decimal(budget.limitMicros)}
        />
      </label>
      <label>
        Monthly observations
        <input
          name="units"
          type="number"
          required
          min={0}
          max={100000}
          defaultValue={budget.limitUnits}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <button className={ui.primary}>Save limits</button>
    </form>
  );
}
