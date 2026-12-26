import { and, desc, eq, sql } from "drizzle-orm";
import {
  safeUrl,
  type ArticleDraft,
  type ArticlePlan,
  type CurrentUser,
  type EditorialCommand,
  type EditorialHistory,
  type EditorialRevision,
} from "@repo/contracts";
import { queueNative, nativeView } from "./native-plan";
import { articleRuns as runs, type ArticleRun } from "./article-schema";
import { articleAuthorization, ongoing } from "./article-input";
import { editorialSignature, synchronizeArticle } from "./editorial-checks";
import {
  changed,
  changeIdea,
  note,
  saveContent,
  unavailable,
} from "./content-service";
import type { ContentState } from "./content-view";
import { matches } from "./provider-targets";
import { researchAuthorization } from "./research-input";
import { researchSite } from "./research-site";
import { executionPlan } from "./automation";
import { required, WorkspaceError, type Tx } from "./tenant";

export function snapshot(
  plan: ArticlePlan,
  draft: ArticleDraft,
  origin: EditorialRevision["origin"],
  revision: number,
  now: Date,
): EditorialRevision {
  return {
    slug: plan.slug,
    title: plan.title,
    description: plan.description,
    markdown: draft.markdown,
    faq: draft.faq,
    origin,
    revision,
    at: now.toISOString(),
    report: null,
  };
}

export function newHistory(
  plan: ArticlePlan,
  draft: ArticleDraft,
  now: Date,
): EditorialHistory {
  return {
    state: "checking",
    revisions: [snapshot(plan, draft, "writer", 1, now)],
    decisions: [],
  };
}

function invalid(): never {
  throw new WorkspaceError(400, "INVALID_INPUT");
}

