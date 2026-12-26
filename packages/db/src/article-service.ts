import { and, eq, desc, isNotNull, sql } from "drizzle-orm";
import type {
  ArticleDashboard,
  ArticleCommand,
  ArticleDetail,
  ArticleSummary,
  CurrentUser,
  WriterAnswer,
  WriterTask,
} from "@repo/contracts";
import { nativeView, requestNative, type NativeJob } from "./native-plan";
import { articlePreview } from "./article-preview";
import { changeEditorial } from "./editorial-service";
import type { Database } from "./index";
import { matches, type ProviderScope } from "./provider-targets";
import {
  articleRuns as runs,
  latestManuscript,
  type ArticleRun,
} from "./article-schema";
import { enqueueArticle, defaultWriter, ongoing } from "./article-input";
import { authorizeArticle } from "./article-provider";
import { cancelBatch } from "./article-batch";
import { articleTaskAnswer } from "./article-task";
import { contentState } from "./content-view";
import {
  changed,
  unavailable,
  saveContent,
  changeIdea,
  note,
} from "./content-service";
import { spendingAccess } from "./provider-access";
import { researchSite } from "./research-site";
import { required, WorkspaceError, type Tx } from "./tenant";

const summary = {
  id: runs.id,
  superseded: sql<boolean>`not (${latestManuscript})`,
  review: sql<ArticleSummary["review"]>`${runs.editorial}->>'state'`,
  revision: sql<
    number | null
  >`(${runs.editorial}#>>'{revisions,-1,revision}')::int`,
  score: sql<
    number | null
  >`(${runs.editorial}#>>'{revisions,-1,report,score}')::int`,
  ideaId: runs.ideaId,
  stage: runs.stage,
  status: runs.status,
  step: runs.step,
  reason: runs.reason,
  createdAt: runs.createdAt,
  updatedAt: runs.updatedAt,
  nextAt: runs.nextAt,
  keyword: sql<string>`${runs.input}->>'keyword'`,
  target: sql<string | null>`${runs.input}->>'target'`,
  mode: sql<ArticleSummary["mode"]>`${runs.context}#>>'{settings,mode}'`,
  title: sql<string | null>`${runs.plan}->>'title'`,
  sources: sql<number>`coalesce(jsonb_array_length(${runs.evidence}->'sources'),0)`,
  facts: sql<number>`coalesce(jsonb_array_length(${runs.evidence}->'facts'),0)`,
  taskId: sql<string | null>`${runs.task}->>'id'`,
  costMicros: sql<number>`(select coalesce(sum((r->>'costMicros')::bigint),0)::int from jsonb_each(${runs.memo}) m, jsonb_array_elements(m.value->'receipts') r)`,
};
function dates<
  T extends Pick<ArticleRun, "createdAt" | "updatedAt" | "nextAt">,
