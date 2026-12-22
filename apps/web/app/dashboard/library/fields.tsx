import {
  specificity,
  type Label,
  type LibraryContext,
  type QuestionInput,
} from "@repo/contracts";
import styles from "./library.module.css";

export const tracks = ["monitoring", "experiment"] as const;
export const kinds = ["discovery", "branded", "comparison"] as const;

export function title(value: string) {
  return value === "csv"
    ? "CSV"
    : value.charAt(0).toUpperCase() + value.slice(1);
}

export function nameOf(items: Label[], id: string) {
  return items.find((entry) => entry.id === id)?.name ?? "Unavailable";
}

export function Options({ items }: { items: Label[] | readonly string[] }) {
  return items.map((value) =>
    typeof value === "string" ? (
      <option value={value} key={value}>
        {title(value)}
      </option>
    ) : (
      <option value={value.id} key={value.id}>
        {value.name}
      </option>
    ),
  );
}

export function Fields({
  state,
  values,
  update,
  importing,
}: {
  state: LibraryContext;
  values: QuestionInput;
  update: (fields: Partial<QuestionInput>) => void;
  importing: boolean;
}) {
  const field = (key: keyof QuestionInput) => ({
    value: values[key],
    onChange: (
      event: React.ChangeEvent<
        HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
      >,
    ) => update({ [key]: event.target.value }),
  });
  return (
    <>
      <div className={styles.grid}>
        <label>
          Product
          <select {...field("productId")}>
            <Options items={state.products} />
          </select>
        </label>
        <label>
          Buyer
          <select {...field("buyerId")}>
            <Options items={state.buyers} />
          </select>
        </label>
        <label>
          Topic
          <select {...field("topicId")}>
            <Options items={state.topics} />
          </select>
        </label>
        <label>
          Journey
          <select {...field("journey")}>
            <Options
              items={["awareness", "consideration", "decision", "retention"]}
            />
          </select>
        </label>
        <label>
          Market
          <input maxLength={120} required {...field("market")} />
        </label>
        <label>
          Language
          <input
            maxLength={35}
            placeholder="en or en-IN"
            required
            {...field("language")}
          />
        </label>
        <label>
          Intent
          <input maxLength={120} required {...field("intent")} />
        </label>
        <label>
          Track
          <select {...field("track")}>
            <Options items={tracks} />
          </select>
        </label>
        <label>
          Specificity
          <select
            value={values.specificity ?? ""}
            onChange={(event) =>
              update({
                specificity: event.target.value
                  ? specificity.parse(event.target.value)
                  : undefined,
              })
            }
          >
            <option value="">Estimate from wording</option>
            <Options items={specificity.options} />
          </select>
        </label>
      </div>
      <label>
        Target URL
        <input type="url" maxLength={2048} required {...field("targetUrl")} />
      </label>
      {importing && (
        <label>
          Constraints
          <textarea rows={2} maxLength={500} {...field("constraints")} />
        </label>
      )}
      <label>
        Evidence
        <textarea
          rows={2}
          maxLength={1000}
          placeholder="A support ticket or sales question"
          {...field("evidence")}
        />
      </label>
    </>
  );
}
