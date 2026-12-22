import { isDeepStrictEqual } from "node:util";
import {
  discoverCompetitors,
  extractMentions,
  rivalInput,
  type CandidateAction,
  type CompetitorCandidate,
  type CurrentUser,
  type Rival,
} from "@repo/contracts";
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  competitorCandidates as candidates,
  competitorReviews as reviews,
} from "./competitor-schema";
import { host, nameKey, type ComparisonScope } from "./competitor-answers";
import { competitors } from "./library-schema";
import { matches } from "./provider-targets";
import { required, WorkspaceError, type Tx } from "./tenant";

type Proposal = Pick<
  CompetitorCandidate,
  | "name"
  | "domain"
  | "answerId"
  | "promptId"
  | "observationId"
  | "excerpt"
  | "count"
>;
type Decision = typeof reviews.$inferSelect;

function suggestions(scope: ComparisonScope) {
  const groups = new Map<string, Proposal>();
  for (const { period, row, text, pages } of scope.samples) {
    if (period !== "current") continue;
    for (const { name, domain, excerpt } of discoverCompetitors(
      text,
      pages,
      scope.known,
    )) {
      const key = nameKey(name);
      const found = groups.get(key);
      if (found) {
        found.count++;
        found.domain ??= domain;
      } else {
        const { answerId, promptId, observationId } = row;
        groups.set(key, {
          name,
          domain,
          excerpt,
          answerId,
          promptId,
          observationId,
          count: 1,
        });
      }
    }
  }
  return groups;
}

function state(review: Decision | undefined): CompetitorCandidate["state"] {
  switch (review?.action) {
    case "merge":
      return "merged";
    case "exclude":
      return "excluded";
    case "accept":
      return "accepted";
    default:
      return "pending";
  }
}

function known(scope: ComparisonScope, name: string, domains: string[]) {
  const key = nameKey(name);
  const hosts = domains.map(host);
  return [...scope.known, ...scope.rivals.filter((r) => r.confirmed)].some(
    (item) =>
      [item.name, ...item.aliases].some((n) => nameKey(n) === key) ||
      item.domains?.some((domain) => hosts.includes(host(domain))),
  );
}

export async function discovered(tx: Tx, scope: ComparisonScope) {
  const { workspaceId, projectId } = scope;
  const groups = suggestions(scope);
  const saved = await tx
    .select()
    .from(candidates)
    .where(matches(scope, candidates));
  const stored = new Set(saved.map((c) => c.key));
  const fresh = Array.from(groups, ([key, value]) => ({
    key,
    ...value,
  })).filter(
    (c) =>
      !stored.has(c.key) && !known(scope, c.name, c.domain ? [c.domain] : []),
  );
  if (fresh.length) {
    for (let i = 0; i < fresh.length; i += 250) {
      await tx
        .insert(candidates)
        .values(
          fresh
            .slice(i, i + 250)
            .map(({ key, name, domain, answerId, excerpt }) => ({
              workspaceId,
              projectId,
              key,
              name,
              domain,
              answerId,
              excerpt,
            })),
        )
        .onConflictDoNothing();
    }
    saved.push(
      ...(await tx
        .select()
        .from(candidates)
        .where(
          and(
            matches(scope, candidates),
            inArray(
              candidates.key,
              fresh.map((c) => c.key),
            ),
          ),
        )),
    );
  }
  const decisions = await tx
    .select()
    .from(reviews)
    .where(matches(scope, reviews))
    .orderBy(desc(reviews.createdAt));
  const result: CompetitorCandidate[] = [];
  const current = new Map(
    scope.samples
      .filter((s) => s.period === "current")
      .map((s) => [s.row.answerId, s.row]),
  );
  const seen = new Set<string>();
  for (const row of saved) {
    const history = decisions.filter((d) => d.candidateId === row.id);
    const proposal = groups.get(row.key);
    const original = current.get(row.answerId);
    if (!proposal && (!original || !history.length)) continue;
    const item = proposal ?? {
      name: row.name,
      domain: row.domain,
      answerId: row.answerId,
      promptId: original!.promptId,
      observationId: original!.observationId,
      excerpt: row.excerpt,
      count: 1,
    };
    const domain = item.domain ? host(item.domain) : null;
    if (
      !history.length &&
      (known(scope, item.name, domain ? [domain] : []) ||
        (domain && seen.has(domain)))
    )
      continue;
    if (domain) seen.add(domain);
    const latest = history[0];
    result.push({
      ...item,
      id: row.id,
      state: state(latest),
      rivalId: latest?.after?.id ?? null,
      history: history.map((d) => ({
        action: d.action,
        actorName: d.actorName,
        createdAt: d.createdAt.toISOString(),
      })),
    });
  }
  return result.sort(
    (a, b) => b.count - a.count || a.name.localeCompare(b.name),
  );
}

function conflict(): never {
  throw new WorkspaceError(409, "CANDIDATE_CHANGED");
}

