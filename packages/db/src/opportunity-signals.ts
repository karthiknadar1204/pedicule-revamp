import {
  sourceDomain,
  type KeywordCountry,
  type OpportunityQuestion,
  type ReportRecord,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import { insightPeriod, inspections, samples } from "./detect-insights";
import { answerFindings } from "./insight-rules";
import type { ProviderScope } from "./provider-targets";
import { reportDays } from "./report-records";
import type { Tx } from "./tenant";

type Question = Pick<
  OpportunityQuestion,
  "id" | "text" | "topic" | "intent" | "targetUrl"
> & {
  revision: number;
  productId: string;
  company: string;
};
type Answer = Awaited<ReturnType<typeof samples>>[number];
type Period = Awaited<ReturnType<typeof insightPeriod>>;

async function comparisons(
  tx: Tx,
  scope: ProviderScope,
  period: Period,
  excluded: string[],
) {
  const articles = await inspections(tx, scope, period.timeZone);
  const verified = new Set<string>();
  for (const a of articles) {
    if (
      !a.ready ||
      a.status !== "verified_omission" ||
      a.date < period.from ||
      a.date > period.to
    )
      continue;
    if (
      !/\b(?:compare|compared|comparing|comparisons?|alternatives?|versus|vs|best|top\s+\d+)\b/i.test(
        a.summary,
      )
    )
      continue;
    const host = sourceDomain(new URL(a.url).hostname);
    if (
      excluded.some((domain) => host === domain || host.endsWith("." + domain))
    )
      continue;
    verified.add(JSON.stringify([a.url, a.market, a.company]));
  }
  return verified;
}

function summarize(
  question: Question,
  rows: Answer[],
  competitors: Set<string>,
  verified: Set<string>,
  losses: Map<string, string[]>,
) {
  const { id, text, topic, intent, targetUrl } = question;
  const recommended = new Set<string>();
  const lost = new Set<string>();
  const articles = new Set<string>();
  const support = new Set<string>();
  for (const row of rows) {
    for (const page of losses.get(row.observationId) ?? []) {
      lost.add(page);
      support.add(row.observationId);
    }
    for (const { name, recommended: positive } of row.assessments ?? []) {
      if (
        !positive ||
        !row.rivals.includes(name) ||
        !row.names.includes(name) ||
        !competitors.has(name)
      )
        continue;
      recommended.add(name);
      support.add(row.observationId);
    }
    for (const source of row.sources) {
      if (
        source.owned ||
        source.rivalDomains.length ||
        source.publisher === "vendor"
      )
        continue;
      if (!verified.has(JSON.stringify([source.page, row.market, row.company])))
        continue;
      articles.add(source.page);
      support.add(row.observationId);
    }
  }
  const misses = rows.filter((r) => r.mentions === 0);
  for (const row of [...misses, ...rows]) support.add(row.observationId);
  return {
    id,
    text,
    topic,
    intent,
    targetUrl,
    answers: rows.length,
    misses: misses.length,
    targets: new Set(rows.map((r) => r.target)).size,
    recommended: [...recommended].sort(),
    lostCitations: lost.size,
    comparisons: [...articles].sort(),
    observationIds: [...support].slice(0, 5),
    markets: [...new Set(rows.map((r) => r.market))].sort(),
  };
}

export async function opportunitySignals(
  tx: Tx,
  scope: ProviderScope & { country: KeywordCountry },
): Promise<OpportunityQuestion[]> {
  const { workspaceId, projectId } = scope;
  const { rows: questions } = await tx.execute<Question>(sql`
    select p.id,p.revision,p.product_id as "productId",t.name as topic,s.company,
      r.data->>'text' as text,r.data->>'intent' as intent,nullif(r.data->>'targetUrl','') as "targetUrl"
    from prompts p join site_profiles s using(workspace_id,project_id)
    join prompt_revisions r on (r.workspace_id,r.project_id,r.prompt_id,r.revision)=(p.workspace_id,p.project_id,p.id,p.revision)
    join topics t on (t.workspace_id,t.project_id,t.id)=(r.workspace_id,r.project_id,r.topic_id)
    where p.workspace_id=${workspaceId} and p.project_id=${projectId} and s.reviewed
      and p.status='approved' and r.data->>'track'='monitoring' and split_part(lower(r.data->>'language'),'-',1)=split_part(lower(s.language),'-',1)
      and r.data->>'productId'=p.product_id::text
    order by p.created_at,p.id`);
  if (!questions.length) return [];
  const current = new Map(questions.map((q) => [q.id, q]));
  const period = await insightPeriod(tx, scope);
  const days = await reportDays(tx, scope, period, true);
  const unique = new Map<string, ReportRecord>();
  for (const row of days.flatMap((day) => day.records)) {
    const q = current.get(row.promptId);
    if (
      !q ||
      q.revision !== row.revision ||
      q.productId !== row.productId ||
      q.company !== row.company
    )
      continue;
    if (row.answered && row.answerId && row.track === "monitoring")
      unique.set(row.answerId, row);
  }
  const answers = (await samples(tx, scope, [...unique.values()])).filter(
    (r) => !r.unresolved,
  );
  const { rows: hosts } = await tx.execute<{
    name: string | null;
    domains: string[];
  }>(sql`
    select name,array(select jsonb_array_elements_text(data->'domains')) as domains
    from competitors where workspace_id=${workspaceId} and project_id=${projectId} and data->>'confirmed'='true'
    union all select null,array[hostname] from project_domains where workspace_id=${workspaceId} and project_id=${projectId}
    union all select null,array[hostname] from site_profiles where workspace_id=${workspaceId} and project_id=${projectId}`);
  const competitors = new Set(hosts.flatMap((r) => (r.name ? [r.name] : [])));
  const excluded = [
    ...new Set(hosts.flatMap((r) => r.domains.map(sourceDomain))),
  ];
  const verified = answers.some((r) => r.sources.some((s) => !s.owned))
    ? await comparisons(tx, scope, period, excluded)
    : new Set<string>();
  const losses = new Map<string, string[]>();
  for (const f of answerFindings(answers, [], period)) {
    if (f.rule !== "lost_citation") continue;
    for (const e of f.evidence)
      if (e.observationId && e.url)
        losses.set(e.observationId, [
          ...(losses.get(e.observationId) ?? []),
          e.url,
        ]);
  }
  const byQuestion = new Map<string, Answer[]>();
  for (const answer of answers.reverse()) {
    const group = byQuestion.get(answer.promptId);
    if (group) group.push(answer);
    else byQuestion.set(answer.promptId, [answer]);
  }
  return questions.map((q) =>
    summarize(q, byQuestion.get(q.id) ?? [], competitors, verified, losses),
  );
}
