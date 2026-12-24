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
import { ConnectionPicker } from "../providers/connections";
import { Button } from "@/components/ui/button";
import { time, usd } from "../providers/format";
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
  const [selected, setSelected] = useState("");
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
      <p role="status">Checking verified project keys…</p>
    );
  const { providers, settings } = access;
  const selectedRoute = providers.automation?.onboarding;
  const target = providers.targets.find(
    (t) => t.id === selectedRoute?.targetId,
  );
  const markets = target?.markets.filter(
    (m) => !target.disabledMarkets.includes(m),
  );
  const sources = providers.connections.filter(
    (c) =>
      settings.customerReady &&
      c.supplier === target?.supplier &&
      c.status === "verified" &&
      c.verifiedModels.includes(target.model),
  );
  const key =
    sources.find((item) => item.id === selected) ??
    sources.find((item) => item.id === selectedRoute?.connectionId);
  if (!target?.price || target.unavailable || !markets?.length || !key)
    return (
      <div className={styles.stack}>
        <p>
          Enable a market and verify a model key in Connections to generate
          questions.
        </p>
        <Link
          prefetch={false}
          href={back + "&view=providers&section=connections"}
        >
          Open providers
        </Link>
      </div>
    );
  const quote = preview?.quote;
  const variation = quote?.plan.variation;
  if (quote && preview && variation) {
    return (
      <form
        className={styles.stack}
        onSubmit={(event) => {
          event.preventDefault();
          if (!quote.eligible) return;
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
          <p>One {target.assistant} request · No search or retries</p>
          <p>
            Estimated cost {usd(quote.cost.total)} USD · Expires{" "}
            {time(quote.expiresAt)}
          </p>
        </div>
        <p>
          {target.assistant} will receive your company, product, buyer, topic
          and market and store the request and response for background
          processing. Review the suggestions before adding drafts.
        </p>
        {!quote.eligible ? (
          <p role="alert">{quote.coverage[0]?.reason}</p>
        ) : null}
        <div className={ui.buttons}>
          <button
            className={ui.secondary}
            type="button"
            onClick={() => actions.open({ type: "Generate questions" })}
          >
            Edit selection
          </button>
          <Button type="submit" disabled={!quote.eligible}>
            Generate suggestions
          </Button>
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
        const result = quoteInput.safeParse({
          purpose: "onboarding",
          variation: {
            topicId: data.get("topic"),
            productId: data.get("product"),
            buyerId: data.get("buyer"),
            count: Number(data.get("count")),
          },
          targetIds: [target.id],
          markets: [data.get("market")],
          language: "en",
          repeats: 1,
          inputTokens: 8192,
          outputTokens: 3072,
          retries: 0,
          judgment: false,
          rendering: false,
          connectionId: key.id,
        });
        if (!result.success)
          return setError("Check the selected fields and number of questions.");
        setError("");
        setLast(result.data);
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
        <ConnectionPicker
          connections={sources}
          value={key.id}
          onChange={setSelected}
        />
      </div>
      <p>One request using your project key.</p>
      {error && <p role="alert">{error}</p>}
      <button className={ui.primary}>Preview cost</button>
    </form>
  );
}
