import {
  aliases,
  labelInput,
  rivalInput,
  type Label,
  type LibraryContext,
  type LibraryProduct,
  type Rival,
} from "@repo/contracts";
import Link from "next/link";
import { useState } from "react";
import type { Actions } from ".";
import ui from "../workspace.module.css";
import styles from "./library.module.css";

const groups = {
  products: "product",
  buyers: "buyer",
  topics: "topic",
  competitors: "competitor",
} as const;

type Group = keyof typeof groups;
type Entry = Label | LibraryProduct | Rival;

export type Entity = {
  type: `${"Edit" | "Add"} ${(typeof groups)[Group]}`;
  group: Group;
  item?: Entry;
};

export function EntryInfo({ entry }: { entry: Entry }) {
  return (
    <div>
      <strong>{entry.name}</strong>
      {"confirmed" in entry && (
        <>
          <span className={entry.confirmed ? styles.good : styles.badge}>
            {entry.confirmed ? "Confirmed" : "Suggested"}
          </span>
          {entry.domains.length > 0 && <p>{entry.domains.join(" · ")}</p>}
        </>
      )}
      {"aliases" in entry && (
        <>
          {entry.aliases.length > 0 && (
            <p>Aliases · {entry.aliases.join(", ")}</p>
          )}
          {entry.exclusions.length > 0 && (
            <p>Exclusions · {entry.exclusions.join(", ")}</p>
          )}
        </>
      )}
      {entry.evidence && <p>Evidence · {entry.evidence}</p>}
    </div>
  );
}

export function Setup({
  state,
  actions,
  back,
  ready,
  questions,
}: {
  state: LibraryContext;
  actions: Actions;
  back: string;
  ready: boolean;
  questions: () => void;
}) {
  return (
    <>
      <div className={ui.row}>
        <p>
          {ready
            ? "Confirm competitors to include them in comparisons."
            : "Add a product, buyer group and topic to start writing questions."}
        </p>
        {ready && actions.manage && (
          <button className={ui.primary} onClick={questions}>
            Continue to questions
          </button>
        )}
      </div>
      {(["products", "buyers", "topics", "competitors"] as const).map(
        (group) => (
          <section className={styles.card} key={group}>
            <div className={ui.row}>
              <h2>
                {group === "buyers"
                  ? "Buyer groups"
                  : group[0]!.toUpperCase() + group.slice(1)}
              </h2>
              {group === "products" ? (
                <Link
                  className={state.products.length ? ui.secondary : ui.primary}
                  href={back}
                  prefetch={false}
                >
                  Website profile
                </Link>
              ) : (
                actions.manage && (
                  <button
                    className={
                      group !== "competitors" && !state[group].length
                        ? ui.primary
                        : ui.secondary
                    }
                    onClick={() =>
                      actions.open({ type: `Add ${groups[group]}`, group })
                    }
                  >
                    Add {groups[group]}
                  </button>
                )
              )}
            </div>
            {group === "products" && (
              <p>
                Manage products in the website profile for {state.hostname}.
              </p>
            )}
            {state[group].length === 0 && <p>No {group} added yet.</p>}
            {state[group].map((item) => (
              <div key={item.id} className={styles.entry}>
                <EntryInfo entry={item} />
                {actions.manage && (
                  <button
                    className={styles.action}
                    aria-label={`Edit ${item.name}`}
                    onClick={() =>
                      actions.open({
                        type: `Edit ${groups[group]}`,
                        group,
                        item,
                      })
                    }
                  >
                    Edit
                  </button>
                )}
              </div>
            ))}
          </section>
        ),
      )}
    </>
  );
}

function lines(value: string) {
  return value
    .split("\n")
    .map((name) => name.trim())
    .filter(Boolean);
}

export function EntityForm({
  entity: { group, item },
  save,
}: {
  entity: Entity;
  save: Actions["save"];
}) {
  const [invalid, setInvalid] = useState("");
  const product = group === "products";
  const competitor = group === "competitors";
  const names = item && "aliases" in item ? item : undefined;
  const rival = item && "confirmed" in item ? item : undefined;

  return (
    <form
      className={styles.stack}
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const value = (key: string) => String(form.get(key) ?? "");
        const common = { name: value("name"), evidence: value("evidence") };
        const matching = {
          aliases: lines(value("aliases")),
          exclusions: lines(value("exclusions")),
          evidence: common.evidence,
        };
        const parsed = product
          ? aliases.safeParse(matching)
          : competitor
            ? rivalInput.safeParse({
                ...common,
                ...matching,
                domains: lines(value("domains")),
                confirmed: form.has("confirmed"),
              })
            : labelInput.safeParse(common);
        if (!parsed.success) {
          const field = parsed.error.issues[0]?.path[0];
          if (field === "name") return setInvalid("Enter a name.");
          if (field === "domains")
            return setInvalid(
              "Enter up to 10 different hostnames without paths or prefixes.",
            );
          return setInvalid(
            "Use up to 20 entries of 120 characters per list. Enter each name only once across both lists.",
          );
        }
        setInvalid("");
        save(
          "/" + group + (item ? "/" + item.id : ""),
          item ? "PATCH" : "POST",
          parsed.data,
          "Changes saved.",
        );
      }}
    >
      {product ? (
        <strong>{item?.name}</strong>
      ) : (
        <label>
          Name
          <input
            name="name"
            defaultValue={item?.name}
            required
            maxLength={120}
          />
        </label>
      )}
      {competitor && (
        <label>
          Domains
          <textarea
            rows={2}
            name="domains"
            defaultValue={rival?.domains.join("\n")}
            placeholder="example.com"
          />
        </label>
      )}
      {(product || competitor) && (
        <>
          <p>
            Enter one value per line. Aliases count as name mentions. Exclusions
            are phrases to ignore.
          </p>
          <div className={styles.grid}>
            <label>
              Aliases
              <textarea
                rows={3}
                name="aliases"
                defaultValue={names?.aliases.join("\n")}
              />
            </label>
            <label>
              Exclusions
              <textarea
                rows={3}
                name="exclusions"
                defaultValue={names?.exclusions.join("\n")}
              />
            </label>
          </div>
        </>
      )}
      <label>
        Evidence
        <textarea
          rows={2}
          name="evidence"
          defaultValue={item?.evidence}
          placeholder="A sales question or website heading"
          maxLength={1000}
        />
      </label>
      {competitor && (
        <label className={styles.check}>
          <input
            type="checkbox"
            name="confirmed"
            defaultChecked={rival?.confirmed}
          />
          Confirmed
        </label>
      )}
      {invalid && <p role="alert">{invalid}</p>}
      <button className={ui.primary}>Save</button>
    </form>
  );
}
