import { createHash } from "node:crypto";
import {
  compareFact,
  extractClaims,
  type Claim,
  type ClaimInput,
  type ClaimReviewInput,
  type ApprovedFact,
  type CurrentUser,
  type FactInput,
} from "@repo/contracts";
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  compareAnswers,
  host,
  type Compared,
  type ComparisonScope,
} from "./competitor-answers";
import {
  approvedFacts,
  claimEvidence,
  claimReviews,
  claims,
} from "./competitor-schema";
import { matches } from "./provider-targets";
import { required, WorkspaceError, type Tx } from "./tenant";

type Statement = Omit<Claim, "id" | "reviews" | "evidence">;
type Entry = Statement &
  Pick<ClaimInput, "answerId" | "excerpt"> & { start: number; end: number };
function normalized(s: string) {
  return s.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
}
function subject(s: Statement) {
  return [s.company, s.productId, s.market, s.plan, s.attribute].map(
    normalized,
  );
}
function identity(s: Statement) {
  return createHash("sha256")
    .update(JSON.stringify([...subject(s), normalized(s.value)]))
    .digest("hex");
}
function attribution(actor: CurrentUser) {
  return { actorId: actor.id, actorName: actor.name };
}
export async function facts(
  tx: Tx,
  scope: ComparisonScope,
): Promise<ApprovedFact[]> {
  const list = await tx
    .select()
    .from(approvedFacts)
    .where(matches(scope, approvedFacts))
    .orderBy(desc(approvedFacts.createdAt));
  return list.map((row) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
  }));
}
function status(
  claim: Claim,
  day: string,
  register: ApprovedFact[],
  company: string,
) {
  const replaced = new Set<string>();
  for (const fact of register) {
    if (fact.insteadOf && (fact.validFrom <= day || replaced.has(fact.id)))
      replaced.add(fact.insteadOf);
  }
  return compareFact(
    claim,
    day,
    register.filter((f) => !replaced.has(f.id)),
    company,
  );
}
async function persist(
  tx: Tx,
  scope: ComparisonScope,
  entries: Entry[],
  manual: boolean,
) {
  const { workspaceId, projectId } = scope;
  const dates = new Map(
    scope.samples.map((s) => [s.row.answerId, s.row.createdAt]),
  );
  for (let i = 0; i < entries.length; i += 250) {
    const batch = entries.slice(i, i + 250);
    const subjects = new Map(batch.map((item) => [identity(item), item]));
    await tx
      .insert(claims)
      .values(
        Array.from(
          subjects,
          ([key, { company, productId, market, plan, attribute, value }]) => ({
            workspaceId,
            projectId,
            key,
            company,
            productId,
            market,
            plan,
            attribute,
            value,
          }),
        ),
      )
      .onConflictDoNothing();
    const ids = await tx
      .select({ id: claims.id, key: claims.key })
      .from(claims)
      .where(
        and(matches(scope, claims), inArray(claims.key, [...subjects.keys()])),
      );
    const byKey = new Map(ids.map((c) => [c.key, c.id]));
    await tx
      .insert(claimEvidence)
      .values(
        batch.map((item) => ({
          workspaceId,
          projectId,
          claimId: required(byKey.get(identity(item))),
          answerId: item.answerId,
          start: item.start,
          end: item.end,
          excerpt: item.excerpt,
          manual,
          observedAt: new Date(required(dates.get(item.answerId))),
        })),
      )
      .onConflictDoNothing();
  }
}

function attributed(
  item: Compared,
  company: string,
  start: number,
  end: number,
) {
  return item.mentions.some(
    (m) => m.name === company && m.start >= start && m.end <= end,
  );
}

export async function claimGroups(
  tx: Tx,
  scope: ComparisonScope,
  compared: Compared[],
  register: ApprovedFact[],
) {
  const selected = new Map(
    compared
      .filter((r) => r.answer.period === "current")
      .map((r) => [r.answer.answerId, r]),
  );
  if (!selected.size) return [];
  const extracted: Entry[] = [];
  for (const { answer, text, mentions } of selected.values()) {
    const { answerId, productId, market } = answer;
    for (const claim of extractClaims(text, mentions)) {
      if (claim.excerpt.length <= 1500)
        extracted.push({ ...claim, answerId, productId, market });
    }
  }
  const active = new Set(extracted.map((e) => identity(e) + e.answerId));
  const evidence = () =>
    tx
      .select({ statement: claims, span: claimEvidence })
      .from(claimEvidence)
      .innerJoin(
        claims,
        and(matches(scope, claims), eq(claims.id, claimEvidence.claimId)),
      )
      .where(
        and(
          matches(scope, claimEvidence),
          inArray(claimEvidence.answerId, [...selected.keys()]),
        ),
      )
      .orderBy(desc(claimEvidence.observedAt), claims.key);
  let rows = await evidence();
  const stored = new Set(
    rows.map(({ statement, span }) => statement.key + span.answerId),
  );
  const missing = extracted.filter(
    (e) => !stored.has(identity(e) + e.answerId),
  );
  if (missing.length) {
    await persist(tx, scope, missing, false);
    rows = await evidence();
  }
  const groups = new Map<string, Claim>();
  for (const { statement, span } of rows) {
    const { answerId, excerpt, start, end, manual } = span;
    const item = required(selected.get(answerId));
    if (!manual && !active.has(statement.key + answerId)) continue;
    if (
      item.text.slice(start, end) !== excerpt ||
      !attributed(item, statement.company, start, end)
    )
      continue;
    const group: Claim = groups.get(statement.id) ?? {
      ...statement,
      evidence: [],
      reviews: [],
    };
    const day = item.answer.day;
    group.evidence.push({
      answerId,
      start,
      end,
      excerpt,
      day,
      status: status(group, day, register, scope.company),
    });
    groups.set(statement.id, group);
  }
  if (!groups.size) return [];
  const reviews = await tx
    .select()
    .from(claimReviews)
    .where(
      and(
        matches(scope, claimReviews),
        inArray(claimReviews.claimId, [...groups.keys()]),
      ),
    )
    .orderBy(desc(claimReviews.createdAt));
  for (const { claimId, actorName, createdAt, reason, action } of reviews) {
    groups.get(claimId)?.reviews.push({
      actorName,
      createdAt: createdAt.toISOString(),
      reason,
      action,
    });
  }
  return [...groups.values()].sort(
    (a, b) =>
      b.evidence.length - a.evidence.length ||
      a.company.localeCompare(b.company),
  );
}

