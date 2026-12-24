import {
  analysisReport,
  can,
  type ResearchCycle,
  analysisRoles,
  type ModelPins,
  type CurrentUser,
  type AnalysisUpdate,
  type ConnectedRepository,
  type CrawlPage,
  type KeywordCountry,
  type Opportunity,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import type { Database } from "./index";
import { currentResearchHealth, resumeResearch } from "./research-health";
import { beginResearch, keywordConnection } from "./research-cycle";
import { periodOf } from "./project-usage";
import { modelPins, requirePins } from "./automation";
import { contentAuthorization } from "./content-authorization";
import { getDiscovery } from "./replenish-content";

import { tenant, authorize, required, WorkspaceError, type Tx } from "./tenant";

export type AnalysisContext = {
  modelRoutes?: ModelPins;
  cycle?: string;
  indexedCount?: number;
  rating?: number | null;
  purchaseStage?: ResearchCycle["purchaseStage"];
  focus?: string | null;
  clusters?: string[];
  proposeSeeds?: boolean;
  savedOnly?: boolean;
  exhaustedSeeds?: string[];
  measuredSeeds?: string[];
  difficultyCeiling?: number;
  minVolume?: number;
  grantId: string;
  workspaceId: string;
  projectId: string;
  site: string;
  company: string;
  description: string;
  language: string;
  repository: ConnectedRepository;
  pages: CrawlPage[];
  country: KeywordCountry;
  topics: Opportunity[];
  exclusions: string[];
};

export function analysisService(
  database: Database,
  actor: CurrentUser,
  w: string,
  p: string,
  available: boolean,
) {
  const project = tenant(database, actor);
  async function report(tx: Tx, owner: boolean) {
    const health = await currentResearchHealth(tx, {
      workspaceId: w,
      projectId: p,
    });
    const inventory = (
      await tx.execute<{ articlesPerWeek: number; backlogCount: number }>(sql`
      select articles_per_week as "articlesPerWeek",jsonb_array_length(idea_backlog) as "backlogCount"
      from content_connections where workspace_id=${w} and project_id=${p}`)
    ).rows[0];
    const [run] = (
      await tx.execute<{
        id: string;
        expiresAt: Date | null;
        profile: object | null;
        status: string;
        error: string | null;
        active: boolean;
        research: ResearchCycle | null;
      }>(sql`
    SELECT i.id,case when i.research is not null then i.research || jsonb_build_object(
      'spentMicros',(select coalesce(sum(k.spent_micros),0) from keyword_runs k where k.analysis_id=i.id),
      'reviewedTopics',coalesce(jsonb_array_length(i.discovery->'choices'),0),
      'attempts',coalesce((select jsonb_agg(jsonb_build_object(
        'briefId',b.id,'title',b.data#>>'{topic,title}',
        'pending',coalesce(i.research->>'phase'='evidence' and i.research->>'evidenceBrief'=b.id::text and i.research->>'evidenceFinished'='false',false),
        'facts',coalesce(jsonb_array_length(r.sheet->'facts'),0),
        'sources',(select count(distinct f->>'url') from jsonb_array_elements(r.sheet->'facts') f),
        'reason',r.sheet#>>'{reasons,0}') order by t.n)
        from jsonb_array_elements_text(i.research->'triedBriefs') with ordinality t(id,n)
        join content_briefs b on b.id=t.id::uuid and b.grant_id=i.grant_id
          and b.workspace_id=i.workspace_id and b.project_id=i.project_id
        left join brief_research r on r.brief_id=b.id), '[]'::jsonb),
      'pendingRankings',(select count(*) from keyword_runs k,
        jsonb_array_elements(k.steps) s, jsonb_array_elements(s->'receipts') r
        where k.analysis_id=i.id and k.id=(i.research->>'runId')::uuid and k.status='running'
          and s->>'operation'='rank' and r->>'status'='pending')
      ) end as research,i.expires_at as "expiresAt",i.profile,
     i.error,i.stopped_at is null and (i.expires_at is null or i.expires_at>now()) as active,
     case when i.stopped_at is not null and i.research->>'phase'='complete' then
        case when (i.discovery->>'assessedAt')::timestamptz < now()-interval '7 days' then 'stale' else 'ready' end
       when i.stopped_at is not null or i.expires_at<=now() then 'stopped'
       when i.research->>'phase'='blocked' then 'blocked'
       when i.error is null and i.research->>'phase' in ('discovery','evaluating','measuring','evidence') then case when i.profile is null then 'profiling' else 'discovery' end
       when i.error is null and (i.discovery->>'assessedAt')::timestamptz < now()-interval '7 days' then 'stale'
      when i.error is not null then 'blocked' when i.discovery is not null then 'ready'
      when i.profile is not null then 'discovery' when i.attempts>0 then 'profiling' else 'queued' end status
    FROM content_intelligence i JOIN content_connections c ON c.launch_id=i.grant_id
    WHERE i.workspace_id=${w} and i.project_id=${p} order by i.created_at desc limit 1`)
    ).rows;
    const calls = run
      ? (
          await tx.execute(sql`SELECT id,stage,status,receipt->>'model' as model,receipt->>'supplier' as supplier,reserved_micros as "reservedMicros",spent_micros as "spentMicros",created_at::text as "createdAt"
   FROM intelligence_calls WHERE analysis_id=${run.id} ORDER BY created_at DESC`)
        ).rows
      : [];
    const models = await modelPins(
      tx,
      { workspaceId: w, projectId: p },
      analysisRoles,
    );

    const labels = analysisRoles.flatMap((role) => {
      const route = models[role]?.[0];
      return route ? [route.supplier + " · " + route.model] : [];
    });
    return analysisReport.parse({
      models: Array.from(
        new Set(
          run?.active
            ? calls.flatMap((c) =>
                typeof c.model === "string"
                  ? [[c.supplier, c.model].filter(Boolean).join(" · ")]
                  : [],
              )
            : labels,
        ),
      ),
      id: null,
      active: false,
      status: "off",
      error: null,
      profile: null,
      ...run,
      ...inventory,
      pausedReason: health.pausedAt
        ? health.reason ||
          "Search visibility has declined. Review Search Console before resuming."
        : undefined,
      keywordConnection:
        owner && available
          ? await keywordConnection(tx, { workspaceId: w, projectId: p })
          : null,
      research: run?.research
        ? {
            ...run.research,
            ...(run.error
              ? { error: run.error, phase: "blocked", nextAt: null }
              : {}),
            ...(!run.active ? { nextAt: null } : {}),
          }
        : null,
      expiresAt: run?.expiresAt ? new Date(run.expiresAt).toISOString() : null,
      available:
        available && analysisRoles.every((role) => models[role]?.length),
      calls,
    });
  }
  async function start(tx: Tx, u: Extract<AnalysisUpdate, { op: "start" }>) {
    const scope = { workspaceId: w, projectId: p };
    const access = await contentAuthorization(tx, scope);
    if (
      !available ||
      !access.active ||
      access.grantId !== u.grantId ||
      !access.repository
    )
      throw new WorkspaceError(409, "SETUP_INCOMPLETE");
    const existing = await tx.execute<{
      id: string;
    }>(sql`SELECT id FROM content_intelligence WHERE grant_id=${u.grantId}
   AND (id=${u.requestId} or (stopped_at is null and (expires_at is null or expires_at>now())))`);
    if (existing.rows.some((r) => r.id === u.requestId)) return;
    if (existing.rows.length) throw new WorkspaceError(409, "QUEUE_CHANGED");
    await tx.execute(
      sql`UPDATE content_intelligence SET stopped_at=now() WHERE grant_id=${u.grantId} AND stopped_at IS NULL`,
    );
    const period = periodOf(new Date());
    const modelRoutes = requirePins(
      await modelPins(tx, scope, analysisRoles),
      analysisRoles,
    );
    const connection = required(modelRoutes.discovery?.[0]);
    const site = required(
      (
        await tx.execute<{
          site: string;
          language: string;
          description: string;
          company: string;
          exclusions: string[];
        }>(
          sql`SELECT url as site,language,description,company,exclusions FROM site_profiles WHERE workspace_id=${w} and project_id=${p}`,
        )
      ).rows[0],
    );
    const data = await getDiscovery(tx, scope);
    const context: AnalysisContext = {
      modelRoutes,
      ...scope,
      ...site,
      ...data,
      grantId: u.grantId,
      repository: access.repository,
    };
    const automation = u.research
      ? await beginResearch(tx, context, u.research)
      : null;
    await tx.execute(sql`INSERT INTO content_intelligence(id,grant_id,workspace_id,project_id,actor_id,period,context,connection_id,connection_version,research,research_due_at)
  VALUES(${u.requestId},${u.grantId},${w},${p},${actor.id},${period},${JSON.stringify(automation?.context ?? context)}::jsonb,${connection.connectionId},${connection.version},${automation ? JSON.stringify(automation.state) : null}::jsonb,${automation ? sql`now()` : null})`);
  }
  return {
    get: () =>
      project.scoped(w, p, "read", async (tx, role) => {
        authorize(role, "reports.read");
        return report(tx, can(role, "spend"));
      }),
    update: (input: AnalysisUpdate) =>
      project.scoped(w, p, "write", async (tx, role) => {
        authorize(role, "spend");
        if (input.op === "start") await start(tx, input);
        else if (input.op === "resume") {
          const access = await contentAuthorization(tx, {
            workspaceId: w,
            projectId: p,
          });
          if (access.grantId !== input.grantId)
            throw new WorkspaceError(409, "QUEUE_CHANGED");
          await resumeResearch(tx, { workspaceId: w, projectId: p });
        } else
          await tx.execute(
            sql`UPDATE content_intelligence SET stopped_at=now() WHERE id=${input.requestId} AND workspace_id=${w} AND project_id=${p} AND stopped_at IS NULL`,
          );
        return report(tx, can(role, "spend"));
      }),
  };
}
