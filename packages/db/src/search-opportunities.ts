import type {
  SearchIntelligence,
  SearchMetrics,
  SearchOpportunity,
} from "@repo/contracts";

type Demand = Pick<SearchMetrics, "impressions" | "position"> & {
  days?: number;
};
function sustained(metrics: Demand) {
  return (metrics.days ?? 0) >= 5 && metrics.impressions >= 30;
}

export function expansion(query: string, metrics: Demand) {
  return (
    sustained(metrics) &&
    metrics.position !== null &&
    metrics.position > 10 &&
    /^[\p{L}\p{N}][\p{L}\p{N}’'-]*(?: [\p{L}\p{N}’'-]+){1,7}$/u.test(query)
  );
}

const ctrByPosition = [
  0, 0.27, 0.15, 0.11, 0.08, 0.07, 0.05, 0.04, 0.03, 0.03, 0.025,
];
function weakCtr(metrics: SearchMetrics) {
  const expected =
    metrics.position === null
      ? null
      : ctrByPosition[Math.round(metrics.position)];
  return expected && metrics.ctr !== null && metrics.ctr < expected / 2
    ? expected
    : null;
}

function hostname(page: string) {
  return URL.parse(page)?.hostname.replace(/^www\./, "");
}

export function opportunities(
  result: SearchIntelligence,
  site: string,
): SearchOpportunity[] {
  const primary = site.toLowerCase().replace(/^www\./, "");
  const findings: SearchOpportunity[] = [];
  const mapped = new Map<string, SearchIntelligence["pairs"]>();
  for (const pair of result.pairs) {
    const peers = mapped.get(pair.query) ?? [];
    peers.push(pair);
    mapped.set(pair.query, peers);
  }
  for (const { page, current, previous } of result.pages) {
    const target = { page, query: null, otherPage: null };
    if (hostname(page) !== primary) {
      if (sustained(current))
        findings.push({
          ...target,
          kind: "other_host",
          evidence: `${current.impressions} impressions and ${current.clicks} clicks on a different host in this property.`,
          action:
            "Check whether this host should appear in Search. Its queries are excluded from content suggestions.",
        });
      continue;
    }
    if (
      previous &&
      sustained(previous) &&
      previous.clicks >= 5 &&
      current.clicks <= previous.clicks * 0.75 &&
      current.days > 0
    ) {
      findings.push({
        ...target,
        kind: "declining_page",
        evidence: `Clicks fell from ${previous.clicks} to ${current.clicks} across the two 28-day periods.`,
        action:
          "Check indexing and compare the queries bringing traffic to this page before revising it.",
      });
    }
    if (
      sustained(current) &&
      current.position !== null &&
      current.position >= 5 &&
      current.position <= 20
    ) {
      findings.push({
        ...target,
        kind: "near",
        evidence: `${current.impressions} impressions at average position ${current.position.toFixed(1)} across ${current.days} days.`,
        action:
          "Review the page’s most visible queries and make the relevant answers easier to find.",
      });
    }
  }
  for (const keyword of result.queries) {
    const { query } = keyword;
    const pairs = mapped.get(query);
    if (!pairs?.length || pairs.some((p) => hostname(p.page) !== primary))
      continue;
    const best = pairs.find((p) => p.current.days > 0);
    if (!best) continue;
    const { current, previous } = result.truncated ? best : keyword;
    const scope = result.truncated ? " on this page" : "";
    const target = { query, page: best.page, otherPage: null };
    if (
      previous &&
      result.comparable &&
      !result.truncated &&
      !previous.impressions &&
      sustained(current)
    ) {
      findings.push({
        ...target,
        kind: "new_query",
        evidence: `${current.impressions} impressions across ${current.days} days after none in the previous 28 days.`,
        action:
          "Inspect the page Google selected and confirm it answers the new search.",
      });
    }
    if (previous && current.days && previous.days) {
      if (
        sustained(current) &&
        current.impressions >= previous.impressions * 1.25 &&
        current.impressions - previous.impressions >= 10
      ) {
        findings.push({
          ...target,
          kind: "growing",
          evidence: `Query impressions${scope} rose from ${previous.impressions} to ${current.impressions}.`,
          action:
            "Check that this page still answers the growing query directly.",
        });
      }
      if (
        sustained(previous) &&
        current.impressions <= previous.impressions * 0.75 &&
        previous.impressions - current.impressions >= 10
      ) {
        findings.push({
          ...target,
          kind: "declining_query",
          evidence: `Query impressions${scope} fell from ${previous.impressions} to ${current.impressions}.`,
          action:
            "Compare search positions across the two periods and check the page for outdated information.",
        });
      }
    }
    if (!sustained(current)) continue;
    if (current.clicks === 0)
      findings.push({
        ...target,
        kind: "no_clicks",
        evidence: `${current.impressions} query impressions${scope} across ${current.days} days without a click.`,
        action:
          "Compare the title and snippet with the question the searcher is asking.",
      });
    const expected = weakCtr(current);
    if (current.clicks && expected) {
      findings.push({
        ...target,
        kind: "low_ctr",
        evidence: `${((100 * current.clicks) / current.impressions).toFixed(1)}% click-through rate${scope} across ${current.impressions} impressions. The benchmark for position ${Math.round(current.position!)} is ${Number((expected * 100).toFixed(1))}%.`,
        action:
          "Review the title and search snippet against the searcher's intent.",
      });
    }
    const rival = pairs.find(
      (p) =>
        p.page !== best.page &&
        p.current.days >= 5 &&
        p.current.impressions >= Math.max(10, best.current.impressions * 0.25),
    );
    if (rival && best.current.days >= 5) {
      findings.push({
        ...target,
        kind: "competing",
        otherPage: rival.page,
        evidence: `Two pages appeared for the same query with ${best.current.impressions} and ${rival.current.impressions} impressions.`,
        action:
          "Compare the pages’ search intent and internal links before deciding whether to combine them.",
      });
      continue;
    }
    const pair = best.current;
    if (expansion(query, pair)) {
      findings.push({
        ...target,
        kind: "expand",
        evidence: `This page appeared ${pair.impressions} times across ${pair.days} days at position ${pair.position!.toFixed(1)}.`,
        action:
          "Check the current answer on the page and add a focused section if the question is only partly covered.",
      });
    }
  }
  return findings;
}
