import {
  normalizeTopic,
  type CrawlPage,
  type KeywordCountry,
  type Opportunity,
} from "@repo/contracts";
import { pageKey } from "./opportunity-matching";
import {
  clusterFocus,
  coverageIndex,
  alreadyRanks,
  passesJudge,
  researchValue,
  demandSource,
  formatCapacity,
  pageSubjects,
  pageTypeOf,
  primaryTerm,
  type Thresholds,
} from "./idea-rules";

export type Entry = {
  topic: string;
  position: number;
  destination: string | null;
  phase: string | null;
  googleOnly: boolean;
  active: boolean;
  title: string;
  keyword: string;
  createdAt: Date;
  cluster: string | null;
  draftTitles: string[];
};

export type PendingIdea = {
  grantId: string;
  country: KeywordCountry;
  topic: Opportunity;
  addedAt: string;
};

export function targets(weekly: number) {
  return {
    visible: Math.max(6, weekly * 2),
    reserve: Math.min(100, Math.max(8, weekly * 8)),
    refill: Math.max(4, weekly * 4),
  };
}

export function holdsSlot(row: Entry) {
  return row.active && (row.phase !== "blocked" || row.draftTitles.length > 0);
}

export function capacity(
  rows: Entry[],
  backlog: PendingIdea[],
  weekly: number,
) {
  const limits = targets(weekly);
  const visible = rows.filter(
    (r) =>
      r.phase &&
      ["queued", "researching", "awaiting plan", "planned"].includes(r.phase),
  ).length;
  const count = visible + backlog.length;
  const clusters = rows
    .filter(holdsSlot)
    .flatMap((r) => (r.cluster ? [r.cluster] : []));
  return {
    room: Math.max(0, limits.visible - visible),
    otherRoom: Math.max(
      0,
      6 - rows.filter((row) => row.phase === "other").length,
    ),
    backlogRoom: Math.max(0, limits.reserve - count),
    short: count < limits.refill,
    backlogCount: backlog.length,
    focus: clusterFocus(clusters),
    clusters: [
      ...new Set(
        [...clusters, ...backlog.map(({ topic }) => cluster(topic))]
          .map(normalizeTopic)
          .filter(Boolean),
      ),
    ],
    rows,
    backlog,
    weekly,
  };
}

type Inventory = ReturnType<typeof capacity> & {
  grantId: string;
  country: KeywordCountry;
  ageDays: number;
  subjects: Set<string>;
  now: number;
};

export function editorial(topic: Opportunity) {
  return ["create", "refresh", "improve"].includes(topic.action);
}

function cluster(topic: Opportunity) {
  return normalizeTopic(
    topic.keywords[0]?.cluster ?? topic.assessment?.pillar ?? "",
  );
}

export function editDestination(topic: Opportunity) {
  if (topic.action !== "improve" && topic.action !== "refresh") return null;
  return topic.pages[0]?.url ?? null;
}

function opportunityValue(topic: Opportunity) {
  const first = topic.keywords[0];
  return first ? researchValue(first) : 0;
}

function worth(topic: Opportunity) {
  const weakness =
    topic.factors.find((f) => f.label === "Page-one competition")?.points ?? 0;
  return (
    weakness + 1.5 * Math.log10(Math.max(10, topic.keywords[0]?.volume ?? 0))
  );
}

function validPending(topic: Opportunity, pages: CrawlPage[]) {
  const source = topic.pages[0];
  if (!source) return false;
  const page = pages.find((p) => pageKey(p.url) === pageKey(source.url));
  if (!page) return false;
  const clean = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();
  return [page.text, page.title, page.description, ...page.headings].some(
    (text) => text && clean(text).includes(clean(source.evidence)),
  );
}

