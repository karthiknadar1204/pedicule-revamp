import {
  canRunManualQuote,
  quoteInput,
  type BudgetBalance,
  type CheckSettings,
  type CostBreakdown,
  type Funding,
  type ProviderState,
  type QuoteInput,
  type SpendQuote,
} from "@repo/contracts";
import Link from "next/link";
import { useEffect, useState, type ReactElement } from "react";
import {
  observations,
  payers,
  route,
  routeSuppliers,
  suppliers,
  time,
  usd,
} from "./format";
import { ScheduleForm, type Recurrence } from "./recurrence";
import ui from "../workspace.module.css";
import styles from "../library/library.module.css";
import css from "./providers.module.css";

type PlanProps = {
  settings: CheckSettings;
  state: ProviderState;
  back: string;
  preview: (input: QuoteInput) => void;
};

export function Plan(props: PlanProps) {
  const [setup, setSetup] = useState(false);
  return (
    <div className={styles.stack}>
      <div className={css.mode} role="group" aria-label="Request type">
        <button
          type="button"
          aria-pressed={!setup}
          onClick={() => setSetup(false)}
        >
          Measurement
        </button>
        <button
          type="button"
          aria-pressed={setup}
          onClick={() => setSetup(true)}
        >
          Onboarding suggestions
        </button>
      </div>
      <Estimate
        key={setup ? "onboarding" : "measurement"}
        {...props}
        setup={setup}
      />
    </div>
  );
}

