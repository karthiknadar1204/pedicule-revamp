import type { KeywordResearch, KeywordResponse } from "@repo/contracts";
import type { KeywordRun, KeywordStep } from "./keyword-schema";

export function rankPosition(domain: string, receipt: KeywordResponse) {
  return (
    receipt.results?.find(
      (r) => r.domain === domain || r.domain.endsWith("." + domain),
    )?.position ?? null
  );
}

export const rankMicros = (depth: 30 | 100) => (depth / 10 + 1) * 600;

export function confirmDrops(steps: KeywordStep[], domain: string) {
  const regular = steps.find((s) => s.depth === 30 && s.verifyDrop?.length);
  if (
    !regular ||
    !regular.receipts.length ||
    regular.receipts.some((r) => r.status === "pending")
  )
    return;
  const missing = regular.keywords.filter((k, i) => {
    const receipt = regular.receipts[i];
    return (
      regular.verifyDrop?.includes(k) &&
      receipt?.status === "complete" &&
      receipt.results &&
      rankPosition(domain, receipt) === null
    );
  });
  delete regular.verifyDrop;
  if (missing.length)
    steps.push({
      operation: "rank",
      language: regular.language,
      depth: 100,
      keywords: missing,
      estimate: missing.length * rankMicros(100),
      receipts: [],
    });
}

const day = 86_400_000;
export function rankSchedule(
  runs: KeywordRun[],
  seeds: KeywordResearch["seeds"],
  now: number,
) {
  const tracked = seeds.filter((s) => s.track).map((s) => s.keyword);
  const due: string[] = [],
    verify: string[] = [];
  let sweep = false,
    confirmation = false;
  for (const keyword of tracked) {
    const history = runs.flatMap((run) =>
      [...run.steps].reverse().flatMap((step) => {
        if (
          step.operation !== "rank" ||
          now - run.createdAt.getTime() > 35 * day
        )
          return [];
        const receipt = step.receipts[step.keywords.indexOf(keyword)];
        if (receipt?.status !== "complete" || !receipt.results) return [];
        return [
          {
            age: now - run.createdAt.getTime(),
            depth: step.depth ?? 10,
            position: rankPosition(run.domain, receipt),
          },
        ];
      }),
    );
    const latest = history[0];
    const ranked = history.find((row) => row.position !== null);
    const deep = history.find((row) => row.depth === 100);
    const lost = latest?.depth === 30 && latest.position === null && !!ranked;
    if (!lost && latest && latest.age < day) continue;
    if (!ranked && deep && deep.age < 28 * day) continue;
    if (
      !lost &&
      latest?.position &&
      latest.position > 30 &&
      deep &&
      deep.age < 7 * day
    )
      continue;
    if (lost) confirmation = true;
    if (!deep || deep.age >= 7 * day) sweep = true;
    if (latest?.position && latest.position <= 30) verify.push(keyword);
    due.push(keyword);
  }
  const depth = confirmation || sweep ? 100 : 30;
  return {
    due,
    depth,
    confirmation,
    verify: depth === 30 ? verify : [],
    skipped: tracked.length - due.length,
  } as const;
}
