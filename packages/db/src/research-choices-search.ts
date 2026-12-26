import { day } from "./keyword-rules";
import {
  existingTopics,
  topicWords,
  type ResearchHistory,
  type ResearchProfile,
  type SearchDay,
} from "./research-choices-history";
import {
  matchesBlockedTopic,
  normalizeKeyword,
  pageTypeOf,
  rejectionReason,
  similar,
  type JudgedCandidate,
} from "./research-choices-math";
import { judgeCandidates, type ResearchModel } from "./research-choices-model";
import { ResearchPaused } from "./research-pause";

type SearchStats = { total: number; fromSearch: number; approved: number };
type Observation = {
  keyword: string;
  days: number;
  impressions: number;
  position: number;
};
export type SearchDecision = Observation & {
  status: "approved" | "pending" | "rejected" | "skipped" | "deferred";
  reason: string;
  verdict: JudgedCandidate | null;
};

function windowDemand(search: SearchDay[], now: Date) {
  const since = new Date(now.getTime() - 28 * day).toISOString().slice(0, 10);
  const today = now.toISOString().slice(0, 10);
  const dates = new Set<string>();
  const terms = new Map<
    string,
    { dates: Set<string>; sum: number; weight: number }
  >();
  for (const { date, queries } of search) {
    if (date < since || date > today) continue;
    dates.add(date);
    for (const query of queries) {
      const keyword = normalizeKeyword(query.query);
      if (!keyword) continue;
      const tally = terms.get(keyword) ?? {
        dates: new Set<string>(),
        sum: 0,
        weight: 0,
      };
      tally.dates.add(date);
      tally.sum += query.impressions;
      tally.weight += query.impressions * (query.position || 100);
      terms.set(keyword, tally);
    }
  }
  const rows = [...terms]
    .map(([keyword, { dates, sum, weight }]) => ({
      keyword,
      days: dates.size,
      impressions: sum,
      position: sum ? weight / sum : 100,
    }))
    .sort((a, b) => b.impressions - a.impressions);
  return { days: dates.size, rows };
}

export function searchPlan(
  profile: ResearchProfile,
  history: ResearchHistory,
  now: Date,
  stats: SearchStats,
) {
  const { days, rows } = windowDemand(history.search, now);
  const room = Math.max(
    0,
    Math.min(6, Math.floor((stats.total + 6) / 2) - stats.fromSearch),
  );
  const batch: SearchDecision[] = [];
  const words = (text: string) =>
    new Set(normalizeKeyword(text).split(" ").filter(Boolean));
  const existing = existingTopics(history);
  const prior = existing.texts.map(words);
  const vocabulary = topicWords(profile);
  function skip(row: Observation) {
    if (days < 25) return "Fewer than 25 days of Search Console history";
    const parts = row.keyword.split(" ");
    if (
      parts.length < 2 ||
      parts.length > 8 ||
      !/^[\p{N}\p{L}][\p{N}\p{L}\s’'-]*$/u.test(row.keyword)
    )
      return "Invalid search phrase";
    if (row.days < 5) return "Observed on fewer than five days";
    if (!parts.some((term) => vocabulary.has(term)))
      return "Outside the site profile";
    if (row.impressions < 30) return "Fewer than 30 impressions";
    if (row.position <= 10) return "Already ranks in the top ten";
    if (pageTypeOf(row.keyword)) return "Restricted article format";
    if (matchesBlockedTopic(row.keyword, profile.blockedTopics))
      return "Excluded topic";
    if (existing.keywords.has(row.keyword)) return "Existing keyword";
    const terms = words(row.keyword);
    if (prior.some((known) => similar(terms, known)))
      return "Similar to an existing topic";
    return null;
  }
  const decisions = rows.map((row): SearchDecision => {
    const cause = skip(row);
    if (cause)
      return { ...row, status: "skipped", reason: cause, verdict: null };
    const decision: SearchDecision = {
      ...row,
      status: "deferred",
      reason: room
        ? "Outside the qualification batch"
        : "Search Console share limit reached",
      verdict: null,
    };
    if (batch.length < Math.min(10, room * 2)) batch.push(decision);
    return decision;
  });
  return { decisions, batch, room, days };
}

export function applySearchJudgments(
  plan: ReturnType<typeof searchPlan>,
  approved: number,
  votes: JudgedCandidate[],
) {
  let queued = 0;
  for (const [index, row] of plan.batch.entries()) {
    const verdict = votes[index];
    if (!verdict) {
      row.reason = "Missing qualification result";
      continue;
    }
    row.verdict = verdict;
    const reason = rejectionReason(verdict);
    if (queued >= plan.room) {
      row.reason = "Search Console share limit reached";
    } else if (reason) {
      row.reason = reason;
      row.status = "rejected";
    } else {
      row.status = approved + queued < 6 ? "approved" : "pending";
      row.reason = "Qualified from Search Console demand";
      queued++;
    }
  }
}

export async function searchDemand(
  profile: ResearchProfile,
  history: ResearchHistory,
  now: Date,
  stats: SearchStats,
  model: ResearchModel,
) {
  const plan = searchPlan(profile, history, now, stats);
  const { decisions, batch, room, days } = plan;
  const candidates = batch.map(({ keyword }) => ({
    keyword,
    volume: null,
    kd: null,
  }));
  try {
    const results = await judgeCandidates(
      profile,
      candidates,
      model,
      "judge-search",
    );
    applySearchJudgments(plan, stats.approved, results);
  } catch (error) {
    if (error instanceof ResearchPaused) throw error;
    for (const row of batch)
      row.reason = "Search Console qualification unavailable";
  }
  return { decisions, room, days };
}