export function chooseIdeas(
  queue: Inventory,
  topics: Opportunity[],
  pages: CrawlPage[],
  thresholds: Thresholds,
  pendingOnly: boolean,
) {
  const { rows, grantId, country, now } = queue;
  const existing = new Map(topics.map((t) => [t.id, t]));
  const active = rows.filter(holdsSlot).map((row) => {
    const current = existing.get(row.topic);
    const origin = current?.keywords[0]?.cluster;
    return current &&
      origin &&
      normalizeTopic(primaryTerm(current)) === normalizeTopic(row.keyword)
      ? { ...row, cluster: origin }
      : row;
  });
  const subjects = coverageIndex(pageSubjects(pages));
  const taken = coverageIndex(
    rows.flatMap((r) => [r.title, r.keyword, ...r.draftTitles]),
  );
  const ids = new Set(rows.map((r) => r.topic));
  const destinations = new Set(
    active.flatMap((r) => (r.destination ? [pageKey(r.destination)] : [])),
  );

  const saved: PendingIdea[] = [];
  const newIdeas: PendingIdea[] = [];
  const clusters = new Set(
    active.flatMap((r) => (r.cluster ? [normalizeTopic(r.cluster)] : [])),
  );
  const qualifications = new Map<string, string>();
  const measured = (topic: Opportunity) =>
    demandSource(topic, thresholds) === "measured";
  const covered = (topic: Opportunity) =>
    ids.has(topic.id) ||
    taken.covers(primaryTerm(topic)) ||
    (topic.action === "create" &&
      (subjects.covers(primaryTerm(topic)) ||
        alreadyRanks(primaryTerm(topic), topic.search)));
  const destination = (topic: Opportunity) => {
    const url = editDestination(topic);
    return url ? pageKey(url) : null;
  };
  function remember(topic: Opportunity) {
    ids.add(topic.id);
    taken.add(primaryTerm(topic));
    const page = destination(topic);
    if (page) destinations.add(page);
    const pillar = cluster(topic);
    if (pillar) clusters.add(pillar);
  }
  for (const item of [...queue.backlog].sort(
    (a, b) => Date.parse(a.addedAt) - Date.parse(b.addedAt),
  )) {
    const fresh = existing.get(item.topic.id);
    if (
      fresh &&
      (!editorial(fresh) || (item.topic.assessment && !fresh.assessment))
    )
      continue;
    if (!fresh && !pendingOnly && item.topic.assessment) continue;
    const topic = fresh ?? item.topic;
    if (topic.assessment && !passesJudge(topic.assessment)) continue;
    const page = destination(topic);
    if (
      covered(topic) ||
      (page && destinations.has(page)) ||
      !validPending(topic, pages)
    )
      continue;
    if (!fresh && topic.questions.length) continue;
    saved.push({ ...item, topic });
    remember(topic);
  }
  const history = [
    ...active,
    ...saved.map(({ topic, addedAt }) => ({
      keyword: primaryTerm(topic),
      createdAt: new Date(addedAt),
    })),
  ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const formats = formatCapacity(queue.ageDays, history, now);
  const room = Math.max(
    0,
    queue.backlogRoom + queue.backlog.length - saved.length,
  );
  const googleCount =
    active.filter((r) => r.googleOnly).length +
    saved.filter((i) => demandSource(i.topic, thresholds) === "search").length;
  let googleRoom = Math.min(
    6,
    Math.floor((history.length + 6) / 2) - googleCount,
  );
  const impressions = (t: Opportunity) =>
    t.search.reduce((n, s) => n + s.impressions, 0);
  const demand = topics
    .filter(editorial)
    .map((topic) => ({ topic, source: demandSource(topic, thresholds) }));
  const focus = clusterFocus(
    active.flatMap((r) => (r.cluster ? [r.cluster] : [])),
  );
  const candidates = demand
    .filter(
      (r) =>
        r.source === "measured" &&
        !covered(r.topic) &&
        pageTypeOf(primaryTerm(r.topic)) !== "self-promo",
    )
    .sort(
      (a, b) =>
        opportunityValue(b.topic) - opportunityValue(a.topic) ||
        (b.topic.keywords[0]?.volume ?? 0) - (a.topic.keywords[0]?.volume ?? 0),
    );
  const distinct = coverageIndex([]);
  const pool = candidates.filter(({ topic }) => {
    const term = primaryTerm(topic);
    if (distinct.covers(term)) return false;
    distinct.add(term);
    return true;
  });
  const shortlist =
    pendingOnly || room === 0 || pool.length < 2
      ? []
      : pool
          .slice(0, Math.min(12, room + 4))
          .map(({ topic }) => primaryTerm(topic));
  const ordered = [
    ...demand
      .filter((r) => r.source === "search")
      .sort((a, b) => impressions(b.topic) - impressions(a.topic)),
    ...pool.sort(
      ({ topic: a }, { topic: b }) =>
        Number(cluster(b) === focus) - Number(cluster(a) === focus) ||
        worth(b) - worth(a) ||
        opportunityValue(b) - opportunityValue(a),
    ),
    ...demand.filter((r) => r.source === "questions"),
  ];
  let topicLocked = 0;
  for (const { topic, source } of ordered) {
    if (pendingOnly || newIdeas.length + topicLocked >= room) break;
    const term = primaryTerm(topic);
    const page = destination(topic);
    if (covered(topic) || (page && destinations.has(page))) continue;
    const type = pageTypeOf(term);
    if (type === "self-promo") continue;
    const google =
      source === "search" && (topic.assessment || topic.action === "create");
    if (
      google &&
      (googleRoom <= 0 ||
        type ||
        !topic.search.some((s) =>
          normalizeTopic(s.query)
            .split(" ")
            .some((word) => queue.subjects.has(word)),
        ))
    )
      continue;
    const pillar = cluster(topic);
    if (
      source === "measured" &&
      queue.ageDays < 90 &&
      pillar &&
      !clusters.has(pillar) &&
      clusters.size >= 2
    ) {
      topicLocked++;
      continue;
    }
    if (type === "versus") {
      if (!formats.versus) continue;
      formats.versus--;
    }
    if (type === "listicle" || type === "glossary") {
      if (!formats.listLike) continue;
      formats.listLike--;
    }
    if (google) googleRoom--;
    if (measured(topic)) qualifications.set(topic.id, term);
    newIdeas.push({
      grantId,
      country,
      topic,
      addedAt: new Date(now).toISOString(),
    });
    remember(topic);
  }
  const other = pendingOnly
    ? []
    : topics
        .filter(
          (t) =>
            !editorial(t) &&
            !ids.has(t.id) &&
            !["gap", "defer"].includes(t.action),
        )
        .slice(0, queue.otherRoom);
  const admitted = [...saved, ...newIdeas];
  const selected = [
    ...admitted.slice(0, queue.room).map((r) => r.topic),
    ...other,
  ];
  const qualified = [...qualifications.values()];
  const remaining = Math.max(0, queue.room - admitted.length);
  const backlogRoom = Math.max(0, room - newIdeas.length);
  const researchRoom =
    pendingOnly || !backlogRoom
      ? 0
      : Math.max(
          remaining - topicLocked,
          Number(!qualified.length && !topicLocked),
        );
  return {
    qualified,
    shortlist,
    selected,
    approved: newIdeas.length,
    fullAtStart: room === 0,
    room: remaining,
    researchRoom,
    backlogRoom,
    backlog: admitted.slice(queue.room),
    backlogCount: saved.length,
    short:
      targets(queue.weekly).visible - queue.room + admitted.length <
      targets(queue.weekly).refill,
    focus,
    clusters: [...clusters],
    ...thresholds,
  };
}
