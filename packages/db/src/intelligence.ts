import {
  analysisReport,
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
import { periodOf } from "./project-usage";
import { modelPins, requirePins } from "./automation";
import { contentAuthorization } from "./content-authorization";
import { getDiscovery } from "./replenish-content";

import { tenant, authorize, required, WorkspaceError, type Tx } from "./tenant";

export type AnalysisContext = {
  modelRoutes?: ModelPins;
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
  async function report(tx: Tx) {
    const [run] = (
      await tx.execute<{
        id: string;
        expiresAt: Date | null;
        profile: object | null;
        status: string;
        error: string | null;
        active: boolean;
      }>(sql`
    SELECT i.id,i.expires_at as "expiresAt",i.profile,
     i.error,i.stopped_at is null and (i.expires_at is null or i.expires_at>now()) as active,
     case when i.stopped_at is not null or i.expires_at<=now() then 'stopped'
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
    await tx.execute(sql`INSERT INTO content_intelligence(id,grant_id,workspace_id,project_id,actor_id,period,context,connection_id,connection_version)
  VALUES(${u.requestId},${u.grantId},${w},${p},${actor.id},${period},${JSON.stringify(context)}::jsonb,${connection.connectionId},${connection.version})`);
  }
  return {
    get: () =>
      project.scoped(w, p, "read", async (tx, role) => {
        authorize(role, "reports.read");
        return report(tx);
      }),
    update: (input: AnalysisUpdate) =>
      project.scoped(w, p, "write", async (tx, role) => {
        authorize(role, "spend");
        if (input.op === "start") await start(tx, input);
        else
          await tx.execute(
            sql`UPDATE content_intelligence SET stopped_at=now() WHERE id=${input.requestId} AND workspace_id=${w} AND project_id=${p} AND stopped_at IS NULL`,
          );
        return report(tx);
      }),
  };
}
