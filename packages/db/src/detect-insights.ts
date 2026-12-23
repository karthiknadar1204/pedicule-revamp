import {
  type AnswerSource,
  type DetectionResult,
  type MentionEntity,
  type ReportRecord,
  type Timing,
  finding,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import {
  answerFindings,
  prioritize,
  type Article,
  type Sample,
} from "./insight-rules";
import { insightSignals } from "./insight-signals";
import { matches, type ProviderScope } from "./provider-targets";
import { reportDays } from "./report-records";
import { siteProfiles } from "./site-schema";
import { retainedSources } from "./source-report";
import { type Tx, required } from "./tenant";

export async function insightPeriod(tx: Tx, scope: ProviderScope) {
  const [site] = await tx
    .select({ zone: siteProfiles.timeZone })
    .from(siteProfiles)
    .where(matches(scope, siteProfiles));
  const timeZone = site?.zone || "UTC";
  const to = new Intl.DateTimeFormat("sv-SE", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const from = new Date(Date.parse(to) - 29 * 86400000)
    .toISOString()
    .slice(0, 10);
  return { from, to, timeZone };
}

type Details = {
  id: string;
  topic: string;
  intent: string;
  entities: MentionEntity[];
  names: string[];
  pending: string[];
  sources: AnswerSource[];
  timing: Timing | null;
};

export async function samples(
  tx: Tx,
  { workspaceId, projectId }: ProviderScope,
  records: ReportRecord[],
): Promise<(Sample & { names: string[] })[]> {
  if (!records.length) return [];
  const keys = records.map((r) => ({
    id: r.checkId,
    prompt: r.promptId,
    revision: r.revision,
    answer: r.answerId,
    analysis: r.analysisRevision,
  }));
  const { rows } = await tx.execute<Details>(sql`
    select k.id, t.name as topic, r.data->>'intent' as intent, sc.timing, v.entities,
      array(select s.data from answer_sources s
        where (s.workspace_id,s.project_id,s.answer_id,s.revision)=(v.workspace_id,v.project_id,v.answer_id,v.revision)
          and s.data->>'role'='cited' and s.data->>'firstCitation'='true' order by s.position) as sources,
      array(select distinct m.data->>'name' from entity_mentions m
        where (m.workspace_id,m.project_id,m.answer_id,m.revision)=(v.workspace_id,v.project_id,v.answer_id,v.revision)
        and m.data->>'review' is null and m.data->>'kind'<>'domain') as names,
      array(select distinct m.data->>'name' from entity_mentions m
        where (m.workspace_id,m.project_id,m.answer_id,m.revision)=(v.workspace_id,v.project_id,v.answer_id,v.revision)
        and m.data->>'review' is not null) as pending
    from jsonb_to_recordset(${JSON.stringify(keys)}::jsonb) as k(id uuid,prompt uuid,revision int,answer uuid,analysis int)
    join prompt_revisions r on (r.workspace_id,r.project_id,r.prompt_id,r.revision)=(${workspaceId},${projectId},k.prompt,k.revision)
    join topics t on (t.workspace_id,t.project_id,t.id)=(r.workspace_id,r.project_id,r.topic_id)
    left join analysis_versions v on (v.workspace_id,v.project_id,v.answer_id,v.revision)=(r.workspace_id,r.project_id,k.answer,k.analysis)
    left join pedicule.insight_cadence(${workspaceId},${projectId}) sc on sc.check_id=k.id
  `);
  const byId = new Map(rows.map((d) => [d.id, d]));
  return records.map((row) => {
    const details = required(byId.get(row.checkId));
    const { topic, intent, timing, pending } = details;
    return {
      ...row,
      names: details.names,
      topic,
      intent,
      interval: timing?.cadence === "weekly" ? 7 : (timing?.intervalDays ?? 1),
      missingTitle: details.sources.some((s) => !s.title),
      unresolved: row.mentions === 0 && pending.includes(row.company),
      sources: row.citations
        ? retainedSources({ ...details, row }).citations
        : [],
    };
  });
}

export async function inspections(
  tx: Tx,
  { workspaceId, projectId }: ProviderScope,
  timeZone: string,
) {
  const { rows } = await tx.execute<Article & { summary: string }>(sql`
    select distinct on (i.input->>'url',i.market)
      i.input->>'url' as url,i.market,i.input->>'company' as company,
      concat_ws(' ',v.data->>'title',v.data->>'excerpt',v.data->>'headings') as summary,
      v.id as "versionId",i.snapshot_id as "snapshotId",(v.observed_at at time zone ${timeZone})::date::text as date,
      coalesce((select sr.decision from source_reviews sr where (sr.workspace_id,sr.project_id,sr.version_id)=(v.workspace_id,v.project_id,v.id)
        order by sr.created_at desc,sr.id limit 1),v.data->>'articleStatus') as status,
      v.data->>'status'='ready' and v.data->>'renderingRequired' is distinct from 'true'
        and i.input->'aliases'=s.brand_names->'aliases' and i.input->'exclusions'=s.brand_names->'exclusions'
        and i.input->>'company'=s.company as ready
    from page_inspections i join page_versions v on (v.workspace_id,v.project_id,v.id)=(i.workspace_id,i.project_id,i.task_id)
      join site_profiles s on (s.workspace_id,s.project_id)=(i.workspace_id,i.project_id)
    where i.workspace_id=${workspaceId} and i.project_id=${projectId} and i.input->>'owned'='false'
    order by i.input->>'url',i.market,i.created_at desc,i.task_id
  `);
  return rows;
}

export async function detectInsights(
  tx: Tx,
  scope: ProviderScope,
): Promise<DetectionResult> {
  const period = await insightPeriod(tx, scope);
  const days = await reportDays(tx, scope, period, true);
  const records = days
    .flatMap((d) => d.records)
    .filter((r) => r.track === "monitoring");
  const answers = records.filter((r) => r.answered);
  const observations = await samples(tx, scope, records);
  const articles =
    answers.length >= 20 ? await inspections(tx, scope, period.timeZone) : [];
  const findings = [
    ...answerFindings(observations, articles, period),
    ...(await insightSignals(tx, scope, period, observations)),
  ].map((f) => finding.parse(f));
  return {
    ...period,
    answers: answers.length,
    questions: new Set(answers.map((r) => r.promptId)).size,
    proposals: prioritize(findings, period.to),
  };
}
