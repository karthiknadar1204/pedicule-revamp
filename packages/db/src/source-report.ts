import {
  canonicalPage,
  ownsSourcePage,
  sourceDomain,
  sourceEvidenceRows,
  sourceReport,
  type AnswerSource,
  type MentionEntity,
  type ReportRecord,
  type SourceReport,
} from "@repo/contracts";
import { and, eq, sql } from "drizzle-orm";
import { matches, type ProviderScope } from "./provider-targets";
import { reportSnapshots } from "./report-schema";
import { projectDomains, siteProfiles } from "./site-schema";
import { required, type Tx } from "./tenant";

type RetainedSources = {
  row: ReportRecord;
  entities: MentionEntity[];
  sources: AnswerSource[];
  names: string[];
};

export async function sourceData(
  tx: Tx,
  scope: ProviderScope,
  snapshotId: string,
): Promise<SourceReport> {
  const [snapshot] = await tx
    .select({ company: siteProfiles.company })
    .from(reportSnapshots)
    .leftJoin(siteProfiles, matches(scope, siteProfiles))
    .where(
      and(matches(scope, reportSnapshots), eq(reportSnapshots.id, snapshotId)),
    );
  const { company } = required(snapshot);
  const { rows } = await tx.execute<RetainedSources>(sql`
    select r as row, v.entities,
      array(select s.data from answer_sources s
        where (s.workspace_id,s.project_id,s.answer_id,s.revision)=(v.workspace_id,v.project_id,v.answer_id,v.revision)
          and s.data->>'page' is not null order by s.position) as sources,
      array(select distinct m.data->>'name' from entity_mentions m
        where (m.workspace_id,m.project_id,m.answer_id,m.revision)=(v.workspace_id,v.project_id,v.answer_id,v.revision)
          and m.data->>'review' is null and m.data->>'kind'<>'domain') as names
    from report_snapshots snap
    cross join lateral jsonb_array_elements(snap.current_records) r
    join lateral (
      select workspace_id,project_id,answer_id,revision,entities from analysis_versions
      where (workspace_id,project_id,answer_id,revision)=(snap.workspace_id,snap.project_id,(r->>'answerId')::uuid,(r->>'analysisRevision')::integer)
      limit 1
    ) v on true
    where snap.workspace_id=${scope.workspaceId} and snap.project_id=${scope.projectId}
      and snap.id=${snapshotId} and r->>'answered'='true'
    order by r->>'createdAt' desc,v.answer_id
  `);
  const report: SourceReport = {
    company: rows[0]?.row.company ?? company ?? "",
    citations: [],
    ownedPages: [],
  };
  for (const { row, entities, names, sources } of rows) {
    const [hosts, exclusions] = JSON.parse(row.ownership) as [
      string[],
      string[],
    ];
    const owners = new Set(hosts.map(sourceDomain));
    const rivals = row.rivals.filter((name) => names.includes(name));
    const rivalOwners = new Map<string, string[]>();
    for (const entity of entities.slice(1)) {
      if (!row.rivals.includes(entity.name)) continue;
      for (const host of new Set(entity.domains?.map(sourceDomain))) {
        const names = rivalOwners.get(host) ?? [];
        names.push(entity.name);
        rivalOwners.set(host, names);
      }
    }
    const { citations, ownedPages } = sourceEvidenceRows(
      row,
      sources,
      owners,
      exclusions,
      rivals,
      rivalOwners,
    );
    report.citations.push(...citations);
    report.ownedPages.push(...ownedPages);
  }
  return sourceReport.parse(report);
}

export async function ownedSourcePages(
  tx: Tx,
  scope: ProviderScope,
): Promise<SourceReport["ownedPages"]> {
  const site = await tx
    .select({
      hostname: projectDomains.hostname,
      exclusions: siteProfiles.exclusions,
    })
    .from(siteProfiles)
    .innerJoin(projectDomains, matches(scope, projectDomains))
    .where(matches(scope, siteProfiles));
  if (!site.length) return [];
  const hosts = new Set(site.map(({ hostname }) => sourceDomain(hostname)));
  const exclusions = site[0]!.exclusions;
  const aliases = [...hosts].flatMap((host) => [host, "www." + host]);
  const { rows } = await tx.execute<{
    page: string;
    market: string;
    createdAt: string;
    answerId: string;
  }>(sql`
    select distinct on (s.data->>'page',c.input->>'market')
      s.data->>'page' as page,c.input->>'market' as market,
      to_char(c.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "createdAt",a.id as "answerId"
    from answer_sources s
    join answers a on (a.workspace_id,a.project_id,a.id)=(s.workspace_id,s.project_id,s.answer_id)
    join checks c on (c.workspace_id,c.project_id,c.id)=(a.workspace_id,a.project_id,a.check_id)
    where s.workspace_id=${scope.workspaceId} and s.project_id=${scope.projectId}
      and c.status='completed' and c.outcome='answered' and c.input->>'purpose'='measurement'
      and s.data->>'page' is not null and s.data->>'host'=any(${sql.param(aliases)}::text[])
    order by s.data->>'page',c.input->>'market',c.created_at,a.id
  `);
  return rows.filter(
    ({ page }) =>
      canonicalPage(page) === page && ownsSourcePage(page, hosts, exclusions),
  );
}
