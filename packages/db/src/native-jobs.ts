import { and, eq, sql } from "drizzle-orm";
import type {
  ArticleDetail,
  ModelTask,
  NativePreview,
  NativeImplementation,
  SetupRepository,
} from "@repo/contracts";
import { type Database } from "./index";
import { spendingAccess } from "./provider-access";
import { setupActor } from "./setup";
import { matches, type ProviderScope } from "./provider-targets";
import { articleRuns as runs, latestManuscript } from "./article-schema";
import { articleService } from "./article-service";
import { type Tx, WorkspaceError } from "./tenant";
import { approved, binding, sourceFor } from "./native-plan";
import { researchSite } from "./research-site";
import { sealSecret, openSecret } from "./vault";
import { modelExecution } from "./model-execution";
import { requestId } from "./research-provider";
import { note } from "./content-service";

export type NativeBuild = {
  view: NativePreview;
  repo: SetupRepository;
  native: NativeImplementation;
  article: ArticleDetail;
  site: string;
  exclusions: string[];
  language: string;
  files: Map<string, string>;
  diagnostics: string[];
  generate: (key: string, task: ModelTask) => Promise<string>;
  progress: (step: string) => Promise<void>;
};
export class NativeFailure extends Error {}
type Due = ProviderScope & { actorId: string; articleId: string };
async function due(database: Database, projectId: string | null) {
  const { rows } = await database.db.execute<Due>(
    sql`select * from pedicule.native_due(${projectId})`,
  );
  return rows;
}
export async function dueNativeProjects(database: Database) {
  return [...new Set((await due(database, null)).map((r) => r.projectId))];
}
export async function runNativeJob(
  database: Database,
  vault: string,
  projectId: string,
  build: (input: NativeBuild) => Promise<"ready" | "continue">,
) {
  const first = (await due(database, projectId))[0];
  if (!first) return false;
  const { workspaceId, actorId, articleId } = first;
  const scope = { workspaceId, projectId };
  const actor = await setupActor(database, actorId);
  if (!actor) return false;
  const access = spendingAccess(database, actor, workspaceId, projectId);
  const where = and(matches(scope, runs), eq(runs.id, articleId));
  const leased = await access("spend.write", async (tx) => {
    const [row] = await tx
      .select({ context: runs.context })
      .from(runs)
      .where(where)
      .for("update");
    const job = row?.context.native;
    if (
      !job?.due ||
      Date.parse(job.due) > Date.now() ||
      !["queued", "running"].includes(job.view.status)
    )
      return null;
    job.due = new Date(Date.now() + 12 * 60000).toISOString();
    job.view.status = "running";
    job.view.step = "Checking repository access";
    await tx
      .update(runs)
      .set({ context: row!.context, updatedAt: new Date() })
      .where(where);
    return job;
  });
  if (!leased) return false;
  const job = leased;
  const { view } = job;
  const lease = and(
    where,
    sql`${runs.context}#>>'{native,view,id}'=${view.id} and ${runs.context}#>>'{native,due}'=${job.due}`,
  );
  const identity = Buffer.from(
    JSON.stringify([
      workspaceId,
      projectId,
      articleId,
      view.id,
      view.sha,
      view.revision,
    ]),
  );
  const invalid = () =>
    new NativeFailure(
      "The approved revision, website or GitHub connection changed. Recheck the repository before rebuilding.",
    );
  async function current(tx: Tx) {
    const [row] = await tx
      .select({
        plan: runs.plan,
        draft: runs.draft,
        editorial: runs.editorial,
        requester: runs.requesterId,
        status: runs.status,
      })
      .from(runs)
      .where(and(lease, latestManuscript));
    if (
      !row ||
      row.requester !== actorId ||
      row.status !== "completed" ||
      approved(row) !== view.revision
    )
      throw invalid();
    const { site, current, prefs } = await researchSite(tx, scope);
    const source = site && sourceFor(site, actorId);
    if (!source || binding(source) !== job.binding) throw invalid();
    return {
      ...source,
      exclusions: current?.exclusions ?? [],
      language: prefs!.language,
    };
  }
  async function persist(tx: Tx) {
    const [updated] = await tx
      .update(runs)
      .set({
        context: sql`jsonb_set(${runs.context},'{native}',${JSON.stringify(job)}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(lease)
      .returning({ id: runs.id });
    if (!updated) throw invalid();
  }
  async function progress(step: string) {
    view.step = step;
    await access("spend.write", persist);
  }
  const provider = modelExecution(database, actor, scope, vault);
  async function generate(key: string, task: ModelTask) {
    const id = requestId(view.id, key);
    const execution = await provider.guardedRun(
      "patcher",
      task,
      id,
      async (tx) => {
        await current(tx);
      },
    );
    job.charges[id] = execution.attempts.reduce(
      (sum, a) => sum + (a.usage?.costMicros ?? 0),
      0,
    );
    view.costMicros = Object.values(job.charges).reduce((a, b) => a + b, 0);
    const text = execution.attempts.at(-1)?.text;
    if (!text || execution.status !== "completed") {
      if (execution.status === "uncertain" || execution.status === "running")
        throw new NativeFailure(
          "The model request has no confirmed result. Check provider activity before starting another build.",
        );
      throw new NativeFailure(
        "The configured editing model could not finish the website changes. Check the provider connection and model limits.",
      );
    }
    return text;
  }
  try {
    const source = await access("spend.read", current);
    const article = await articleService(database, actor, scope, vault).detail(
      articleId,
    );
    if (
      article.implementation?.id !== view.id ||
      article.implementation.status === "stale"
    )
      throw invalid();
    const files = new Map<string, string>(
      job.sealed ? JSON.parse(openSecret(identity, job.sealed, vault)) : [],
    );
    const result = await build({
      ...source,
      article,
      view,
      files,
      diagnostics: job.diagnostics,
      progress,
      generate,
    });
    if (!files.size && !job.diagnostics.length)
      throw new NativeFailure("No website files changed.");
    job.sealed = sealSecret(identity, JSON.stringify([...files]), vault);
    const more = result === "continue";
    job.due = more ? new Date().toISOString() : null;
    view.status = more ? "queued" : "ready";
    if (!more) view.step = "Preview verified";
    await access("spend.write", async (tx) => {
      await current(tx);
      await persist(tx);
      if (!more)
        await note(
          actor,
          tx,
          scope,
          "Verified website preview · " + view.route,
        );
    });
    return more;
  } catch (error) {
    view.status = "failed";
    view.step = "Preview stopped";
    view.reason =
      error instanceof NativeFailure
        ? error.message.slice(0, 800)
        : error instanceof WorkspaceError &&
            error.code === "CONNECTION_UNAVAILABLE"
          ? "Connect an editing model to build a native page."
          : "The isolated website build could not finish. Verify repository access, model settings and sandbox availability.";
    job.due = null;
    await access("spend.write", persist).catch((e) => {
      if (!(e instanceof NativeFailure)) throw e;
    });
    return false;
  }
}
