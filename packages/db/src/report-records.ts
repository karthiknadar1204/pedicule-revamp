import { createHash } from "node:crypto";
import {
  canonicalPage,
  metricVersion,
  reportRecord,
  type Metrics,
  type Capture,
  type Judgment,
  type Mention,
  type MentionEntity,
  type ObservationRoute,
  type ReportFilters,
  type ReportRecord,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import type { ProviderScope } from "./provider-targets";
import type { Tx } from "./tenant";

type Period = Pick<
  ReportFilters,
  "from" | "to" | "timeZone" | "previousFrom" | "previousTo"
>;
type Raw = Pick<
  ReportRecord,
  | "observationId"
  | "promptId"
  | "checkId"
  | "answerId"
  | "buyerId"
  | "source"
  | "topicId"
  | "createdAt"
  | "productId"
  | "question"
  | "kind"
  | "track"
  | "revision"
  | "analysisRevision"
  | "rule"
  | "market"
  | "language"
  | "journey"
  | "targetUrl"
  | "repeat"
  | "outcome"
  | "target"
  | "capabilityVersion"
> & {
  route: ObservationRoute;
  status: string;
  analysisStatus: string | null;
  capture: Capture | null;
  observedModel: string | null;
  hostname: string;
  company: string;
  rivals: string[];
  entities: MentionEntity[];
  hits: Mention[];
  pages: string[];
  judgments: Judgment[];
  specificityLabel: ReportRecord["specificity"] | null;
};
type Day = {
  day: string;
  stamp: string;
  records: ReportRecord[];
  metrics: Metrics | null;
};
type Result = {
  day: string;
  stamp: string;
  cached: ReportRecord[] | null;
  metrics: Metrics | null;
  raw: Raw[] | null;
};

function host(name: string) {
  return name.toLowerCase().replace(/^www\./, "");
}

function owns(page: string, domains: Set<string>, exclusions: string[]) {
  const url = URL.parse(page);
  if (!url || !domains.has(host(url.hostname))) return false;
  return !exclusions.some((entry) => {
    const excluded = URL.parse(entry, url.origin);
    if (!excluded || host(excluded.hostname) !== host(url.hostname))
      return false;
    const path = excluded.pathname.replace(/\/$/, "");
    return url.pathname === path || url.pathname.startsWith(path + "/");
  });
}

function exclusion(row: Raw) {
  if (row.outcome !== "answered") return row.outcome;
  if (row.status !== "completed" || !row.answerId) return "missing_answer";
  if (row.analysisStatus !== "ready")
    return row.analysisStatus === "failed"
      ? "analysis_failed"
      : "analysis_pending";
  return null;
}

function record(day: string, raw: Raw): ReportRecord {
  const {
    entities,
    company: original,
    hostname,
    rivals: frozen,
    hits,
    judgments,
    specificityLabel,
    pages,
    route,
    capture,
    observedModel,
    status,
    analysisStatus,
    ...fields
  } = raw;
  const [entity, ...others] = entities;
  const company = entity?.name ?? original;
  const domains = new Set((entity?.domains ?? [hostname]).map(host));
  const excludedPages = [...(entity?.excludedPages ?? [])].sort();
  const rivals = (
    entity?.domains
      ? others.filter((e) => e.domains).map((e) => e.name)
      : frozen
  ).sort();
  const tracked = new Set([company, ...rivals]);
  const confirmed = hits.filter(
    (m) => !m.review && m.kind !== "domain" && tracked.has(m.name),
  );
  const mentions = confirmed.filter((m) => m.name === company);
  const judgment = mentions.length
    ? judgments.find((j) => j.name === company)
    : undefined;
  const excluded = exclusion(raw);
  const answered = excluded === null;
  const citations =
    answered &&
    capture?.citationsComplete === true &&
    (!route.search || capture.searchRan === true);
  const target = fields.targetUrl && canonicalPage(fields.targetUrl);
  const owned = citations
    ? pages.filter((page) => owns(page, domains, excludedPages))
    : [];
  return reportRecord.parse({
    ...fields,
    specificity: specificityLabel ?? undefined,
    assessments: judgments.map(({ name, tone, recommended }) => ({
      name,
      tone,
      recommended,
    })),
    day,
    company,
    rivals,
    excluded,
    answered,
    channel: route.channel,
    assistant: route.assistant,
    supplier: route.supplier,
    model: observedModel || route.model,
    login: capture?.observedLogin ?? route.login,
    search: route.search,
    observed:
      status === "completed" &&
      ["answered", "no_overview"].includes(fields.outcome),
    citations,
    owned: owned.length > 0,
    exact: !!target && owned.includes(target),
    mentions: mentions.length,
    occurrences: confirmed.length,
    rank: mentions.find((m) => m.rank !== null)?.rank ?? null,
    recommended: judgment?.recommended ?? null,
    tone: judgment?.tone ?? "unknown",
    ownership: JSON.stringify([[...domains].sort(), excludedPages]),
    catalog: createHash("sha256")
      .update(
        JSON.stringify(
          entities
            .map((e) => [
              e.name,
              [...e.aliases].sort(),
              [...e.exclusions].sort(),
              [...(e.domains ?? [])].sort(),
            ])
            .sort(),
        ),
      )
      .digest("hex"),
  });
}

export async function reportDays(
  tx: Tx,
  scope: ProviderScope,
  period: Period,
  useDaily: boolean,
): Promise<Day[]> {
  const { workspaceId, projectId } = scope;
  const { from, to, timeZone, previousFrom, previousTo } = period;
  const betweenDays = (
    start: string,
    end: string,
  ) => sql`(c.created_at >= (${start}::date::timestamp at time zone ${timeZone})
    and c.created_at < ((${end}::date + 1)::timestamp at time zone ${timeZone}))`;
  const window =
    previousFrom && previousTo
      ? sql`(${betweenDays(previousFrom, previousTo)} or ${betweenDays(from, to)})`
      : betweenDays(from, to);
  const { rows } = await tx.execute<Result>(sql`
 with samples as materialized (
   select o.id as "observationId", o.prompt_id as "promptId", o.revision, o.check_id as "checkId", o.repeat,
     o.target, o.market, o.capability_version as "capabilityVersion",
     c.created_at as "createdAt", (c.created_at at time zone ${timeZone})::date as day,
     c.outcome,c.status,c.capture,a.id as "answerId",v.revision as "analysisRevision",v.status as "analysisStatus",
     v.id as analysis,assessment.status as assessment,
     (c.input->>'setVersion')::integer as version,c.input->>'question' as question,
     c.input->>'language' as language,c.input->'route' as route,
     a.data->>'observedModel' as "observedModel",coalesce(v.rule,'pending') as rule,
     coalesce(v.entities,c.input->'entities') as entities
   from checks c
   join lateral (
     select id,prompt_id,revision,check_id,repeat,target,market,capability_version from observations
     where (workspace_id,project_id,check_id)=(c.workspace_id,c.project_id,c.id) limit 1
   ) o on true
   left join lateral (
     select id,data from answers
     where (workspace_id,project_id,check_id)=(c.workspace_id,c.project_id,c.id) limit 1
   ) a on true
   left join lateral (
     select id,revision,status,assessment_id,rule,entities from analysis_versions
     where (workspace_id,project_id,answer_id)=(c.workspace_id,c.project_id,a.id)
     order by (status='ready') desc,revision desc limit 1
   ) v on true
   left join lateral (
     select status from checks
     where v.assessment_id is not null and (workspace_id,project_id,id)=(c.workspace_id,c.project_id,v.assessment_id)
     limit 1
   ) assessment on true
   where c.workspace_id=${workspaceId} and c.project_id=${projectId}
     and ${window}
     and c.input->>'purpose'='measurement'
 ), stamps as (
   select day,md5(string_agg(jsonb_build_array("observationId",status,outcome,capture,"answerId",analysis,"analysisStatus",assessment)::text,',' order by "observationId")) as stamp
   from samples s group by day
 ), days as materialized (
   select s.day,s.stamp,d.records,d.metrics
   from stamps s left join report_daily d on ${useDaily}
     and d.workspace_id=${workspaceId} and d.project_id=${projectId}
     and d.time_zone=${timeZone} and d.version=${metricVersion} and d.day=s.day and d.stamp=s.stamp
     and d.records->0->'assessments' is not null and d.records->0->>'buyerId' is not null and d.records->0->>'source' is not null
 ), questions as materialized (
   select ps.version,m.prompt_id,m.revision,m.kind,r.buyer_id,r.topic_id, r.data,ps.context->>'company' as company,
    ps.context->>'hostname' as hostname,
    array(select rival->>'name' from jsonb_array_elements(ps.context->'competitors') rival where rival->>'confirmed'='true') as rivals
   from prompt_sets ps
    join prompt_set_members m on (m.workspace_id,m.project_id,m.set_id)=(ps.workspace_id,ps.project_id,ps.id)
    join prompt_revisions r on (r.workspace_id,r.project_id,r.prompt_id,r.revision)=(m.workspace_id,m.project_id,m.prompt_id,m.revision)
   where ps.workspace_id=${workspaceId} and ps.project_id=${projectId} and ps.version in (select version from samples)
 ), facts as (
   select s.*,q.buyer_id as "buyerId",q.data->>'source' as source,q.topic_id as "topicId",q.data->>'productId' as "productId",q.data->>'journey' as journey,
    q.data->>'specificity' as "specificityLabel",q.data->>'targetUrl' as "targetUrl",q.data->>'track' as track,q.kind,q.company,q.hostname,q.rivals,
    array(select h.data from entity_mentions h
      where (h.workspace_id,h.project_id,h.answer_id,h.revision)=(${workspaceId},${projectId},s."answerId",s."analysisRevision")
      order by h.position) as hits,
    array(select j.data from judgments j
      where (j.workspace_id,j.project_id,j.answer_id,j.revision)=(${workspaceId},${projectId},s."answerId",s."analysisRevision")
      order by j.position) as judgments,
    array(select p.data->>'page' from answer_sources p
      where (p.workspace_id,p.project_id,p.answer_id,p.revision)=(${workspaceId},${projectId},s."answerId",s."analysisRevision")
      and p.data->>'role'='cited' and p.data->>'firstCitation'='true' and p.data->>'page' is not null) as pages
   from samples s join days d on d.day=s.day and d.records is null
    join questions q on (q.version,q.prompt_id,q.revision)=(s.version,s."promptId",s.revision)
 ), grouped as (
    select day,jsonb_agg(f order by "createdAt","observationId") as raw from facts f group by day
 )
 select d.day::text,d.stamp,d.records as cached,d.metrics,g.raw
 from days d left join grouped g on g.day=d.day order by d.day`);
  return rows.map(({ day, stamp, cached, metrics, raw }) => ({
    day,
    stamp,
    metrics,
    records: cached ?? raw!.map((row) => record(day, row)),
  }));
}
