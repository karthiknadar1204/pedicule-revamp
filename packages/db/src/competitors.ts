import {
  competitorReport,
  type CandidateAction,
  type ClaimInput,
  type ClaimReviewInput,
  type CompetitorMode,
  type CurrentUser,
  type FactInput,
} from "@repo/contracts";
import { changeCandidate, discovered } from "./candidate-review";
import {
  approveFact,
  claimGroups,
  facts,
  recordClaim,
  reviewClaim,
} from "./claim-review";
import {
  compareAnswers,
  retained,
  type ComparisonScope,
} from "./competitor-answers";
import type { Database } from "./index";
import { authorize, tenant, type Tx } from "./tenant";

export function competitorService(
  database: Database,
  actor: CurrentUser,
  workspaceId: string,
  projectId: string,
) {
  const { scoped } = tenant(database, actor);
  function access<T>(
    id: string,
    mode: "read" | "write",
    action: (tx: Tx, scope: ComparisonScope) => Promise<T>,
  ) {
    return scoped(workspaceId, projectId, mode, async (tx, role) => {
      authorize(role, mode === "read" ? "reports.read" : "prompts.manage");
      return action(tx, await retained(tx, { workspaceId, projectId }, id));
    });
  }
  function report(id: string, mode: CompetitorMode) {
    return access(id, "read", async (tx, scope) => {
      const { company, products, rivals } = scope;
      const compared = compareAnswers(scope, mode);
      const register = await facts(tx, scope);
      return competitorReport.parse({
        mode,
        company,
        products,
        rivals,
        answers: compared.map((r) => r.answer),
        candidates: await discovered(tx, scope),
        claims: await claimGroups(tx, scope, compared, register),
        facts: register,
      });
    });
  }
  return {
    report,
    candidates: (id: string, input: CandidateAction) =>
      access(id, "write", (tx, s) => changeCandidate(tx, s, actor, input)),
    claims: (id: string, input: ClaimInput) =>
      access(id, "write", (tx, s) => recordClaim(tx, s, input)),
    reviews: (id: string, input: ClaimReviewInput) =>
      access(id, "write", (tx, s) => reviewClaim(tx, s, actor, input)),
    facts: (id: string, input: FactInput) =>
      access(id, "write", (tx, s) => approveFact(tx, s, actor, input)),
  };
}
