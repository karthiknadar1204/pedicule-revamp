import { sourceDomain, type SourcePage } from "@repo/contracts";
import Link from "next/link";
import { Passages } from "./passages";
import { external, PageState } from "./common";
import ui from "../insights.module.css";
import css from "./sources.module.css";

export function Compare({
  inventory,
  base,
}: {
  inventory: SourcePage[];
  base: string;
}) {
  const owned = inventory.filter((page) => page.owned);
  const rivals = inventory.filter((page) => !page.owned && page.rival);
  const choices = [...owned, ...rivals].flatMap((page) =>
    page.versions.flatMap(({ id, market, observedAt, audit }) => {
      if (
        audit.status !== "ready" ||
        !audit.excerpt ||
        audit.articleStatus === "outside_scope"
      )
        return [];
      const destination = audit.finalUrl && external(audit.finalUrl);
      if (
        !destination ||
        sourceDomain(destination.hostname) !==
          sourceDomain(new URL(page.url).hostname)
      )
        return [];
      return [
        {
          id,
          market,
          observedAt,
          text: audit.excerpt,
          title: audit.title,
          url: page.url,
          finalUrl: audit.finalUrl,
          owned: page.owned,
          rival: page.rival,
        },
      ];
    }),
  );
  const competitorMarkets = new Set(
    choices.filter((p) => !p.owned).map((p) => p.market),
  );
  const markets = [
    ...new Set(
      choices
        .filter((p) => p.owned && competitorMarkets.has(p.market))
        .map((p) => p.market),
    ),
  ];
  return (
    <>
      <div className={css.summary}>
        <h2>Compare passages</h2>
        <p className={ui.muted}>
          {markets.length
            ? "Choose two saved versions from the same market. These excerpts come directly from the inspected HTML."
            : "Inspect an owned page and a confirmed competitor’s page in the same market to compare readable passages."}
        </p>
      </div>
      {markets.length > 0 && (
        <Passages base={base} choices={choices} markets={markets} />
      )}
      <div className={ui.grid}>
        {[owned, rivals].map((pages, index) => (
          <section key={index} className={ui.card + " " + css.section}>
            <div className={ui.bar}>
              <h2>{index ? "Competitor pages" : "Owned pages"}</h2>
              <span className={ui.tag}>{pages.length}</span>
            </div>
            {!pages.length && (
              <p className={ui.detail}>
                {index
                  ? "No pages from confirmed competitor domains in this report."
                  : "No owned pages in this report."}
              </p>
            )}
            {pages.map((page) => (
              <div key={page.url} className={ui.detail}>
                <Link
                  prefetch={false}
                  scroll={false}
                  aria-haspopup="dialog"
                  href={base + "&article=" + encodeURIComponent(page.url)}
                >
                  {page.url}
                </Link>
                <div className={ui.spread}>
                  <span className={ui.muted}>
                    {page.rival && page.rival + " · "}
                    {page.markets.join(", ")}
                  </span>
                  <PageState page={page} />
                </div>
              </div>
            ))}
          </section>
        ))}
      </div>
    </>
  );
}
