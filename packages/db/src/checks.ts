import { catalogEntities, analysisService } from "./analysis";
import {
  scheduleAccess,
  scheduleList,
  saveSchedule,
  changeSchedule,
} from "./schedules";
import type { PlannedQuestion } from "./schedule-schema";
import {
  checkDetail,
  canRunQuote,
  canRunManualQuote,
  observationRoute,
  type ScheduleInput,
  type ScheduleAction,
  runProgress,
  checkSummary,
  type CurrentUser,
  type CheckInput,
  type Decision,
} from "@repo/contracts";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Database } from "./index";
import { required, WorkspaceError, type Tx } from "./tenant";
import { answers, checkAttempts, checks, observations } from "./check-schema";
import { quotes } from "./provider-schema";
import { promptSets, revisions, setMembers } from "./library-schema";
import {
  matches,
  targets as catalog,
  instructions,
  websiteInput,
  type ProviderScope,
} from "./provider-targets";
import { spendingService, spendingAccess } from "./spending";
import { libraryService } from "./library";

type Check = typeof checks.$inferSelect;
type Quote = typeof quotes.$inferSelect;

function summary(row: Check) {
  return checkSummary.parse({
    ...row.input,
    id: row.id,
    comparisonId: row.comparisonId,
    outcome: row.outcome,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    costMicros: row.costMicros,
  });
}

async function questions(tx: Tx, scope: ProviderScope, quote: Quote) {
  const { plan, website } = quote.data;
  if (plan.purpose === "onboarding")
    return [
      {
        question: required(website),
        entities: [],
        revision: null,
        promptId: null,
      },
    ];
  const members = await tx
    .select({
      text: revisions.data,
      revision: setMembers.revision,
      promptId: setMembers.promptId,
      context: promptSets.context,
    })
    .from(setMembers)
    .innerJoin(
      promptSets,
      and(matches(scope, promptSets), eq(promptSets.id, setMembers.setId)),
    )
    .innerJoin(
      revisions,
      and(
        matches(scope, revisions),
        eq(revisions.promptId, setMembers.promptId),
        eq(revisions.revision, setMembers.revision),
      ),
    )
    .where(
      and(
        matches(scope, setMembers),
        eq(setMembers.setId, required(plan.setId)),
      ),
    )
    .orderBy(setMembers.promptId);
  const { context } = required(members[0]);
  const entities = catalogEntities(context);
  return members.map(({ text, revision, promptId }) => ({
    question: text.text,
    entities,
    revision,
    promptId,
  }));
}

async function planQuestions(
  tx: Tx,
  scope: ProviderScope,
  quote: Quote,
): Promise<PlannedQuestion[]> {
  const { plan, targets, coverage, setVersion } = quote.data;
  const prompts = await questions(tx, scope, quote);
  if (
    prompts.length * targets.length * plan.markets.length * plan.repeats !==
    quote.data.planned
  )
    throw new WorkspaceError(409, "QUOTE_CHANGED");
  const purpose = plan.purpose ?? "measurement";
  return coverage.flatMap(({ targetId, market, cost, count, reason }) => {
    if (reason !== null) return [];
    const target = required(targets.find((t) => t.id === targetId));
    const route = observationRoute.parse(target);
    return prompts.map(({ question, revision, promptId, entities }) => ({
      revision,
      input: {
        purpose,
        ...(plan.variation && { variation: plan.variation }),
        question,
        entities,
        market,
        route,
        promptId,
        instructions:
          route.channel === "app"
            ? ""
            : instructions(purpose, market, target.search, plan.variation),
        model: target.model,
        search: target.search,
        funding: plan.funding,
        maximumMicros: cost.total / count,
        setVersion,
        language: plan.language,
        inputTokens: plan.inputTokens,
        outputTokens: plan.outputTokens,
        price: required(target.price),
      },
    }));
  });
}

