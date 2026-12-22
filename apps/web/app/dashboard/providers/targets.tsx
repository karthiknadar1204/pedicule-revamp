import type { ProviderTarget } from "@repo/contracts";
import type { Actions } from ".";
import { suppliers, usd } from "./format";
import ui from "../workspace.module.css";
import styles from "../library/library.module.css";
import css from "./providers.module.css";

const channels = { api: "Direct API", router: "Router", app: "App" };
const capabilities = {
  text: "Answer text",
  inlineCitations: "Inline citations",
  sources: "Source lists",
  queries: "Search queries",
  location: "Location evidence",
};

export function Targets({
  targets,
  manage,
  save,
}: {
  targets: ProviderTarget[];
  manage: boolean;
  save: Actions["save"];
}) {
  return (
    <>
      <p>
        Markets define the intended audience. Each quote excludes unavailable
        market and assistant pairs.
      </p>
      {targets.map((target) => {
        const available = Object.entries(capabilities)
          .filter(
            ([key]) => target.capabilities[key as keyof typeof capabilities],
          )
          .map(([, name]) => name);
        return (
          <section key={target.id} className={styles.card}>
            <div>
              <div className={ui.buttons}>
                <strong>{target.assistant}</strong>
                <span
                  className={
                    target.unavailable || !target.price
                      ? styles.warning
                      : styles.good
                  }
                >
                  {target.unavailable || !target.price
                    ? "Unavailable"
                    : "Available for quotes"}
                </span>
              </div>
              <p>
                {suppliers[target.supplier]} · {channels[target.channel]} ·{" "}
                {target.model}
              </p>
              <p>
                {target.login === "api-key" ? "API key" : "Signed out"} ·{" "}
                {target.search ? "Search on" : "Search off"}
                {target.languages.length
                  ? " · " + target.languages.join(", ")
                  : ""}
              </p>
            </div>
            {target.unavailable && (
              <p className={css.reason}>{target.unavailable}</p>
            )}
            {!!target.price && !target.unavailable && (
              <fieldset className={css.choices}>
                <legend>Enabled markets</legend>
                {target.markets.map((market) => (
                  <label key={market} className={styles.check}>
                    <input
                      type="checkbox"
                      aria-label={target.assistant + " in " + market}
                      checked={!target.disabledMarkets.includes(market)}
                      disabled={!manage}
                      onChange={(event) => {
                        const enabled = event.target.checked;
                        save(
                          "/targets/" + encodeURIComponent(target.id),
                          "PATCH",
                          { market, enabled },
                          target.assistant +
                            (enabled ? " enabled in " : " disabled in ") +
                            market +
                            ".",
                        );
                      }}
                    />
                    {market}
                  </label>
                ))}
              </fieldset>
            )}
            <details>
              <summary>Capabilities and pricing</summary>
              <div>
                <p>
                  Capabilities v{target.capabilityVersion} ·{" "}
                  {available.join(", ") || "No verified output"}
                </p>
                {target.price && (
                  <>
                    <p>
                      Price version {target.price.id} · {target.price.currency}
                    </p>
                    <p>
                      {usd(target.price.input)} input and{" "}
                      {usd(target.price.output)} output per million tokens
                    </p>
                    <p>
                      Per call · Search {usd(target.price.search)} · App
                      observation {usd(target.price.observation)} · Judgment{" "}
                      {usd(target.price.judgment)} · Rendering{" "}
                      {usd(target.price.rendering)}
                    </p>
                  </>
                )}
              </div>
            </details>
          </section>
        );
      })}
    </>
  );
}
