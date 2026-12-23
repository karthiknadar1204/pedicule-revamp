import {
  actionReport,
  canonicalPage,
  type AcceptAction,
  type ActionUpdate,
  type CurrentUser,
  type Proposal,
  type TrackedAction,
} from "@repo/contracts";
import { and, eq, sql } from "drizzle-orm";
import { assignees, loadActions } from "./action-report";
import { actions, deployments, experiments } from "./action-schema";
import { updateContentAction } from "./content-action";
import { activeContentAction } from "./content-authorization";
import type { Database } from "./index";
import { proposals } from "./insight-schema";
import { currentInsights } from "./insights";
import { freezeBaseline } from "./outcome-metrics";
import { campaigns, endExperiment, refreshOutcomes } from "./outcomes";
import { matches, type ProviderScope } from "./provider-targets";
import { authorize, required, tenant, WorkspaceError, type Tx } from "./tenant";
import { queueDelivery, verifyDelivery } from "./verify-delivery";
import { projects } from "./workspace-schema";

type Action = typeof actions.$inferSelect;
type Command<Op extends ActionUpdate["op"]> = Extract<ActionUpdate, { op: Op }>;
const conflict = () => new WorkspaceError(409, "ACTION_CHANGED");
const invalid = () => new WorkspaceError(409, "ACTION_STATE");

function questions(proposal: Proposal) {
  const revisions = new Map<string, number>();
  for (const item of proposal.findings.flatMap((f) => f.evidence)) {
    if (item.promptId && item.revision)
      revisions.set(
        item.promptId,
        Math.max(revisions.get(item.promptId) ?? 0, item.revision),
      );
  }
  return revisions;
}

async function assign(
  tx: Tx,
  scope: ProviderScope,
  input: Pick<AcceptAction, "ownerId" | "dueDate">,
) {
  const member = (await assignees(tx, scope)).find(
    (m) => m.id === input.ownerId,
  );
  if (!member) throw new WorkspaceError(400, "ACTION_ASSIGNEE");
  return { ownerId: member.id, ownerName: member.name, dueDate: input.dueDate };
}

async function verify(
  tx: Tx,
  scope: ProviderScope,
  action: Action,
  previous:
    | Pick<
        TrackedAction["deployments"][number],
        "id" | "url" | "afterId" | "publishedAt"
      >
    | undefined,
  input: Command<"verify">,
) {
  const { inspection, plan } = action;
  if (!inspection || previous?.afterId === inspection.taskId)
    throw new WorkspaceError(409, "DELIVERY_FAILED");
  const publication = new Date(input.publishedAt);
  if (input.rollback && previous?.url !== inspection.url)
    throw new WorkspaceError(409, "DELIVERY_ROLLBACK");
  const { afterId, verifiedAt, ...proof } = await verifyDelivery(tx, scope, {
    ...inspection,
    ...input,
    acceptedAt: action.acceptedAt.toISOString(),
    destination: plan.proposal.destination,
    previousPublishedAt: previous?.publishedAt ?? null,
  });
  const earlier = new Date(publication.getTime() - plan.windowDays * 86400000);
  const others = await campaigns(
    tx,
    scope,
    action.id,
    earlier.toISOString(),
    publication.toISOString(),
  );
  const baseline = await freezeBaseline(tx, scope, {
    promptIds: plan.promptIds,
    promptRevisions: Object.fromEntries(questions(plan.proposal)),
    excludedPromptIds: others.flatMap((other) => other.promptIds),
    publication: publication.toISOString(),
    timeZone: plan.timeZone,
    url: inspection.url,
    newPage: proof.newPage,
  });
  if (previous) await endExperiment(tx, scope, previous.id, input);
  await tx.insert(deployments).values({
    ...scope,
    actionId: action.id,
    url: inspection.url,
    publishedAt: publication,
    verifiedAt: new Date(verifiedAt),
    afterId,
    proof: {
      ...proof,
      confirmation: input.confirmation,
      rollback: input.rollback,
    },
    baseline,
  });
}

const allowed: Record<TrackedAction["status"], ActionUpdate["op"][]> = {
  accepted: ["assign", "inspect", "verify", "return", "close"],
  verified: ["assign", "inspect", "verify", "start", "close"],
  tracking: ["assign", "inspect", "verify", "pause", "measure", "close"],
  paused: ["assign", "inspect", "verify", "resume", "close"],
  closed: ["reopen"],
  returned: [],
};

async function transition(
  tx: Tx,
  scope: ProviderScope,
  action: Action,
  input: ActionUpdate,
): Promise<
  Partial<
    Pick<Action, "ownerName" | "ownerId" | "dueDate" | "status" | "inspection">
  >
