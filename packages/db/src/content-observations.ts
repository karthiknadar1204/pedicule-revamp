import type { GoogleLink, SearchArticle } from "@repo/contracts";
import { and, desc, eq, sql } from "drizzle-orm";
import { actions, deployments } from "./action-schema";
import { searchDaily } from "./google-schema";
import { matches, type ProviderScope } from "./provider-targets";
import { searchContext } from "./search-dashboard";
import { earlier, pageKey } from "./search-history";
import { required, type Tx } from "./tenant";
import { projects } from "./workspace-schema";

export type ContentDay = {
  date: string;
  impressions: number;
  pages: string[] | null;
};

export type ContentObservations = {
  createdAt: Date;
  link: GoogleLink | null;
  articles: (SearchArticle & { managed: boolean })[];
  history: ContentDay[];
};

async function publicationHistory(
  tx: Tx,
  scope: ProviderScope,
  scanned: SearchArticle[],
) {
  if (!scanned.length) return [];
  const releases = await tx
    .select({
      url: deployments.url,
      publishedAt: deployments.publishedAt,
      proof: deployments.proof,
      keyword: sql<string | null>`(
        select e->>'label' from jsonb_array_elements(${actions.plan}#>'{proposal,findings}') f
        cross join lateral jsonb_array_elements(f->'evidence') e
        where e->>'kind'='keyword' limit 1
      )`,
    })
    .from(deployments)
    .innerJoin(
      actions,
      and(matches(scope, actions), eq(actions.id, deployments.actionId)),
    )
    .where(
      and(
        matches(scope, deployments),
        sql`(${deployments.proof}->>'newPage'='true' or ${deployments.proof}->>'rollback'='true')`,
      ),
    )
    .orderBy(desc(deployments.verifiedAt), desc(deployments.id));
  const latest = new Map<string, (typeof releases)[number]>();
  for (const release of releases) {
    const key = pageKey(release.url);
    if (key && !latest.has(key)) latest.set(key, release);
  }

  const articles = new Map<string, ContentObservations["articles"][number]>();
  for (const article of scanned) {
    const key = pageKey(article.page);
    if (!key || articles.has(key)) continue;
    const release = latest.get(key);
    const proof = release?.proof;
    if (!release || !proof?.newPage || !proof.afterHash || proof.rollback) {
      articles.set(key, { ...article, managed: false });
      continue;
    }
    const indexedAt =
      article.indexedAt && Date.parse(article.indexedAt) >= +release.publishedAt
        ? article.indexedAt
        : null;
    articles.set(key, {
      ...article,
      managed: true,
      publishedAt: release.publishedAt.toISOString(),
      keyword: release.keyword ?? article.keyword,
      indexedAt,
    });
  }
  return [...articles.values()].sort(
    (a, b) =>
      (b.publishedAt ?? "").localeCompare(a.publishedAt ?? "") ||
      a.page.localeCompare(b.page),
  );
}

async function settledHistory(
  tx: Tx,
  scope: ProviderScope,
  link: GoogleLink,
  now: Date,
) {
  const to = now.toISOString().slice(0, 10);
  const { rows } = await tx.execute<ContentDay>(sql`
    select date::text as date, max(impressions) filter(where report='totals')::float8 as impressions,
      case when count(*) filter(where report='pages') < 100 then
        coalesce(jsonb_agg(key) filter(where report='pages' and impressions>0),'[]'::jsonb)
      end as pages
    from ${searchDaily}
    where ${matches(scope, searchDaily)} and link_id=${link.id}
      and published and not provisional and report in ('totals','pages')
      and date between ${earlier(to, 120)} and ${to}
    group by date having bool_or(report='totals') order by date
  `);
  return rows;
}

export async function contentObservations(
  tx: Tx,
  scope: ProviderScope,
  now: Date,
): Promise<ContentObservations> {
  const [project] = await tx
    .select({ createdAt: projects.createdAt })
    .from(projects)
    .where(
      and(
        eq(projects.workspaceId, scope.workspaceId),
        eq(projects.id, scope.projectId),
      ),
    );
  const { createdAt } = required(project);
  const context = await searchContext(tx, scope);
  const link = context.verified && !context.link?.error ? context.link : null;
  const articles = await publicationHistory(tx, scope, context.articles);
  const history = link ? await settledHistory(tx, scope, link, now) : [];
  return { createdAt, link, articles, history };
}
