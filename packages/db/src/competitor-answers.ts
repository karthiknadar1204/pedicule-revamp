import {
  competitorListPositions,
  extractMentions,
  type CompetitorAnswer,
  type CompetitorMode,
  type Mention,
  type MentionEntity,
  type MentionReview,
  type ReportRecord,
  type Rival,
} from "@repo/contracts";
import { and, eq, sql } from "drizzle-orm";
import { competitors } from "./library-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { reportSnapshots } from "./report-schema";
import { siteProfiles, products } from "./site-schema";
import { required, type Tx } from "./tenant";

type Retained = {
  row: ReportRecord & { answerId: string };
  period: CompetitorAnswer["period"];
  text: string;
  hits: Mention[];
  reviews: MentionReview[];
  entities: MentionEntity[];
  pages: string[];
};
export type ComparisonScope = ProviderScope & {
  company: string;
  known: MentionEntity[];
  rivals: Rival[];
  products: { name: string; id: string }[];
  samples: Retained[];
};

export async function retained(
  tx: Tx,
  scope: ProviderScope,
  snapshotId: string,
): Promise<ComparisonScope> {
  const [snapshot] = await tx
    .select({
      company: siteProfiles.company,
      hostname: siteProfiles.hostname,
      brand: siteProfiles.brandNames,
    })
    .from(reportSnapshots)
    .leftJoin(siteProfiles, matches(scope, siteProfiles))
    .where(
      and(matches(scope, reportSnapshots), eq(reportSnapshots.id, snapshotId)),
    );
  const { company, hostname, brand } = required(snapshot);
  const { rows: samples } = await tx.execute<Retained>(sql`
 select r as row, p.period, a.data->>'text' as text,v.reviews,v.entities,
   array(select m.data from entity_mentions m where m.answer_id=a.id and m.revision=v.revision order by m.position) as hits,
   array(select s.data->>'page' from answer_sources s where s.answer_id=a.id and s.revision=v.revision
     and s.data->>'role'='cited' and s.data->>'firstCitation'='true' and s.data->>'page' is not null order by s.position) as pages
 from report_snapshots snap
 cross join lateral (values ('current',snap.current_records),('previous',snap.previous_records)) p(period,records)
 cross join lateral jsonb_array_elements(p.records) r
 join answers a on a.workspace_id=snap.workspace_id and a.project_id=snap.project_id and a.id=(r->>'answerId')::uuid
 join analysis_versions v on v.answer_id=a.id and v.revision=(r->>'analysisRevision')::integer
 where snap.workspace_id=${scope.workspaceId} and snap.project_id=${scope.projectId}
 and snap.id=${snapshotId} and r->>'answered'='true'
 order by r->>'createdAt' desc, a.id
 `);
  const rivals = (
    await tx
      .select({
        id: competitors.id,
        name: competitors.name,
        data: sql<Omit<Rival, "id" | "name">>`${competitors.data}`,
      })
      .from(competitors)
      .where(matches(scope, competitors))
      .orderBy(competitors.name)
  ).map(({ id, name, data }) => ({ id, name, ...data }));
  const offerings = await tx
    .select({ id: products.id, name: products.name })
    .from(products)
    .where(matches(scope, products))
    .orderBy(products.position);
  const customer = company || samples[0]?.row.company || "";
  const known: MentionEntity[] = [
    {
      name: customer,
      aliases: brand?.aliases ?? [],
      exclusions: brand?.exclusions ?? [],
      domains: hostname ? [hostname] : [],
    },
    ...offerings.map(({ name }) => ({ name, aliases: [], exclusions: [] })),
  ];
  return {
    ...scope,
    company: customer,
    known,
    products: offerings,
    rivals,
    samples,
  };
}

export function host(value: string) {
  return value.toLowerCase().replace(/^www\./, "");
}

export function nameKey(value: string) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

function passage(text: string, hit: Mention) {
  const line = text.lastIndexOf("\n", hit.start) + 1;
  const start = hit.start - line <= 85 ? line : hit.start - 85;
  const next = text.indexOf("\n", hit.end);
  const end = Math.min(next === -1 ? text.length : next, hit.end + 215);
  return text.slice(start, end).trim();
}

function compare(
  sample: Retained,
  scope: ComparisonScope,
  mode: CompetitorMode,
) {
  const { row, text, entities, hits, period, pages, reviews } = sample;
  const original = mode === "original";
  const roster = original
    ? row.rivals.map((name) => ({
        name,
        domains: entities.find((e) => e.name === name)?.domains ?? [],
      }))
    : scope.rivals.filter((r) => r.confirmed);
  const brands = entities.filter((e, i) => !i || !row.rivals.includes(e.name));
  const names = new Set(roster.map((r) => r.name));
  const detected = original
    ? hits
    : competitorListPositions(
        text,
        extractMentions(
          text,
          [...brands, ...scope.rivals.filter((r) => r.confirmed)],
          reviews,
        ),
      );
  const mentions = detected.filter(
    (m) =>
      !m.review &&
      m.kind !== "domain" &&
      (m.name === row.company || names.has(m.name)),
  );
  const results = roster.map(({ name, domains }) => {
    const matches = mentions.filter((m) => m.name === name);
    const owned = new Set(domains.map(host));
    const url = pages.find((p) => owned.has(host(new URL(p).hostname))) ?? null;
    const first = matches.find((m) => m.rank !== null) ?? matches[0];
    return {
      name,
      mentioned: !!first,
      cited: !!url,
      hasDomains: !!owned.size,
      rank: first?.rank ?? null,
      excerpt: first ? passage(text, first) : null,
      url,
    };
  });
  const {
    answerId,
    promptId,
    observationId,
    question,
    day,
    market,
    productId,
    assistant,
    search,
    channel,
    citations,
  } = row;
  const answer: CompetitorAnswer = {
    answerId,
    promptId,
    observationId,
    question,
    day,
    market,
    productId,
    assistant,
    search,
    channel,
    citations,
    period,
    brand: row.company,
    assessments: row.assessments,
    customer: mentions.some((m) => m.name === row.company),
    mentions,
    results,
  };
  return { answer, text, mentions };
}

export function compareAnswers(scope: ComparisonScope, mode: CompetitorMode) {
  return scope.samples.map((sample) => compare(sample, scope, mode));
}
export type Compared = ReturnType<typeof compareAnswers>[number];
