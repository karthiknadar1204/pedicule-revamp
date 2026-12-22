import {
  checkSettings,
  providerState,
  quoteInput,
  type CheckSettings,
  type LibraryState,
  type ProviderState,
  type SpendQuote,
  type QuoteInput,
} from "@repo/contracts";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { Actions } from ".";
import { payers, time, usd } from "../providers/format";
import { nameOf, Options } from "./fields";
import ui from "../workspace.module.css";
import styles from "./library.module.css";

type Props = {
  state: LibraryState;
  path: string;
  back: string;
  actions: Actions;
  preview?: { quote: SpendQuote; requestKey: string };
};

export function Generate({ state, path, back, actions, preview }: Props) {
  const [access, setAccess] = useState<{
    providers: ProviderState;
    settings: CheckSettings;
  } | null>(null);
  const [error, setError] = useState("");
  const [approved, setApproved] = useState(false);
  const [last, setLast] = useState<QuoteInput>();
  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(30000),
    ]);
    const read = async (resource: string) => {
      const response = await fetch(path + resource, {
        cache: "no-store",
        redirect: "error",
        signal,
      });
      if (!response.ok) throw new Error();
      return response.json();
    };
    Promise.all([read("/providers"), read("/check-settings")])
      .then(([providers, settings]) =>
        setAccess({
          providers: providerState.parse(providers),
          settings: checkSettings.parse(settings),
        }),
      )
      .catch(() => {
        if (!controller.signal.aborted)
          setError(
            "Could not load provider settings. Reopen this dialog to try again.",
          );
      });
    return () => controller.abort();
  }, [path]);

  if (!access)
    return error ? (
      <p role="alert">{error}</p>
    ) : (
      <p role="status">Checking available funding…</p>
    );
  const { providers, settings } = access;
  const nano = providers.targets.find((t) => t.id === "nano");
  const markets = nano?.markets.filter(
    (m) => !nano.disabledMarkets.includes(m),
  );
  const sources = providers.budgets.flatMap((b) => {
    if (!b.enabled) return [];
    if (b.funding !== "customer")
      return settings.platformTargets.includes("nano")
        ? [{ value: b.funding, funding: b.funding, label: payers[b.funding] }]
        : [];
    if (!settings.customerReady) return [];
    return providers.connections
      .filter(
        (c) =>
          c.supplier === "openai" &&
          c.status === "verified" &&
          nano &&
          c.verifiedModels.includes(nano.model),
      )
      .map((c) => ({
        value: c.id,
        funding: b.funding,
        label: payers.customer + " · " + c.masked,
      }));
  });
  if (!nano?.price || nano.unavailable || !markets?.length || !sources.length)
    return (
      <div className={styles.stack}>
        <p>
          Enable a market and a funding source for OpenAI GPT-5.4 nano to
          generate questions.
        </p>
        <Link prefetch={false} href={back + "&view=providers"}>
          Open providers
        </Link>
      </div>
    );
  const quote = preview?.quote;
  const variation = quote?.plan.variation;
  if (quote && preview && variation) {
    const budget = providers.budgets.find(
      (b) => b.funding === quote.plan.funding,
    );
    const affordable =
      budget?.enabled &&
      budget.availableMicros >= quote.cost.total &&
      budget.availableUnits >= 1;
    return (
      <form
        className={styles.stack}
        onSubmit={(event) => {
          event.preventDefault();
          if (!approved || !quote.eligible || !affordable) return;
          actions.save(
            "/checks",
            "POST",
            {
              quoteId: quote.id,
              setVersion: null,
              requestKey: preview.requestKey,
            },
            "",
          );
        }}
      >
        <div className={styles.inset}>
          <strong>
            {nameOf(state.topics, variation.topicId)} · {variation.count}{" "}
            {variation.count === 1 ? "question" : "questions"}
          </strong>
          <p>
            {quote.products[0]} · {nameOf(state.buyers, variation.buyerId)} ·{" "}
            {quote.plan.markets[0]} · English
          </p>
          <p>One GPT-5.4 nano request · No search or retries</p>
          <p>
            Maximum cost {usd(quote.cost.total)} USD · Expires{" "}
            {time(quote.expiresAt)}
          </p>
        </div>
        <p>
          OpenAI will receive your company, product, buyer, topic and market and
          store the request and response for background processing. Review the
          suggestions before adding drafts.
        </p>
        {!quote.eligible ? (
          <p role="alert">{quote.coverage[0]?.reason}</p>
        ) : !affordable ? (
          <p role="alert">This quote exceeds the remaining budget.</p>
        ) : (
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={approved}
              onChange={(event) => setApproved(event.target.checked)}
              required
              aria-label="Approve paid request"
            />
            I approve spending up to {usd(quote.cost.total)} ·{" "}
            {payers[quote.plan.funding]} {quote.connectionMask}
          </label>
        )}
        <div className={ui.buttons}>
          <button
            className={ui.secondary}
            type="button"
            onClick={() => actions.open({ type: "Generate questions" })}
          >
            Edit selection
          </button>
          <button
            className={ui.primary}
            disabled={!approved || !quote.eligible || !affordable}
          >
            Generate paid suggestions
          </button>
        </div>
      </form>
    );
  }
  return (
    <form
      className={styles.stack}
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const source = sources.find(
          (item) => item.value === data.get("source"),
        );
        const result = quoteInput.safeParse({
          purpose: "onboarding",
          variation: {
            topicId: data.get("topic"),
            productId: data.get("product"),
            buyerId: data.get("buyer"),
            count: Number(data.get("count")),
          },
          targetIds: ["nano"],
          markets: [data.get("market")],
          language: "en",
          repeats: 1,
          inputTokens: 8192,
          outputTokens: 3072,
          retries: 0,
          judgment: false,
          rendering: false,
          funding: source?.funding,
          ...(source?.funding === "customer" && { connectionId: source.value }),
        });
        if (!result.success)
          return setError("Check the selected fields and number of questions.");
        setError("");
        setLast(result.data);
        setApproved(false);
        actions.save("/quotes", "POST", result.data, "");
      }}
    >
      <p>
        Generate English questions for one topic, from general discovery to
        specific buyer needs. Select which suggestions to save as drafts.
      </p>
      <div className={styles.grid}>
        <label>
          Topic
          <select name="topic" defaultValue={last?.variation?.topicId} required>
            <Options items={state.topics} />
          </select>
        </label>
        <label>
          Questions (1–20)
          <input
            type="number"
            name="count"
            min={1}
            max={20}
            defaultValue={last?.variation?.count ?? 8}
            required
          />
        </label>
        <label>
          Product
          <select
            name="product"
            defaultValue={last?.variation?.productId}
            required
          >
            <Options items={state.products} />
          </select>
        </label>
        <label>
          Buyer
          <select name="buyer" defaultValue={last?.variation?.buyerId} required>
            <Options items={state.buyers} />
          </select>
        </label>
        <label>
          Market
          <select
            name="market"
            required
            defaultValue={
              last?.markets[0] ??
              (markets.includes(state.market) ? state.market : markets[0])
            }
          >
            <Options items={markets} />
          </select>
        </label>
        <label>
          Funding
          <select
            name="source"
            defaultValue={last?.connectionId ?? last?.funding}
            required
          >
            {sources.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p>One OpenAI request. You’ll see the cost before you approve.</p>
      {error && <p role="alert">{error}</p>}
      <button className={ui.primary}>Preview cost</button>
    </form>
  );
}