function Estimate({
  state,
  back,
  preview,
  settings,
  setup,
}: PlanProps & { setup: boolean }) {
  const [funding, setFunding] = useState<Funding>("trial");
  const [connectionId, setConnectionId] = useState("");
  const [error, setError] = useState("");
  const budget = state.budgets.find((item) => item.funding === funding);
  const nano = state.targets.find((target) => target.id === "nano");
  const keys = state.connections.filter(
    (item) =>
      item.status === "verified" &&
      item.verifiedModels.length > 0 &&
      (!setup ||
        (nano &&
          item.supplier === nano.supplier &&
          item.verifiedModels.includes(nano.model))),
  );
  const key = keys.find((item) => item.id === connectionId);
  function unavailable(target: ProviderState["targets"][number]) {
    if (target.unavailable) return target.unavailable;
    if (!target.price) return "Price unavailable";
    if (funding !== "customer")
      return target.customerOnly ? "Choose Your API key under Funding." : null;
    return key?.supplier === target.supplier &&
      key.verifiedModels.includes(target.model)
      ? null
      : "Select a verified " +
          routeSuppliers[target.supplier] +
          " key for this model.";
  }
  const available: ReactElement[] = [];
  const blocked: ReactElement[] = [];
  for (const target of state.targets) {
    const reason = unavailable(target);
    const group = reason ? blocked : available;
    group.push(
      <label key={target.id} className={styles.check}>
        <input
          type="checkbox"
          name="target"
          value={target.id}
          aria-label={target.assistant}
          disabled={!!reason}
        />
        <span>
          {target.assistant}
          <small>{route(target)}</small>
          <small>{reason ?? target.model}</small>
        </span>
      </label>,
    );
  }
  const setupMarkets = nano?.markets.filter(
    (market) => !nano.disabledMarkets.includes(market),
  );
  const markets = [
    ...new Set(state.targets.flatMap((target) => target.markets)),
  ];
  if (setup && !settings.onboardingReady)
    return (
      <div className={styles.welcome}>
        <h2>Save your website first</h2>
        <p>Add your website or retry the page scan to get suggestions.</p>
        <Link className={ui.primary} prefetch={false} href={back}>
          Open project
        </Link>
      </div>
    );
  if (setup && (nano?.unavailable || !nano?.price || !setupMarkets?.length))
    return (
      <p>
        Onboarding needs GPT-5.4 nano with an enabled market. Check Targets for
        availability.
      </p>
    );
  if (!setup && !state.sets.length)
    return (
      <div className={styles.welcome}>
        <h2>Choose questions first</h2>
        <p>
          Finish your website profile and create an approved question set before
          planning a check.
        </p>
        <div className={ui.buttons}>
          <Link
            className={ui.primary}
            prefetch={false}
            href={back + "&view=library"}
          >
            Manage questions
          </Link>
          <Link className={ui.secondary} prefetch={false} href={back}>
            Open project
          </Link>
        </div>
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
          ...(setup
            ? {
                purpose: "onboarding",
                targetIds: ["nano"],
                markets: [form.get("market")],
                language: "en",
                repeats: 1,
                inputTokens: 8192,
                outputTokens: 1800,
                retries: 0,
                judgment: false,
                rendering: false,
              }
            : {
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
              }),
          funding,
          ...(funding === "customer" && {
            connectionId: form.get("connectionId"),
          }),
        });
        if (!result.success) {
          setError(
            setup
              ? "Select an available market and funding source."
              : "Select a question set, one to four assistants and a market. Check the funding and limits.",
          );
          return;
        }
        preview(result.data);
      }}
    >
      <section className={styles.card}>
        <h2>{setup ? "Suggest buyer questions" : "Plan a check"}</h2>
        {setup && (
          <p>
            Get suggestions for your profile and questions based on your saved
            website. Review them before saving.
          </p>
        )}
        <div className={styles.grid}>
          {setup ? (
            <label>
              Market
              <select name="market" required>
                {setupMarkets?.map((market) => (
                  <option key={market} value={market}>
                    {market}
                  </option>
                ))}
              </select>
            </label>
          ) : (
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
          )}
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
        {funding !== "customer" &&
          !settings.platformReady &&
          settings.customerReady && (
            <p>
              Live requests need your own provider key. Verify it in
              Connections, set a limit in Budgets, then choose Your API key
              under Funding.
            </p>
          )}
        {funding === "customer" &&
          (keys.length ? (
            <label>
              Verified connection
              <select
                name="connectionId"
                required
                value={connectionId}
                onChange={(event) => setConnectionId(event.target.value)}
              >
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
            <p>
              {setup
                ? "Verify an OpenAI key with GPT-5.4 nano access in Connections."
                : "Add and verify a key in Connections to use your own account."}
            </p>
          ))}
        {budget && (
          <p>
            {usd(budget.availableMicros)} and{" "}
            {observations(budget.availableUnits)} available this month.
          </p>
        )}
        {setup ? (
          <p>GPT-5.4 nano · English · Search off · One request</p>
        ) : (
          <>
            <div className={styles.stack} key={funding + connectionId}>
              {available.length > 0 && (
                <fieldset className={css.choices + " " + css.assistants}>
                  <legend>Assistants · Choose up to four</legend>
                  {available}
                </fieldset>
              )}
              {blocked.length > 0 && (
                <details open={available.length === 0}>
                  <summary>Unavailable assistants ({blocked.length})</summary>
                  <div className={css.choices + " " + css.assistants}>
                    {blocked}
                  </div>
                </details>
              )}
            </div>
            <fieldset className={css.choices}>
              <legend>Markets</legend>
              {markets.map((market) => (
                <label key={market} className={styles.check}>
                  <input type="checkbox" name="market" value={market} />
                  {market}
                </label>
              ))}
            </fieldset>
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
                  max={13}
                  defaultValue={1}
                  required
                />
              </label>
            </div>
            <p>
              Each repeat sends one request per question, assistant and market.
            </p>
          </>
        )}
        <details>
          <summary>Usage limits</summary>
          {setup ? (
            <div>
              <p>8,192 input tokens · 1,800 output tokens · No retries</p>
            </div>
          ) : (
            <div className={styles.stack}>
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
                  Estimate judgment costs
                </label>
                <label className={styles.check}>
                  <input type="checkbox" name="rendering" />
                  Include page rendering
                </label>
              </div>
              <p>
                Judgment estimates are for planning only. Approve an assessment
                separately after opening a saved answer.
              </p>
            </div>
          )}
        </details>
        {error && <p role="alert">{error}</p>}
        <div className={ui.row}>
          <p>Previewing a quote is free. Paid requests need approval.</p>
          <button
            className={ui.primary}
            disabled={
              !budget?.enabled ||
              (!setup && !available.length) ||
              (funding === "customer" && !keys.length)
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
  run,
  schedule,
  settings,
  questions,
}: {
  settings: CheckSettings | null;
  run: (() => void) | null;
  schedule: ((input: Recurrence) => void) | null;
  questions: string[];
  quote: SpendQuote;
  budget: BudgetBalance | undefined;
  reserve: (() => void) | null;
}) {
  const [approved, setApproved] = useState(false);
  const [recurring, setRecurring] = useState(false);
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    const timer = setTimeout(
      () => setExpired(true),
      Date.parse(quote.expiresAt) - Date.now(),
    );
    return () => clearTimeout(timer);
  }, [quote.expiresAt]);
  const { plan, cost, eligible, planned } = quote;
  const setup = plan.purpose === "onboarding";
  const missing = quote.targets.filter((target) =>
    plan.funding === "customer"
      ? !settings?.customerReady
      : !settings?.platformTargets.includes(target.id),
  );
  const ready = !missing.length;
  const live =
    run && (setup || questions.length > 0) && canRunManualQuote(quote);
  const recipients = new Set(
    quote.targets.map((target) => routeSuppliers[target.supplier]),
  );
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
          {plan.variation
            ? "Topic variations"
            : setup
              ? "Onboarding"
              : "Set version " + quote.setVersion}{" "}
          · {plan.language} · {plan.repeats}{" "}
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
      {setup && quote.website && (
        <details className={styles.stack}>
          <summary>
            {plan.variation
              ? "Topic details for OpenAI"
              : "Website excerpt for OpenAI"}
          </summary>
          <div className={css.prompt}>{quote.website}</div>
        </details>
      )}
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
      <details>
        <summary>Cost breakdown</summary>
        <dl className={css.fees}>
          {Object.entries(costs).map(([key, label]) => (
            <div key={key}>
              <dt>{label}</dt>
              <dd>{usd(cost[key as keyof CostBreakdown])}</dd>
            </div>
          ))}
        </dl>
      </details>
      {(plan.judgment || plan.rendering) && (
        <p>
          Judgment and rendering amounts are internal allowances per attempt.
          Supplier token costs are listed separately.
        </p>
      )}
      {quote.targets.map((target) => (
        <p key={target.id}>
          <strong>{target.assistant}</strong> · {route(target)}
          <br />
          {target.model} · {target.search ? "Search on" : "Search off"}
          {target.price && " · Price version " + target.price.id}
        </p>
      ))}
      {reserve && (
        <>
          <p>
            {expired
              ? "Quote expired. Preview the plan again."
              : "Quote expires " + time(quote.expiresAt) + "."}
          </p>
          {!affordable && budget && (
            <p role="alert">
              This plan exceeds your available budget of{" "}
              {usd(budget.availableMicros)} and{" "}
              {observations(budget.availableUnits)}. Reduce the plan or review
              your limits in Budgets.
            </p>
          )}
          {live && (
            <div className={styles.inset + " " + styles.stack}>
              {schedule && (
                <div
                  role="group"
                  aria-label="Run timing"
                  className={ui.buttons}
                >
                  <button
                    type="button"
                    aria-pressed={!recurring}
                    className={recurring ? ui.secondary : ui.primary}
                    onClick={() => setRecurring(false)}
                  >
                    Run now
                  </button>
                  <button
                    type="button"
                    aria-pressed={recurring}
                    className={recurring ? ui.primary : ui.secondary}
                    onClick={() => {
                      setApproved(false);
                      setRecurring(true);
                    }}
                  >
                    Schedule
                  </button>
                </div>
              )}
              <strong>
                {setup
                  ? "Generate onboarding suggestions"
                  : recurring
                    ? planned +
                      (planned === 1
                        ? " paid request per run"
                        : " paid requests per run")
                    : eligible === 1
                      ? "Run one paid check"
                      : "Approve " + eligible + " paid requests"}
              </strong>
              {eligible !== planned && (
                <p>
                  Only the {eligible} eligible requests will run. The{" "}
                  {planned - eligible} excluded requests will be skipped.
                  Scheduling requires complete coverage.
                </p>
              )}
              {questions.length === 1 && (
                <div className={css.prompt}>{questions[0]}</div>
              )}
              {questions.length > 1 && (
                <details>
                  <summary>
                    Review {questions.length} approved questions
                  </summary>
                  <ol className={styles.preview}>
                    {questions.map((text, index) => (
                      <li key={index} className={css.prompt}>
                        {index + 1}. {text}
                      </li>
                    ))}
                  </ol>
                </details>
              )}
              <p>
                {setup
                  ? "This sends the website excerpt above"
                  : questions.length === 1
                    ? "This sends the question above"
                    : "This sends all " +
                      questions.length +
                      " approved questions"}{" "}
                to {Array.from(recipients).join(", ")}.
                {recipients.has("OpenRouter") &&
                  " OpenRouter forwards these requests to OpenAI only."}
                {recipients.has("OpenAI") &&
                  " OpenAI stores the request and response for background processing and retrieval."}
                {plan.repeats > 1 &&
                  " Each repeat makes a separate request and may incur a charge."}
                {cost.search > 0 &&
                  " The maximum includes " +
                    usd(cost.search) +
                    " for search tools and context."}
              </p>
              {!ready && (
                <p>
                  This funding source cannot run{" "}
                  {missing.map((target) => target.assistant).join(", ")}. Select
                  an available assistant or change the funding source.
                </p>
              )}
              {recurring && schedule && settings ? (
                <ScheduleForm
                  quote={quote}
                  settings={settings}
                  disabled={!ready || !affordable || expired}
                  create={schedule}
                />
              ) : (
                <>
                  <label className={styles.check}>
                    <input
                      type="checkbox"
                      aria-label="Approve paid request"
                      aria-describedby="payment-terms"
                      checked={approved}
                      onChange={(event) => setApproved(event.target.checked)}
                      disabled={!ready || !affordable || expired}
                    />
                    <span id="payment-terms">
                      I approve spending up to {usd(cost.total)}
                      {eligible !== planned &&
                        " for " +
                          eligible +
                          " of " +
                          planned +
                          " requests"}{" "}
                      · {payers[plan.funding]}
                    </span>
                  </label>
                  <button
                    type="button"
                    className={ui.primary}
                    onClick={run}
                    disabled={!approved || !ready || !affordable || expired}
                  >
                    {setup ? "Generate paid suggestions" : "Run paid check"}
                  </button>
                </>
              )}
            </div>
          )}
          {!live && (
            <p>
              This plan is available for reservation only. Review excluded
              targets and usage limits before running checks.
            </p>
          )}
          {!recurring && (
            <>
              <p>
                Reserving only holds the budget for eligible observations. No
                request is sent and no charge is made.
              </p>
              <button
                className={live ? ui.secondary : ui.primary}
                onClick={reserve}
                disabled={expired || !eligible || !affordable}
              >
                Reserve {observations(eligible)}
              </button>
            </>
          )}
        </>
      )}
    </>
  );
}
