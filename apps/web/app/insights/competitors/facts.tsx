import type { ApprovedFact, Claim, CompetitorReport } from "@repo/contracts";
import { ArrowUpRight, BookOpenCheck, Plus } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { periodName } from "../links";
import ui from "../insights.module.css";
import css from "./claims.module.css";

type Subject = Claim | ApprovedFact;

export function Context({
  data,
  item,
}: {
  data: CompetitorReport;
  item: Subject;
}) {
  const product = data.products.find(({ id }) => id === item.productId);
  return (
    <span className={ui.muted}>
      {[
        product ? "Tracked product · " + product.name : "Archived product",
        item.market,
        item.plan || "Plan unspecified",
      ].join(" · ")}
    </span>
  );
}

export function Reviewer({
  actorName,
  createdAt,
}: {
  actorName: string;
  createdAt: string;
}) {
  const reviewed = new Date(createdAt);
  return (
    <span className={ui.muted}>
      {actorName} ·{" "}
      <time dateTime={createdAt}>
        {reviewed.toLocaleString("en-US", {
          timeZone: "UTC",
          dateStyle: "medium",
          timeStyle: "short",
        })}{" "}
        UTC
      </time>
    </span>
  );
}

function Fact({ item }: { item: ApprovedFact }) {
  const { source, validFrom, validTo } = item;
  return (
    <div className={css.fact}>
      <div>
        <strong>{item.value}</strong>
        <p className={ui.muted}>
          {validTo
            ? periodName(validFrom, validTo)
            : "From " + periodName(validFrom, validFrom)}
        </p>
      </div>
      <div>
        <a
          href={source}
          title={source}
          target="_blank"
          rel="noopener noreferrer"
        >
          {new URL(source).hostname} <ArrowUpRight aria-hidden size={14} />
        </a>
        {item.independent && (
          <span className={css.tag}>Independent source</span>
        )}
        <Reviewer actorName={item.actorName} createdAt={item.createdAt} />
      </div>
    </div>
  );
}

export function Facts({
  data,
  canManage,
  edit,
}: {
  data: CompetitorReport;
  canManage: boolean;
  edit: (fact: ApprovedFact | null) => void;
}) {
  const replaced = new Set(data.facts.map((f) => f.insteadOf));
  const byId = new Map(data.facts.map((f) => [f.id, f]));
  const latest = data.facts.filter((f) => !replaced.has(f.id));
  function history(item: ApprovedFact) {
    const earlier: ApprovedFact[] = [];
    let id = item.insteadOf;
    while (id && earlier.length < data.facts.length) {
      const version = byId.get(id);
      if (!version) break;
      earlier.push(version);
      id = version.insteadOf;
    }
    return earlier;
  }
  return (
    <section className={ui.card}>
      <div className={ui.bar}>
        <h2>Approved facts</h2>
        {canManage && data.products.length > 0 && (
          <Button onClick={() => edit(null)}>
            <Plus aria-hidden /> Add fact
          </Button>
        )}
      </div>
      {latest.length === 0 && (
        <div className={css.empty}>
          <BookOpenCheck aria-hidden size={24} />
          <strong>No approved facts yet</strong>
          <p>
            Use a dated source to check prices and features against saved
            answers.
          </p>
        </div>
      )}
      {latest.map((fact) => {
        const past = history(fact);
        return (
          <article key={fact.id} className={css.record}>
            <div className={ui.spread}>
              <div className={css.label}>
                <h3>
                  {fact.company} · {fact.attribute}
                </h3>
                <Context data={data} item={fact} />
              </div>
              {canManage && (
                <Button variant="outline" size="sm" onClick={() => edit(fact)}>
                  Revise fact
                </Button>
              )}
            </div>
            <Fact item={fact} />
            {past.length > 0 && (
              <details className={css.previous}>
                <summary>Earlier versions ({past.length})</summary>
                {past.map((item) => (
                  <Fact key={item.id} item={item} />
                ))}
              </details>
            )}
          </article>
        );
      })}
    </section>
  );
}

export function SubjectFields({
  data,
  initial,
}: {
  data: CompetitorReport;
  initial: Subject | null;
}) {
  const names = new Set([
    data.company,
    ...data.rivals.filter((r) => r.confirmed).map((r) => r.name),
  ]);
  const prior = initial && "insteadOf" in initial ? initial : null;
  if (initial) names.add(initial.company);
  return (
    <>
      <label>
        Company
        <select
          disabled={!!prior}
          name="company"
          defaultValue={initial?.company ?? data.company}
          required
        >
          {[...names].map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      <label>
        Plan
        <Input
          readOnly={!!prior}
          name="plan"
          maxLength={120}
          defaultValue={initial?.plan}
          placeholder="Unspecified"
        />
      </label>
      <label>
        Attribute
        <Input
          readOnly={!!prior}
          name="attribute"
          maxLength={160}
          defaultValue={initial?.attribute}
          required
          placeholder="e.g. price"
        />
      </label>
      <label>
        Value
        <Input
          name="value"
          maxLength={500}
          defaultValue={prior?.value ?? ""}
          required
          placeholder="e.g. USD 19/month"
        />
      </label>
    </>
  );
}

export function FactFields({
  data,
  initial,
}: {
  data: CompetitorReport;
  initial: Subject | null;
}) {
  const prior = initial && "insteadOf" in initial ? initial : null;
  const markets = new Set(data.answers.map((answer) => answer.market));
  const [independent, setIndependent] = useState(prior?.independent ?? false);
  return (
    <>
      {initial && !prior && (
        <p className={ui.muted}>
          The assistant reported <strong>{initial.value}</strong>. Enter the
          value from your source.
        </p>
      )}
      <div className={css.grid}>
        <label>
          Product
          <select
            disabled={!!prior}
            name="productId"
            defaultValue={initial?.productId}
            required
          >
            {data.products.map((product) => (
              <option key={product.id} value={product.id}>
                {product.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Country
          <Input
            readOnly={!!prior}
            name="market"
            maxLength={120}
            required
            defaultValue={
              initial?.market ?? (markets.size === 1 ? [...markets][0] : "")
            }
          />
        </label>
        <SubjectFields data={data} initial={initial} />
      </div>
      <label>
        Source URL
        <Input
          name="source"
          type="url"
          maxLength={2048}
          required
          defaultValue={prior?.source}
          onChange={() => setIndependent(false)}
          placeholder="https://"
        />
      </label>
      <div className={css.grid}>
        <label>
          Valid from
          <Input
            name="validFrom"
            type="date"
            required
            defaultValue={prior?.validFrom}
          />
        </label>
        <label>
          Valid through
          <Input
            name="validTo"
            type="date"
            defaultValue={prior?.validTo ?? ""}
          />
        </label>
      </div>
      <label className={css.check}>
        <Checkbox
          name="independent"
          checked={independent}
          onCheckedChange={setIndependent}
        />{" "}
        Independent source
      </label>
      <p className={ui.muted}>
        A conflicting claim about a competitor needs an independent source
        before it can be marked contradicted.
      </p>
    </>
  );
}
