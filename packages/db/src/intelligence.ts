import {
  analysisReport,
  type CurrentUser,
  type AnalysisUpdate,
  type ConnectedRepository,
  type CrawlPage,
  type KeywordCountry,
  type Opportunity,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import type { Database } from "./index";
import { balances, lockBudget, periodOf, deadline } from "./budgets";
import { contentAuthorization } from "./content-authorization";
import { getDiscovery } from "./replenish-content";

import { tenant, authorize, required, WorkspaceError, type Tx } from "./tenant";

export type AnalysisContext = {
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
        expiresAt: Date;
        profile: object | null;
        limitMicros: number;
        limitUnits: number;
        status: string;
        error: string | null;
        active: boolean;
      }>(sql`
    SELECT i.id,i.expires_at as "expiresAt",i.profile,i.limit_micros as "limitMicros",i.limit_units as "limitUnits",
     i.error,i.stopped_at is null and i.expires_at>now() as active,
     case when i.stopped_at is not null or i.expires_at<=now() then 'stopped'
      when i.error is not null then 'blocked' when i.discovery is not null then 'ready'
      when i.profile is not null then 'discovery' when i.attempts>0 then 'profiling' else 'queued' end status
    FROM content_intelligence i JOIN content_connections c ON c.launch_id=i.grant_id
    WHERE i.workspace_id=${w} and i.project_id=${p} order by i.created_at desc limit 1`)
    ).rows;
    const calls = run
      ? (
          await tx.execute(sql`SELECT id,stage,status,reserved_micros as "reservedMicros",spent_micros as "spentMicros",created_at::text as "createdAt"
   FROM intelligence_calls WHERE analysis_id=${run.id} ORDER BY created_at DESC`)
        ).rows
      : [];
    return analysisReport.parse({
      id: null,
      active: false,
      status: "off",
      error: null,
      limitMicros: 0,
      limitUnits: 0,
      profile: null,
      ...run,
      expiresAt: run ? new Date(run.expiresAt).toISOString() : null,
      available,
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
   AND (id=${u.requestId} or (stopped_at is null and expires_at>now()))`);
    if (existing.rows.some((r) => r.id === u.requestId)) return;
    if (existing.rows.length) throw new WorkspaceError(409, "QUEUE_CHANGED");
    await tx.execute(
      sql`UPDATE content_intelligence SET stopped_at=now() WHERE grant_id=${u.grantId} AND stopped_at IS NULL`,
    );
    const now = new Date();
    const period = periodOf(now);
    await lockBudget(tx, scope, "trial", period);
    const funds = (await balances(tx, scope, actor.id, period)).find(
      (b) => b.funding === "trial",
    );
    if (
      !funds ||
      funds.availableMicros < u.limitMicros ||
      !funds.availableUnits
    )
      throw new WorkspaceError(409, "BUDGET_EXCEEDED");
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
      ...scope,
      ...site,
      ...data,
      grantId: u.grantId,
      repository: access.repository,
    };
    await tx.execute(sql`INSERT INTO content_intelligence(id,grant_id,workspace_id,project_id,actor_id,period,context,limit_micros,limit_units,expires_at)
  VALUES(${u.requestId},${u.grantId},${w},${p},${actor.id},${period},${JSON.stringify(context)}::jsonb,${u.limitMicros},${Math.min(50, funds.availableUnits)},${deadline(now, 24 * 60)})`);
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