> {
  if (!allowed[action.status].includes(input.op)) throw invalid();
  if (input.op === "assign") return assign(tx, scope, input);
  if (input.op === "inspect") {
    const url = canonicalPage(input.url);
    if (!url) throw new WorkspaceError(400, "DELIVERY_SCOPE");
    const taskId = await queueDelivery(
      tx,
      scope,
      url,
      action.plan.proposal.destination,
    );
    return { inspection: { taskId, url } };
  }
  const [latest] = await tx
    .select({
      id: deployments.id,
      afterId: deployments.afterId,
      publishedAt: deployments.publishedAt,
      url: deployments.url,
    })
    .from(deployments)
    .where(
      and(matches(scope, deployments), eq(deployments.actionId, action.id)),
    )
    .orderBy(sql`published_at desc`)
    .limit(1);
  switch (input.op) {
    case "return": {
      if (latest) throw invalid();
      const updated = await tx
        .update(proposals)
        .set({ status: action.plan.proposal.status, revision: sql`revision+1` })
        .where(
          and(
            matches(scope, proposals),
            eq(proposals.id, action.proposalId),
            eq(proposals.status, "accepted"),
          ),
        );
      if (updated.rowCount !== 1) throw conflict();
      return { status: "returned", inspection: null };
    }
    case "verify":
      await verify(
        tx,
        scope,
        action,
        latest && { ...latest, publishedAt: latest.publishedAt.toISOString() },
        input,
      );
      return { status: "verified", inspection: null };
    case "start":
      await tx
        .insert(experiments)
        .values({ ...scope, deploymentId: required(latest).id });
      return { status: "tracking" };
    case "pause":
      return { status: "paused" };
    case "resume":
      return { status: "tracking" };
    case "measure":
      return {};
    case "close":
      if (latest) await endExperiment(tx, scope, latest.id, null);
      return { status: "closed", inspection: null };
    case "reopen":
      return { status: "accepted" };
  }
}

export function actionService(
  database: Database,
  actor: CurrentUser,
  workspaceId: string,
  projectId: string,
) {
  const scope = { workspaceId, projectId };
  const { scoped, audit } = tenant(database, actor);
  async function report() {
    return scoped(workspaceId, projectId, "read", async (tx, role) => {
      authorize(role, "reports.read");
      const [visible] = await tx
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(
            eq(projects.workspaceId, workspaceId),
            eq(projects.id, projectId),
          ),
        );
      required(visible);
      return actionReport.parse({
        actorId: actor.id,
        members: await assignees(tx, scope),
        actions: await loadActions(tx, scope),
      });
    });
  }
  async function saved(tx: Tx, id: string, op: string) {
    const result = required((await loadActions(tx, scope, id))[0]);
    await audit(
      tx,
      workspaceId,
      projectId,
      "action.update",
      [
        op,
        result.proposal.title,
        result.ownerName,
        result.dueDate,
        id,
        "v" + result.revision,
      ]
        .filter(Boolean)
        .join(" · "),
    );
    return result;
  }
  function accept(proposalId: string, input: AcceptAction) {
    return scoped(workspaceId, projectId, "write", async (tx, role) => {
      authorize(role, "actions.manage");
      const report = await currentInsights(tx, scope);
      const original = required(
        report.proposals.find((p) => p.id === proposalId),
      );
      if (
        original.revision !== input.revision ||
        !["open", "reopened"].includes(original.status)
      )
        throw conflict();
      if (original.level === "warning") throw invalid();
      const merged = report.proposals.filter(
        (p) => p.duplicateOf === proposalId && p.level !== "warning",
      );
      const proposal = {
        ...original,
        findings: [...original.findings, ...merged.flatMap((p) => p.findings)],
      };
      const pages = proposal.findings.flatMap((f) =>
        f.destination ? [f.destination] : [],
      );
      const update = await tx
        .update(proposals)
        .set({ status: "accepted", revision: input.revision + 1 })
        .where(
          and(
            matches(scope, proposals),
            eq(proposals.id, proposalId),
            eq(proposals.revision, input.revision),
          ),
        );
      if (update.rowCount !== 1) throw conflict();
      const [action] = await tx
        .insert(actions)
        .values({
          ...scope,
          proposalId,
          acceptedBy: actor.name,
          ...(await assign(tx, scope, input)),
          plan: {
            proposal,
            scope: input.scope,
            criteria: input.criteria,
            timeZone: report.timeZone,
            windowDays: 28,
            promptIds: [...questions(proposal).keys()],
            pages: [...new Set(pages)],
          },
        })
        .returning({ id: actions.id });
      return saved(tx, required(action).id, "accept");
    });
  }
  function update(id: string, input: ActionUpdate) {
    return scoped(workspaceId, projectId, "write", async (tx, role) => {
      authorize(role, "actions.manage");
      if (input.op === "inspect") authorize(role, "sites.manage");
      const predicate = and(matches(scope, actions), eq(actions.id, id));
      const [row] = await tx
        .select({
          action: actions,
          deployed: sql<boolean>`exists(select from deployments d where d.action_id=${id})`,
        })
        .from(actions)
        .where(predicate);
      const { action, deployed } = required(row);
      if (action.revision !== input.revision) throw conflict();
      if (!deployed && action.plan.proposal.key.startsWith("content:")) {
        if (input.op === "pause" || input.op === "resume") {
          await updateContentAction(tx, scope, id, input.op);
          return saved(tx, id, input.op);
        }
        if (
          input.op !== "assign" &&
          (action.status !== "accepted" ||
            !["inspect", "verify"].includes(input.op) ||
            !(await activeContentAction(tx, scope, id)))
        )
          throw invalid();
      }
      const patch = await transition(tx, scope, action, input);
      const result = await tx
        .update(actions)
        .set({ ...patch, revision: input.revision + 1 })
        .where(and(predicate, eq(actions.revision, input.revision)));
      if (result.rowCount !== 1) throw conflict();
      if (["start", "resume", "measure"].includes(input.op))
        await refreshOutcomes(tx, scope, id);
      return saved(tx, id, input.op);
    });
  }
  return { report, accept, update };
}
