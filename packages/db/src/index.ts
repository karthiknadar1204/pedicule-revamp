import type { DatabaseConfig } from "@repo/config";
import { and, eq, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { connectRuntime, type Endpoint } from "./connection";
import { apiBuilds } from "./schema";
export * as authSchema from "./auth-schema";
export { temporaryDatabaseError } from "./checkpoint";

async function measure<T>(operation: string, query: PromiseLike<T>) {
  const start = performance.now();
  try {
    return await query;
  } finally {
    const durationMs = Math.round(performance.now() - start);
    if (durationMs >= 500) {
      console.warn(
        JSON.stringify({
          event: "slow_database_operation",
          operation,
          durationMs,
        }),
      );
    }
  }
}

export function openDatabase(config: DatabaseConfig, endpoint?: Endpoint) {
  const client = connectRuntime(
    config.DATABASE_URL,
    config.DATABASE_POOL_MAX,
    endpoint,
  );
  const db = drizzle({ client });
  db.transaction = async (execute, options) => {
    const connection = await client.connect();
    let failed = true;
    try {
      const result = await drizzle({ client: connection }).transaction(
        execute,
        options,
      );
      failed = false;
      return result;
    } finally {
      connection.release(failed);
    }
  };

  function findBuild(revision: string) {
    return measure(
      "find_build",
      db
        .select()
        .from(apiBuilds)
        .where(eq(apiBuilds.revision, revision))
        .limit(1),
    );
  }

  async function registerBuild(revision: string) {
    const [build] = await findBuild(revision);
    if (build) return;
    await measure(
      "register_build",
      db.execute(
        sql`insert into ${apiBuilds} (revision) values (${revision}) on conflict do nothing`,
      ),
    );
  }

  async function observeBuild(revision: string) {
    const [build] = await findBuild(revision);
    if (!build || build.observedAt) return build;
    const [updated] = await measure(
      "observe_build",
      db
        .update(apiBuilds)
        .set({ observedAt: sql`now()` })
        .where(
          and(eq(apiBuilds.revision, revision), isNull(apiBuilds.observedAt)),
        )
        .returning(),
    );
    return updated ?? (await findBuild(revision))[0];
  }

  return {
    db,
    registerBuild,
    observeBuild,
    close: () => client.end(),
  };
}

export type Database = ReturnType<typeof openDatabase>;

export { operatorService } from "./operations";
export { workspaceService } from "./workspaces";
export {
  monitoringAllowed,
  scheduledProject,
  WorkspaceError,
  type ScheduledGrant,
} from "./tenant";
export { taskService } from "./tasks";
export { taskRunner } from "./task-runner";
export { siteService, DuplicateDomain } from "./sites";
export { libraryService } from "./library";
export { spendingService } from "./spending";
export { checkRunner, recordCallback } from "./check-runner";
export { checkService } from "./checks";
export { reportService, reportWorkspace } from "./reports";
export { investigationService } from "./investigations";
export { competitorService } from "./competitors";
export { dispatchAssessments } from "./assessment-dispatch";
export { googleService } from "./google-service";
export { googleRunner, type GoogleJob } from "./google-runner";
export { googleReport } from "./google-report";
export {
  siteEventService,
  ingestSiteEvents,
  purgeSiteEvents,
  queueCollectorDnsChecks,
} from "./site-events";
export { insightService } from "./insights";
export { actionService } from "./actions";
export * from "./slack";
export async function recordMailReceipt(
  database: Database,
  message: string,
  delivery: string | null,
  result: "sent" | "delivered" | "bounced" | "failed",
) {
  await database.db.execute(
    sql`select pedicule.mail_receipt(${message},${delivery},${result})`,
  );
}
export { notificationService } from "./notifications";
export { deliveryConfig, dispatchNotifications } from "./notification-dispatch";
export { agentStore } from "./agents";
export { projectModels } from "./automation";
export {
  workflowService,
  workflowRevision,
  observeWorkflows,
} from "./workflows";
export {
  workflowProvider,
  type ProviderCall,
  type ProviderOutcome,
  type WorkflowProvider,
} from "./workflow-provider";
export { workflowRunner, dueWorkflows } from "./workflow-runner";
export { inventoryService } from "./inventory";
export {
  inventoryRunner,
  claimInventories,
  type InventoryReader,
  type InventoryEvent,
} from "./inventory-runner";
export {
  setupActor,
  setupDirectory,
  setupService,
  pendingSetups,
  githubInstallationEvent,
  type PendingSetup,
} from "./setup";
export {
  inspectionPlan,
  inspectionResults,
  zeroCandidates,
  inspectionContext,
  recordInspections,
} from "./search-inspections";
export { searchService } from "./search-dashboard";
export { articleSince, articleSeries } from "./search-history";
export { modelExecution } from "./model-execution";
export { keywordService } from "./keyword-service";
export { dueKeywordProjects, runKeywordJobs } from "./keyword-jobs";
export { researchService } from "./research-service";
export { runResearchJob, dueResearchProjects } from "./research-jobs";
export { contentService } from "./content-service";
export {
  dueContentProjects,
  runContentJob,
  type ContentSource,
} from "./content-jobs";
export { articleService } from "./article-service";
export { dueArticleProjects, runArticleJob } from "./article-jobs";
export { submitArticle } from "./article-submission";
export {
  runNativeJob,
  dueNativeProjects,
  NativeFailure,
  type NativeBuild,
} from "./native-jobs";
export { nativeDestination } from "./native-plan";
