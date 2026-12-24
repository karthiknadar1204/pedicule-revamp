import {
  canRunManualQuote,
  supportsTarget,
  utilityTarget,
  quoteInput,
  type CheckSettings,
  type CostBreakdown,
  type ProviderState,
  type QuoteInput,
  type SpendQuote,
} from "@repo/contracts";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { useEffect, useState, type ReactElement } from "react";
import { route, routeSuppliers, time, usd } from "./format";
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

function PlanSelect({
  name,
  label,
  options,
}: {
  name: string;
  label: string;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="grid gap-2 text-sm">
      <label htmlFor={"plan-" + name}>{label}</label>
      <Select
        name={name}
        items={options}
        defaultValue={options[0]?.value}
        required
      >
        <SelectTrigger
          id={"plan-" + name}
          aria-label={label}
          className="w-full"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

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
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const onboarding = state.automation?.onboarding;
  const onboardingTarget = state.targets.find(
    (target) =>
      target.id === (state.automation ? onboarding?.targetId : "nano") &&
      utilityTarget(target),
  );
  const keys = state.connections.filter(
    (item) => item.status === "verified" && item.verifiedModels.length,
  );
  const setupKey =
    onboardingTarget &&
    keys.find(
      (item) =>
        (!onboarding || item.id === onboarding.connectionId) &&
        supportsTarget(item, onboardingTarget),
    );
  const assignments = new Map<string, string>();
  const available: ReactElement[] = [];
  const blocked: ReactElement[] = [];
  for (const target of state.targets) {
    const compatible = keys.filter((key) => supportsTarget(key, target));
    const account =
      compatible.find((key) => key.id === selected[target.id]) ?? compatible[0];
    const reason =
      target.unavailable ??
      (!target.price
        ? "Price unavailable"
        : !account
          ? "Verify a " +
            routeSuppliers[target.supplier] +
            " key with access to this model."
          : null);
    if (account && !reason) assignments.set(target.id, account.id);
    const group = reason ? blocked : available;
    group.push(
      <div key={target.id} className="grid min-w-0 content-start gap-2">
        <label className={styles.check}>
          <Checkbox
            name="target"
            value={target.id}
            aria-label={target.assistant}
            disabled={!!reason}
            className="mt-0.5"
          />
          <span className="min-w-0 wrap-anywhere">
            {target.assistant}
            <small>{route(target)}</small>
            <small>{reason ?? target.model}</small>
            {!reason && compatible.length === 1 && (
              <small>{account?.masked}</small>
            )}
          </span>
        </label>
        {!reason && account && compatible.length > 1 && (
          <Select
            items={compatible.map((k) => ({
              value: k.id,
              label: k.masked + " · v" + k.version,
            }))}
            value={account.id}
            onValueChange={(id) =>
              id && setSelected((prev) => ({ ...prev, [target.id]: id }))
            }
          >
            <SelectTrigger
              size="sm"
              className="w-full"
              aria-label={target.assistant + " key"}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {compatible.map((k) => (
                <SelectItem key={k.id} value={k.id}>
                  {k.masked} · v{k.version}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>,
    );
  }
  const setupMarkets = onboardingTarget?.markets.filter(
    (market) => !onboardingTarget.disabledMarkets.includes(market),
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
  if (
    setup &&
    (onboardingTarget?.unavailable ||
      !onboardingTarget?.price ||
      !setupMarkets?.length ||
      !setupKey)
  )
    return (
      <p>
        Choose a verified question suggestion model with an enabled market in
        provider settings.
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
  if (!keys.length || !settings.customerReady)
    return (
      <div className={styles.welcome}>
        <h2>Connect a provider</h2>
        <p>
          {setup
            ? "Verify a project key with access to the onboarding model."
            : "Add and verify a project key in Connections to start checks."}
        </p>
      </div>
    );
  return (
    <form
      className={styles.stack}
      onChange={() => setError("")}
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const targets = form.getAll("target").map(String);
        const connectionId = setup
          ? setupKey?.id
          : assignments.get(targets[0] ?? "");
        const overrides = targets.flatMap((target) => {
          const key = assignments.get(target);
          return key && key !== connectionId ? [[target, key]] : [];
        });
        const result = quoteInput.safeParse({
          ...(setup
            ? {
                purpose: "onboarding",
                targetIds: [onboardingTarget?.id],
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
                targetIds: targets,
                ...(overrides.length && {
                  targetConnections: Object.fromEntries(overrides),
                }),
                markets: form.getAll("market"),
                language: "en",
                repeats: Number(form.get("repeats")),
                inputTokens: Number(form.get("inputTokens")),
                outputTokens: Number(form.get("outputTokens")),
                retries: Number(form.get("retries")),
                judgment: form.has("judgment"),
                rendering: form.has("rendering"),
              }),
          connectionId,
        });
        if (!result.success) {
          setError(
            setup
              ? "Select an available market and verified key."
              : "Select a question set, at least one assistant and a market.",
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
            <PlanSelect
              name="market"
              label="Market"
              options={(setupMarkets ?? []).map((m) => ({
                value: m,
                label: m,
              }))}
            />
          ) : (
            <PlanSelect
              name="setId"
              label="Question set"
              options={state.sets.map((set) => ({
                value: set.id,
                label:
                  "Version " +
                  set.version +
                  " · " +
                  set.count +
                  (set.count === 1 ? " question" : " questions"),
              }))}
            />
          )}
        </div>
        {setup ? (
          <p>
            {onboardingTarget?.assistant} · {setupKey?.masked} · English ·
            Search off · One request
          </p>
        ) : (
          <>
            <div className={styles.stack}>
              {available.length > 0 && (
                <fieldset className={css.choices + " " + css.assistants}>
                  <legend>
                    Assistants · One comparison across verified keys
                  </legend>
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
                  <Checkbox name="market" value={market} />
                  {market}
                </label>
              ))}
            </fieldset>
            <div className={styles.grid}>
              <label>
                Language
                <Input value="English" readOnly />
              </label>
              <label>
                Repeats
                <Input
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
          <summary>Request settings</summary>
          {setup ? (
            <div>
              <p>8,192 input tokens · 1,800 output tokens · No retries</p>
            </div>
          ) : (
            <div className={styles.stack}>
              <div className={styles.grid}>
                <label>
                  Input tokens
                  <Input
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
                  <Input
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
                  <Input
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
                  <Checkbox name="judgment" />
                  Estimate judgment costs
                </label>
                <label className={styles.check}>
                  <Checkbox name="rendering" />
                  Include page rendering
                </label>
              </div>
              <p>
                Judgment estimates are for planning only. Start an assessment
                separately after opening a saved answer.
              </p>
            </div>
          )}
        </details>
        {error && <p role="alert">{error}</p>}
        <div className={ui.row}>
          <p>
            Checks use your verified project keys. Providers bill you directly.
          </p>
          <Button type="submit" disabled={!setup && !available.length}>
            Preview check
          </Button>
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
  run,
  schedule,
  settings,
  questions,
}: {
  settings: CheckSettings | null;
  run: () => void;
  schedule: ((input: Recurrence) => void) | null;
  questions: string[];
  quote: SpendQuote;
}) {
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
  const ready = settings?.customerReady;
  const live = (setup || questions.length > 0) && canRunManualQuote(quote);
  const recipients = new Set(
    quote.targets.map((target) => routeSuppliers[target.supplier]),
  );
  const targets = new Map(quote.targets.map((target) => [target.id, target]));
  return (
    <>
      <div className={styles.inset}>
        <div className={ui.row}>
          <strong>Estimated provider cost · USD</strong>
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
        {quote.targetConnections ? (
          <p>
            {
              new Set(Object.values(quote.targetConnections).map((k) => k.id))
                .size
            }{" "}
            project keys · One comparison
          </p>
        ) : (
          <p>
            Project key
            {quote.connectionMask &&
              " · " +
                quote.connectionMask +
                " · Version " +
                quote.connectionVersion}
          </p>
        )}
        <p>
          {plan.inputTokens} input tokens · {plan.outputTokens} output tokens ·{" "}
          {plan.retries} {plan.retries === 1 ? "retry" : "retries"}
        </p>
      </div>
      {setup && quote.website && (
        <details className={styles.stack}>
          <summary>
            {plan.variation ? "Topic details for " : "Website excerpt for "}
            {Array.from(recipients).join(", ")}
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
                {quote.targetConnections && (
                  <p className="text-xs text-muted-foreground">
                    {targets.get(row.targetId)?.model} ·{" "}
                    {quote.targetConnections[row.targetId]?.masked} · v
                    {quote.targetConnections[row.targetId]?.version}
                  </p>
                )}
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
          Judgment and rendering estimates are shown separately from provider
          token costs.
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
      <p>
        {expired
          ? "Quote expired. Preview the plan again."
          : "Quote expires " + time(quote.expiresAt) + "."}
      </p>
      {live && (
        <div className={styles.inset + " " + styles.stack}>
          {schedule && (
            <div role="group" aria-label="Run timing" className={ui.buttons}>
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
                  (planned === 1 ? " request per run" : " requests per run")
                : eligible === 1
                  ? "Run one check"
                  : "Run " + eligible + " requests"}
          </strong>
          {eligible !== planned && (
            <p>
              Only the {eligible} eligible requests will run. The{" "}
              {planned - eligible} excluded requests will be skipped. Scheduling
              requires complete coverage.
            </p>
          )}
          {questions.length === 1 && (
            <div className={css.prompt}>{questions[0]}</div>
          )}
          {questions.length > 1 && (
            <details>
              <summary>Review {questions.length} approved questions</summary>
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
            {quote.targets.some((target) => target.channel === "router") &&
              " Routers forward requests to the selected model providers."}
            {recipients.has("OpenAI") &&
              " OpenAI stores the request and response for background processing and retrieval."}
            {plan.repeats > 1 &&
              " Each repeat makes a separate request and may incur a charge."}
            {cost.search > 0 &&
              " The estimate includes " +
                usd(cost.search) +
                " for search tools and context."}
          </p>
          {!ready && <p>Verify a project key for the selected assistants.</p>}
          {recurring && schedule && settings ? (
            <ScheduleForm
              quote={quote}
              settings={settings}
              disabled={!ready || expired}
              create={schedule}
            />
          ) : (
            <Button type="button" onClick={run} disabled={!ready || expired}>
              {setup ? "Generate suggestions" : "Run check"}
            </Button>
          )}
        </div>
      )}
      {!live && (
        <p>
          This estimate is for planning only. Choose supported targets and turn
          off retries, judgment and rendering to run checks.
        </p>
      )}
    </>
  );
}