export function checkService(
  database: Database,
  actor: CurrentUser,
  workspaceId: string,
  projectId: string,
  vaultKey: string | undefined,
  suppliers: readonly string[],
) {
  const scope = { workspaceId, projectId };
  const access = spendingAccess(database, actor, workspaceId, projectId);
  const spending = spendingService(
    database,
    actor,
    workspaceId,
    projectId,
    vaultKey,
  );
  const library = libraryService(database, actor, workspaceId, projectId);
  const analysis = analysisService(
    database,
    actor,
    scope,
    library,
    spending,
    suppliers,
    !!vaultKey,
  );
  const visible = and(
    matches(scope, checks),
    sql`${checks.input}->>'purpose'<>'assessment'`,
  );
  function settings() {
    return access("spend.read", async (tx) => {
      const platformTargets = (await catalog(tx, scope))
        .filter(
          (t) =>
            !t.customerOnly && !t.unavailable && suppliers.includes(t.supplier),
        )
        .map((t) => t.id);
      const site = await scheduleAccess(tx, scope);
      return {
        scheduleReady: !!site?.permission && site.verified,
        timeZone: site?.timeZone || null,
        platformReady: platformTargets.length > 0,
        platformTargets,
        customerReady: !!vaultKey,
        onboardingReady: !!(await websiteInput(tx, scope)),
      };
    });
  }
  function start({
    quoteId,
    requestKey,
    setVersion,
    approvedEligible,
  }: CheckInput) {
    return access("spend.write", async (tx) => {
      const [prior] = await tx
        .select({
          id: checks.id,
          ownerId: checks.ownerId,
          quoteId: checks.quoteId,
          input: checks.input,
          quote: quotes.data,
        })
        .from(checks)
        .innerJoin(
          quotes,
          and(matches(scope, quotes), eq(quotes.id, checks.quoteId)),
        )
        .where(and(matches(scope, checks), eq(checks.requestKey, requestKey)));
      if (prior) {
        if (
          prior.ownerId !== actor.id ||
          prior.quoteId !== quoteId ||
          prior.input.setVersion !== setVersion ||
          (approvedEligible ?? prior.quote.planned) !== prior.quote.eligible
        )
          throw new WorkspaceError(409, "REQUEST_CONFLICT");
        return { id: prior.id };
      }
      const quote = await approved(tx, quoteId, setVersion, approvedEligible);
      const { eligible } = quote.data;
      const hold = await spending.reserveCheck(
        tx,
        quoteId,
        requestKey,
        eligible,
      );
      const template = await planQuestions(tx, scope, quote);
      const { rows } = await tx.execute<{ id: string }>(
        sql`select pedicule.expand_run(${hold.id},${JSON.stringify(template)}::jsonb) as id`,
      );
      return required(rows[0]);
    });
  }
  async function approved(
    tx: Tx,
    quoteId: string,
    setVersion: number | null,
    approvedEligible: number | undefined,
  ) {
    const [row] = await tx
      .select()
      .from(quotes)
      .where(and(matches(scope, quotes), eq(quotes.id, quoteId)));
    const quote = required(row);
    const { plan, targets } = quote.data;
    if (quote.creatorId !== actor.id || setVersion !== quote.data.setVersion)
      throw new WorkspaceError(409, "QUOTE_CHANGED");
    const supported =
      approvedEligible === undefined
        ? canRunQuote(quote.data)
        : approvedEligible === quote.data.eligible &&
          canRunManualQuote(quote.data);
    if (quote.data.assessmentId || !supported)
      throw new WorkspaceError(409, "UNSUPPORTED_PLAN");
    if (
      plan.funding === "customer"
        ? !vaultKey
        : targets.some(
            (target) =>
              target.customerOnly || !suppliers.includes(target.supplier),
          )
    )
      throw new WorkspaceError(409, "PROVIDER_UNAVAILABLE");
    return quote;
  }
  function schedules() {
    return access("spend.read", (tx) => scheduleList(tx, scope));
  }
  function createSchedule(input: ScheduleInput) {
    return access("spend.write", async (tx) => {
      const quote = await approved(
        tx,
        input.quoteId,
        input.setVersion,
        undefined,
      );
      return saveSchedule(tx, scope, actor.id, quote, input, async () => {
        await spending.recheck(tx, quote);
        return planQuestions(tx, scope, quote);
      });
    });
  }
  function updateSchedule(id: string, input: ScheduleAction) {
    return access("spend.write", (tx) =>
      changeSchedule(tx, scope, actor.id, id, input, async (quote) => {
        await approved(tx, quote.id, quote.data.setVersion, undefined);
        await spending.recheck(tx, quote);
      }),
    );
  }
  function progress(id: string) {
    return access("reports.read", async (tx) => {
      const { rows } = await tx.execute(
        sql`select pedicule.run_progress(comparison_id) as info from checks where workspace_id=${workspaceId} and project_id=${projectId} and id=${id}`,
      );
      return runProgress.parse(required(rows[0]).info);
    });
  }
  function cancel(id: string, slot: boolean) {
    return access("spend.write", async (tx) => {
      const { rows } = await tx.execute(
        sql`select pedicule.cancel_check(${workspaceId},${projectId},${id},${slot}) as info`,
      );
      return runProgress.parse(required(rows[0]?.info));
    });
  }
  function list() {
    return access("reports.read", async (tx) =>
      (
        await tx
          .select()
          .from(checks)
          .where(visible)
          .orderBy(desc(checks.createdAt), checks.ordinal)
      ).map(summary),
    );
  }
  async function details(tx: Tx, where: ReturnType<typeof eq>) {
    const rows = await tx
      .select({
        check: checks,
        observationId: observations.id,
        revision: observations.revision,
        receiptId: checkAttempts.receiptId,
        answer: answers,
      })
      .from(checks)
      .leftJoin(observations, eq(observations.checkId, checks.id))
      .leftJoin(checkAttempts, eq(checkAttempts.checkId, checks.id))
      .leftJoin(answers, eq(answers.checkId, checks.id))
      .where(and(visible, where))
      .orderBy(checks.ordinal);
    return rows.map(({ check, observationId, revision, receiptId, answer }) => {
      const { input, quoteId, error, decision, proposals } = check;
      return checkDetail.parse({
        ...summary(check),
        capture: check.capture,
        quoteId,
        error,
        decision,
        proposals,
        observationId,
        revision,
        receiptId,
        language: input.language,
        setVersion: input.setVersion,
        funding: input.funding,
        instructions: input.instructions,
        answer: answer ? { id: answer.id, ...answer.data } : null,
      });
    });
  }
  function detail(id: string) {
    return access("reports.read", async (tx) =>
      required((await details(tx, eq(checks.id, id)))[0]),
    );
  }
  function comparison(id: string) {
    return access("reports.read", async (tx) => {
      const [entry] = await tx
        .select({ group: checks.comparisonId })
        .from(checks)
        .where(and(visible, eq(checks.id, id)));
      return details(tx, eq(checks.comparisonId, required(entry).group));
    });
  }
  function receipt(id: string) {
    return access("spend.read", async (tx) => {
      const [row] = await tx
        .select({ raw: checkAttempts.raw })
        .from(checkAttempts)
        .where(
          and(matches(scope, checkAttempts), eq(checkAttempts.checkId, id)),
        );
      const { raw } = required(row);
      if (!raw) throw new WorkspaceError(409, "CHECK_NOT_READY");
      return raw;
    });
  }
  function answer(id: string) {
    return access("reports.read", async (tx) => {
      const [row] = await tx
        .select({ data: answers.data })
        .from(answers)
        .where(and(matches(scope, answers), eq(answers.id, id)));
      return { id, ...required(row).data };
    });
  }
  function review(id: string, decision: Decision) {
    return access("spend.write", async (tx) => {
      const filter = and(visible, eq(checks.id, id));
      const [row] = await tx.select().from(checks).where(filter);
      const check = required(row);
      if (check.decision) throw new WorkspaceError(409, "ALREADY_REVIEWED");
      const proposals = check.proposals;
      if (
        check.status !== "completed" ||
        check.input.purpose !== "onboarding" ||
        !proposals
      )
        throw new WorkspaceError(409, "CHECK_NOT_READY");
      if (
        (check.input.variation && decision.company) ||
        decision.accepted.some((index) => !proposals.items[index])
      )
        throw new WorkspaceError(400, "INVALID_SELECTION");
      const result = await library.applyProposals(
        tx,
        proposals,
        decision,
        check.input.market,
      );
      await tx.update(checks).set({ decision }).where(filter);
      return result;
    });
  }
  return {
    analysis,
    settings,
    start,
    list,
    detail,
    comparison,
    receipt,
    answer,
    review,
    schedules,
    createSchedule,
    updateSchedule,
    progress,
    cancel,
  };
}