function editDraft(
  value: Pick<EditorialRevision, "title" | "description" | "markdown" | "faq">,
  run: ArticleRun,
  slug: string,
) {
  const base = required(run.draft);
  const plan = {
    ...required(run.plan),
    slug,
    title: value.title,
    description: value.description,
  };
  const markdown = value.markdown.replace(/\r\n?/g, "\n").trim();
  const body = markdown
    .replace(/^```[^\n]*\n[\s\S]*?^```[ \t]*$/gm, "")
    .replace(/`[^`\n]+`/g, "");
  if (
    !/^#\s/.test(body) ||
    body.match(/^#\s/gm)?.length !== 1 ||
    /(^---\s*$|^\s*(?:import|export)\s|<[/!a-z]|[{}]|!\[|^\s*\[[^\]]+\]:)/im.test(
      body,
    ) ||
    /[<>{}]/.test(value.title + value.description) ||
    value.faq.some((f) => /[<>{}]/.test(f.question + f.answer))
  )
    invalid();
  for (const link of body.matchAll(/\]\s*\(\s*([^\s)]+)/gu)) {
    const target = link[1]!;
    const resolved = /^\/(?![\\/])/.test(target)
      ? URL.parse(target, run.input.profile.url)?.href
      : target;
    if (!safeUrl(resolved)) invalid();
  }
  const draft = synchronizeArticle({
    input: run.input,
    plan,
    evidence: required(run.evidence),
    draft: {
      ...base,
      markdown: markdown.replace(/^#[^\n]*/, () => "# " + value.title),
      faq: value.faq,
    },
    corpus: [],
    round: 0,
    key: "",
    cacheKey: "",
  });
  if (draft.markdown.length > 200000 || draft.markdown.length < 100) invalid();
  return { plan, draft };
}

export async function changeEditorial(
  tx: Tx,
  actor: CurrentUser,
  state: ContentState,
  vault: string,
  command: EditorialCommand,
) {
  const { scope, config } = state;
  const site = required(state.research.site);
  const match = and(
    matches(scope, runs),
    sql`${runs.input}#>>'{profile,url}'=${site.url}`,
  );
  const [found] = await tx
    .select()
    .from(runs)
    .where(and(match, eq(runs.id, command.id)))
    .for("update");
  const run = required(found);
  if (
    run.updatedAt.toISOString() !== command.updatedAt ||
    run.status !== "completed" ||
    run.editorial?.state === "discarded"
  )
    changed();
  const [latest] = await tx
    .select({ id: runs.id })
    .from(runs)
    .where(
      and(match, eq(runs.ideaId, run.ideaId), eq(runs.status, "completed")),
    )
    .orderBy(desc(runs.createdAt), desc(runs.id))
    .limit(1);
  const idea = state.displayed.find((row) => row.id === run.ideaId);
  if (latest?.id !== run.id || !idea || idea.status !== "review") changed();
  const now = new Date(Math.max(+state.now, +run.updatedAt + 1));
  const build = nativeView(
    run.context.native ?? null,
    site,
    actor.id,
    run.editorial,
    false,
  );
  if (build?.status === "queued" || build?.status === "running") changed();
  const history =
    run.editorial ?? newHistory(required(run.plan), required(run.draft), now);
  const current = required(history.revisions.at(-1));
  const save = async (message: string, patch: Partial<ArticleRun>) => {
    await tx
      .update(runs)
      .set({
        ...patch,
        editorial: history,
        updatedAt: now,
        reason: null,
        step: message,
      })
      .where(and(match, eq(runs.id, run.id)));
    await note(actor, tx, scope, message + " · " + idea.keyword);
  };
  if (command.action === "approve" || command.action === "discard") {
    const approve = command.action === "approve";
    if (
      approve &&
      (history.state !== "ready" ||
        !current.report ||
        current.report.issues.some((i) => i.severity === "block") ||
        current.markdown !== run.draft?.markdown ||
        current.title !== run.plan?.title ||
        current.description !== run.plan.description ||
        (current.slug && current.slug !== run.plan.slug))
    )
      changed();
    history.state = approve ? "approved" : "discarded";
    history.decisions.push({
      action: command.action,
      revision: current.revision,
      at: now.toISOString(),
    });
    if (!approve)
      await changeIdea(tx, state, idea, {
        status: "rejected",
        reason: "Draft discarded",
        startedAt: null,
        position: null,
      });
    if (config.enabled && !config.pause)
      await saveContent(tx, state, config, now);
    return save(approve ? "Approved for implementation" : "Draft discarded", {
      context: {
        ...run.context,
        native: approve
          ? queueNative(site, actor.id, run.plan, history, now, false)
          : undefined,
      },
    });
  }
  if (command.action === "edit" || command.action === "restore") {
    const restored =
      command.action === "restore"
        ? history.revisions.find((r) => r.revision === command.revision)
        : command;
    if (!restored) changed();
    const { plan, draft } = editDraft(
      restored,
      run,
      ("slug" in restored && restored.slug) || required(run.plan).slug,
    );
    if (
      draft.markdown === current.markdown &&
      plan.title === current.title &&
      plan.description === current.description &&
      plan.slug === run.plan?.slug
    )
      changed();
    history.revisions.push(
      snapshot(plan, draft, command.action, current.revision + 1, now),
    );
    history.state = "blocked";
    await changeIdea(tx, state, idea, { title: plan.title });
    return save("Verification required", {
      context: { ...run.context, native: undefined },
      plan,
      draft,
      signature: editorialSignature(plan, draft, run.input.keyword),
    });
  }
  if (state.active || config.check || config.pause || state.alarm)
    unavailable();
  const [busy] = await tx
    .select({ id: runs.id })
    .from(runs)
    .where(ongoing(scope));
  if (busy) changed();
  const { current: scan, market } = await researchSite(tx, scope);
  if (
    !scan ||
    run.requesterId !== actor.id ||
    market.country !== run.input.market.country ||
    market.language !== run.input.market.language ||
    !(await executionPlan(tx, scope, "judge")) ||
    !(await executionPlan(tx, scope, "patcher"))
  )
    unavailable();
  const { authorization } = await researchAuthorization(tx, scope, vault);
  const context = {
    ...run.context,
    native: undefined,
    previous: "review" as const,
    earliest: config.earliest,
    check: null,
    authorization: await articleAuthorization(tx, scope, authorization),
    verification: {
      start: current.revision,
      manual: true,
      passes: 0,
      patches: 0,
      numeric: false,
    },
  };
  if (current.report) {
    history.revisions.push(
      snapshot(
        required(run.plan),
        required(run.draft),
        "verify",
        current.revision + 1,
        now,
      ),
    );
    context.verification.start++;
  }
  history.state = "checking";
  await changeIdea(tx, state, idea, {
    status: "scheduled",
    startedAt: idea.startedAt ?? now,
  });
  return save("Verifying the draft", {
    context,
    stage: "verify",
    status: "queued",
    nextAt: now,
  });
}