export async function approveFact(
  tx: Tx,
  scope: ComparisonScope,
  actor: CurrentUser,
  input: FactInput,
) {
  const { workspaceId, projectId } = scope;
  const rival = scope.rivals.find(
    (r) => r.confirmed && r.name === input.company,
  );
  if (
    input.company !== scope.company &&
    !rival &&
    !scope.samples.some((s) => s.row.rivals.includes(input.company))
  )
    throw new WorkspaceError(400, "INVALID_COMPANY");
  required(scope.products.find((p) => p.id === input.productId));
  const source = host(new URL(input.source).hostname);
  const domains = [
    ...scope.known.flatMap((c) => c.domains ?? []),
    ...(rival?.domains ?? []),
    ...scope.samples.flatMap((s) =>
      s.entities
        .filter((e) => e.name === input.company)
        .flatMap((e) => e.domains ?? []),
    ),
  ];
  if (
    input.independent &&
    domains.some((d) => source === host(d) || source.endsWith("." + host(d)))
  )
    throw new WorkspaceError(400, "INVALID_SOURCE");
  const register = await facts(tx, scope);
  if (input.insteadOf) {
    const prior = required(register.find((f) => f.id === input.insteadOf));
    if (
      !subject(input).every((value, i) => value === subject(prior)[i]) ||
      register.some((f) => f.insteadOf === prior.id)
    )
      throw new WorkspaceError(409, "FACT_CHANGED");
  }
  await tx
    .insert(approvedFacts)
    .values({ ...input, workspaceId, projectId, ...attribution(actor) });
}

export async function reviewClaim(
  tx: Tx,
  scope: ComparisonScope,
  actor: CurrentUser,
  input: ClaimReviewInput,
) {
  const { workspaceId, projectId } = scope;
  const ids = scope.samples
    .filter((s) => s.period === "current")
    .map((s) => s.row.answerId);
  const [span] = await tx
    .select()
    .from(claimEvidence)
    .where(
      and(
        matches(scope, claimEvidence),
        eq(claimEvidence.claimId, input.claimId),
        inArray(claimEvidence.answerId, ids),
      ),
    )
    .limit(1);
  required(span);
  const [latest] = await tx
    .select()
    .from(claimReviews)
    .where(
      and(
        matches(scope, claimReviews),
        eq(claimReviews.claimId, input.claimId),
      ),
    )
    .orderBy(desc(claimReviews.createdAt))
    .limit(1);
  if ((input.action === "resolve") !== (latest?.action === "dispute"))
    throw new WorkspaceError(409, "REVIEW_CHANGED");
  await tx
    .insert(claimReviews)
    .values({ ...input, workspaceId, projectId, ...attribution(actor) });
}

export async function recordClaim(
  tx: Tx,
  scope: ComparisonScope,
  input: ClaimInput,
) {
  const { answerId, company, excerpt, attribute, value, plan } = input;
  const find = (item: Compared) => {
    if (item.answer.period !== "current" || item.answer.answerId !== answerId)
      return false;
    const start = item.text.indexOf(excerpt);
    return (
      start >= 0 && attributed(item, company, start, start + excerpt.length)
    );
  };
  const row =
    compareAnswers(scope, "current").find(find) ??
    compareAnswers(scope, "original").find(find);
  if (!row) throw new WorkspaceError(400, "MISSING_EXCERPT");
  const { productId, market } = row.answer;
  const start = row.text.indexOf(excerpt);
  const end = start + excerpt.length;
  const extracted = extractClaims(row.text, row.mentions).find(
    (c) =>
      c.start >= start &&
      c.end <= end &&
      c.company === company &&
      normalized(c.attribute) === normalized(attribute) &&
      normalized(c.value) === normalized(value) &&
      normalized(c.plan) === normalized(plan),
  );
  const words = normalized(excerpt);
  const literal =
    [attribute, value, plan].every(
      (s) =>
        !s ||
        new RegExp(
          "(?<![\\p{L}\\p{N}])" +
            RegExp.escape(normalized(s)) +
            "(?![\\p{L}\\p{N}])",
          "u",
        ).test(words),
    ) &&
    !/\b(?:not|cannot|never|without|doesn['’]t)\b/.test(words) &&
    !row.mentions.some(
      (m) => m.name !== company && m.start >= start && m.end <= end,
    );
  if (!extracted && !literal) throw new WorkspaceError(400, "MISSING_EXCERPT");
  await persist(tx, scope, [{ ...input, productId, market, start, end }], true);
}