>(row: T) {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    nextAt: row.nextAt?.toISOString() ?? null,
  };
}
export function articleService(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  vault: string | undefined,
) {
  const access = spendingAccess(
    database,
    actor,
    scope.workspaceId,
    scope.projectId,
  );
  const match = matches(scope, runs);
  const active = ongoing(scope);
  const forSite = (url: string) =>
    and(match, sql`${runs.input}#>>'{profile,url}'=${url}`);
  async function waiting(tx: Tx, url: string) {
    return tx
      .select(summary)
      .from(runs)
      .where(
        and(
          forSite(url),
          eq(runs.status, "completed"),
          latestManuscript,
          sql`${runs.editorial}->>'state' in ('blocked','ready')`,
        ),
      )
      .orderBy(runs.createdAt, runs.id);
  }
  async function dashboard(): Promise<ArticleDashboard> {
    return access("reports.read", async (tx, role) => {
      const { site, current } = await researchSite(tx, scope);
      const rows = site
        ? await tx
            .select(summary)
            .from(runs)
            .where(forSite(site.url))
            .orderBy(desc(runs.createdAt))
            .limit(100)
        : [];
      const older =
        site && rows.length === 100 ? await waiting(tx, site.url) : [];
      const listed = new Set(rows.map((r) => r.id));
      rows.push(...older.filter((r) => !listed.has(r.id)));
      return {
        editable: role === "owner",
        articles: rows.map(dates),
        settings: site?.content?.writer ?? defaultWriter,
        pages:
          current?.snapshot?.pages.map((p) => ({
            url: p.url,
            title: p.title || p.url,
          })) ?? [],
      };
    });
  }
  async function pending() {
    return access("spend.read", async (tx) => {
      const { site, prefs } = await researchSite(tx, scope);
      const rows = site ? await waiting(tx, site.url) : [];
      return {
        articles: rows.map(dates),
        preferences: prefs
          ? {
              review: prefs.review,
              author: prefs.author ?? null,
              houseRules: prefs.houseRules,
              disabledTypes: prefs.disabledTypes,
              disabledBlocks: prefs.disabledBlocks,
            }
          : null,
      };
    });
  }
  async function detail(id: string): Promise<ArticleDetail> {
    return access("reports.read", async (tx) => {
      const { site, prefs } = await researchSite(tx, scope);
      const [row] = await tx
        .select({
          ...summary,
          requester: runs.requesterId,
          job: sql<NativeJob | null>`${runs.context}->'native'`,
          evidence: runs.evidence,
          plan: runs.plan,
          draft: runs.draft,
          editorial: runs.editorial,
          unread: runs.unread,
          receipts: sql<
            ArticleDetail["receipts"]
          >`(select coalesce(jsonb_agg(r),'[]'::jsonb) from jsonb_each(${runs.memo}) m,jsonb_array_elements(m.value->'receipts') r)`,
        })
        .from(runs)
        .where(and(forSite(required(site).url), eq(runs.id, id)));
      const data = required(row);
      const { requester, job, ...rowData } = data;
      const implementation = nativeView(
        job,
        required(site),
        requester,
        data.editorial,
        data.superseded,
      );
      const article = dates(rowData);
      const preview = articlePreview(article, required(prefs));
      if (preview && implementation && implementation.status !== "stale") {
        const url = new URL(implementation.route, preview.url).href;
        preview.url = url;
        const graph = preview.schema["@graph"];
        const main = Array.isArray(graph) ? graph[0] : preview.schema;
        main.mainEntityOfPage = { "@type": "WebPage", "@id": url };
      }
      return {
        ...article,
        preview,
        implementation,
        unread: data.unread ?? data.evidence?.unread ?? [],
      };
    });
  }
  async function currentRun(tx: Tx, id: string) {
    const [row] = await tx
      .select()
      .from(runs)
      .where(and(active, eq(runs.id, id)));
    return required(row);
  }
  async function stopBatch(id: string, secret: string) {
    const run = await access("spend.read", (tx) => currentRun(tx, id));
    for (const [key, item] of Object.entries(run.memo)) {
      const batch = item.batch;
      if (!batch || batch.status !== "pending") continue;
      if (run.status === "running") changed();
      await cancelBatch(
        database,
        actor,
        scope,
        secret,
        batch,
        async (result) => {
          await access("spend.write", async (tx) => {
            const saved = await currentRun(tx, id);
            if (saved.memo[key]?.batch?.id !== batch.id) changed();
            saved.memo[key] = { ...saved.memo[key], batch: result };
            await tx
              .update(runs)
              .set({ memo: saved.memo })
              .where(and(active, eq(runs.id, id)));
          });
        },
      ).catch(() => {
        throw new WorkspaceError(409, "BATCH_CANCELLATION_PENDING");
      });
    }
  }
  async function change(command: ArticleCommand) {
    if (!vault) unavailable();
    if (command.action === "cancel") await stopBatch(command.id, vault);
    await access("spend.write", async (tx) => {
      const now = new Date();
      const state = await contentState(tx, scope, actor.id, vault, now, null);
      const { research, config } = state;
      const { site } = research;
      if (!site) unavailable();
      if (command.action === "implement") {
        await requestNative(tx, scope, actor.id, site, command, now);
        return note(actor, tx, scope, "Requested native preview");
      }
      if ("updatedAt" in command)
        return changeEditorial(tx, actor, state, vault, command);
      const record = (text: string) => note(actor, tx, scope, text);
      if (command.action === "settings") {
        if (
          command.settings.mode === "agent" &&
          !command.settings.delegate.length
        )
          throw new WorkspaceError(400, "INVALID_INPUT");
        config.writer = command.settings;
        await saveContent(tx, state, config, site.contentAt);
        return record("Changed writing settings");
      }
      if (command.action === "start") {
        const idea = required(
          state.displayed.find((r) => r.id === command.ideaId),
        );
        if (config.check || (state.active && state.active.id !== idea.id))
          changed();
        if (research.readiness.blockers.length) unavailable();
        await enqueueArticle(tx, state, idea, command.target);
        if (idea.status !== "scheduled")
          await changeIdea(tx, state, idea, {
            status: "scheduled",
            startedAt: idea.startedAt ?? now,
            reason: null,
          });
        config.message = "Collecting article evidence";
        await saveContent(tx, state, config, site.contentAt);
        return record("Started writing · " + idea.keyword);
      }
      const run = await currentRun(tx, command.id);
      const idea = required(state.active);
      if (run.ideaId !== idea.id) changed();
      const where = and(active, eq(runs.id, run.id));
      if (command.action === "cancel") {
        const verifying = run.stage === "verify" && !!run.editorial;
        await tx
          .update(runs)
          .set({
            status: verifying ? "completed" : "cancelled",
            ...(verifying && run.editorial
              ? {
                  editorial: { ...run.editorial, state: "blocked" as const },
                  step: "Verification stopped",
                }
              : {}),
            nextAt: null,
            task: null,
            updatedAt: now,
            reason: "Stopped by the owner.",
          })
          .where(where);
        const revision = verifying || run.context.previous === "review";
        await changeIdea(tx, state, idea, {
          status: revision ? "review" : "approved",
          startedAt: revision ? idea.startedAt : null,
          reason: null,
        });
        config.earliest = run.context.earliest;
        config.message = verifying ? "Stopped verification" : "Stopped writing";
        config.check = null;
        if (!verifying)
          config.pause = {
            rule: "manual",
            at: now.toISOString(),
            reason: "Stopped by the owner.",
          };
        await saveContent(
          tx,
          state,
          config,
          verifying && config.enabled && !config.pause ? now : null,
        );
        return record(config.message + " · " + idea.keyword);
      }
      if (!["paused", "failed"].includes(run.status)) changed();
      await authorizeArticle(tx, scope, run, vault, actor.id).catch(() =>
        unavailable(),
      );
      const memo = run.memo;
      for (const [key, value] of Object.entries(memo)) {
        if (
          key.startsWith("previous-") ||
          value.batch ||
          value.answer ||
          memo[key + "-shorter"]
        )
          continue;
        const status = value.receipts?.at(-1)?.status;
        if (
          (status && status !== "complete" && status !== "uncertain") ||
          (run.status === "failed" && run.stage === "plan" && key === "plan-2")
        ) {
          memo["previous-" + key + "-" + (value.retry ?? 0)] = {
            receipts: value.receipts,
          };
          memo[key] = { retry: (value.retry ?? 0) + 1 };
        }
      }
      if (run.task)
        memo[run.task.step] = { retry: (memo[run.task.step]?.retry ?? 0) + 1 };
      await tx
        .update(runs)
        .set({
          memo,
          status: "queued",
          nextAt: now,
          reason: null,
          task: null,
          updatedAt: now,
        })
        .where(where);
      return record("Resumed writing · " + idea.keyword);
    });
    return dashboard();
  }
  async function tasks(): Promise<WriterTask[]> {
    return access("spend.read", async (tx) => {
      const [row] = await tx
        .select()
        .from(runs)
        .where(and(active, isNotNull(runs.task), eq(runs.status, "waiting")));
      if (!row?.task || !vault || Date.parse(row.task.expiresAt) <= Date.now())
        return [];
      const valid = await authorizeArticle(
        tx,
        scope,
        row,
        vault,
        actor.id,
      ).then(
        () => true,
        () => false,
      );
      return valid ? [row.task] : [];
    });
  }
  async function submit(input: WriterAnswer) {
    if (!vault) unavailable();
    return access("spend.write", async (tx) => {
      const [row] = await tx
        .select()
        .from(runs)
        .where(
          and(
            active,
            eq(runs.status, "waiting"),
            sql`${runs.task}->>'id'=${input.id}`,
          ),
        );
      if (!row?.task || Date.parse(row.task.expiresAt) <= Date.now()) changed();
      await authorizeArticle(tx, scope, row, vault, actor.id).catch(() =>
        unavailable(),
      );
      return articleTaskAnswer(tx, scope, row, row.task, input.text);
    });
  }
  return { dashboard, detail, change, tasks, submit, pending };
}
