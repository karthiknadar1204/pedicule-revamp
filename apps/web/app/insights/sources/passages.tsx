"use client";

import Link from "next/link";
import { useState } from "react";
import { time } from "../../dashboard/providers/format";
import { Observed, Outside } from "./common";
import ui from "../insights.module.css";
import css from "./sources.module.css";

type Choice = {
  id: string;
  market: string;
  observedAt: string;
  text: string;
  title: string | null;
  url: string;
  finalUrl: string | null;
  owned: boolean;
  rival: string | null;
};

export function Passages({
  choices,
  markets,
  base,
}: {
  choices: Choice[];
  markets: string[];
  base: string;
}) {
  const [selected, pick] = useState(markets[0]);
  const market = selected && markets.includes(selected) ? selected : markets[0];
  const pages = choices.filter((p) => p.market === market);
  return (
    <>
      <label className={css.controls}>
        Market
        <select
          aria-label="Comparison market"
          value={market}
          onChange={(e) => pick(e.target.value)}
        >
          {markets.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      <div className={ui.grid} key={market}>
        <Passage
          title="Owned page version"
          choices={pages.filter((p) => p.owned)}
          base={base}
        />
        <Passage
          title="Competitor page version"
          choices={pages.filter((p) => !p.owned)}
          base={base}
        />
      </div>
    </>
  );
}

function Passage({
  title,
  choices,
  base,
}: {
  title: string;
  choices: Choice[];
  base: string;
}) {
  const [id, pick] = useState(choices[0]?.id);
  const selected = choices.find((c) => c.id === id) ?? choices[0]!;
  return (
    <section className={ui.panel}>
      <label className={css.controls}>
        {title}
        <select
          aria-label={title}
          value={selected.id}
          onChange={(e) => pick(e.target.value)}
        >
          {choices.map((c) => (
            <option key={c.id} value={c.id}>
              {c.url} · {time(c.observedAt)}
            </option>
          ))}
        </select>
      </label>
      <div className={css.summary}>
        <h2>
          {selected.rival && selected.rival + " · "}
          {selected.title ?? selected.url}
        </h2>
        <Outside href={selected.finalUrl ?? selected.url} />
        <div className={ui.spread}>
          <span className={ui.muted}>
            <Observed date={selected.observedAt} /> · {selected.market}
          </span>
          <Link
            href={
              base +
              "&article=" +
              encodeURIComponent(selected.url) +
              "&versionId=" +
              selected.id
            }
            prefetch={false}
            scroll={false}
            aria-haspopup="dialog"
          >
            View inspection
          </Link>
        </div>
      </div>
      <blockquote className={css.passage}>{selected.text}</blockquote>
    </section>
  );
}