async function save(
  tx: Tx,
  scope: ComparisonScope,
  input: Omit<Rival, "id">,
  id: string | null,
) {
  const { workspaceId, projectId } = scope;
  const parsed = rivalInput.safeParse(input);
  if (!parsed.success) throw new WorkspaceError(400, "INVALID_RIVAL");
  const { name, ...data } = parsed.data;
  const [entry] = id
    ? await tx
        .update(competitors)
        .set({ name, data })
        .where(and(matches(scope, competitors), eq(competitors.id, id)))
        .returning({ id: competitors.id })
    : await tx
        .insert(competitors)
        .values({ workspaceId, projectId, name, data })
        .onConflictDoNothing()
        .returning({ id: competitors.id });
  if (!entry) conflict();
  return { id: entry.id, name, ...data };
}

async function fromText(
  tx: Tx,
  scope: ComparisonScope,
  name: string,
  answerId: string,
) {
  const sample = required(
    scope.samples.find(
      (s) => s.row.answerId === answerId && s.period === "current",
    ),
  );
  const [hit] = extractMentions(sample.text, [
    { name, aliases: [], exclusions: [] },
  ]);
  const key = nameKey(name);
  if (!hit || !key) throw new WorkspaceError(400, "MISSING_EXCERPT");
  const { workspaceId, projectId } = scope;
  const excerpt = sample.text.slice(Math.max(0, hit.start - 60), hit.end + 120);
  await tx
    .insert(candidates)
    .values({ workspaceId, projectId, name, key, answerId, excerpt })
    .onConflictDoNothing();
  const [row] = await tx
    .select()
    .from(candidates)
    .where(and(matches(scope, candidates), eq(candidates.key, key)));
  return required(row);
}

export async function changeCandidate(
  tx: Tx,
  scope: ComparisonScope,
  actor: CurrentUser,
  input: CandidateAction,
) {
  const { workspaceId, projectId } = scope;
  const stamp = {
    workspaceId,
    projectId,
    actorId: actor.id,
    actorName: actor.name,
  };
  if (input.action === "removeAlias") {
    const before = required(scope.rivals.find((r) => r.id === input.rivalId));
    if (!before.aliases.includes(input.alias)) conflict();
    const { id, ...rest } = before;
    const after = await save(
      tx,
      scope,
      { ...rest, aliases: before.aliases.filter((a) => a !== input.alias) },
      id,
    );
    const [row] = await tx
      .select()
      .from(candidates)
      .where(
        and(
          matches(scope, candidates),
          eq(candidates.key, nameKey(input.alias)),
        ),
      );
    if (row)
      await tx.insert(reviews).values({
        ...stamp,
        candidateId: row.id,
        action: input.action,
        before,
        after,
      });
    return;
  }
  const row =
    input.action === "add"
      ? await fromText(tx, scope, input.name, input.answerId)
      : required(
          (
            await tx
              .select()
              .from(candidates)
              .where(
                and(matches(scope, candidates), eq(candidates.id, input.id)),
              )
          )[0],
        );
  const { name, excerpt } = row;
  if (
    !scope.samples.some(
      (s) => s.period === "current" && s.row.answerId === row.answerId,
    ) &&
    !suggestions(scope).has(row.key)
  )
    throw new WorkspaceError(404, "NOT_FOUND");
  const [latest] = await tx
    .select()
    .from(reviews)
    .where(and(matches(scope, reviews), eq(reviews.candidateId, row.id)))
    .orderBy(desc(reviews.createdAt))
    .limit(1);
  const pending = state(latest) === "pending";
  if ((input.action === "undo") === pending) conflict();
  let before: Rival | null = null;
  let after: Rival | null = null;
  if (input.action === "accept" || input.action === "add") {
    if (known(scope, name, input.domains)) conflict();
    before = scope.rivals.find((r) => nameKey(r.name) === row.key) ?? null;
    after = await save(
      tx,
      scope,
      {
        name,
        domains: input.domains,
        aliases: before?.aliases ?? [],
        exclusions: before?.exclusions ?? [],
        evidence: excerpt.slice(0, 1000),
        confirmed: true,
      },
      before?.id ?? null,
    );
  } else if (input.action === "merge") {
    before = required(
      scope.rivals.find((r) => r.id === input.rivalId && r.confirmed),
    );
    if (known(scope, name, [])) conflict();
    const { id, ...rest } = before;
    after = await save(
      tx,
      scope,
      { ...rest, aliases: [...rest.aliases, name] },
      id,
    );
  } else if (input.action === "undo" && latest?.after) {
    before = required(scope.rivals.find((r) => r.id === latest.after!.id));
    if (!isDeepStrictEqual(before, latest.after)) conflict();
    const { id, ...data } = latest.before ?? { ...before, confirmed: false };
    after = await save(tx, scope, data, id);
  }
  await tx.insert(reviews).values({
    ...stamp,
    candidateId: row.id,
    action: input.action === "add" ? "accept" : input.action,
    before,
    after,
  });
}
