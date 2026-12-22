import { sql } from "drizzle-orm";
import { checkService } from "./checks";
import type { Database } from "./index";

type PendingAssessment = {
  workspaceId: string;
  projectId: string;
  actorId: string;
  id: string;
};

export async function dispatchAssessments(
  database: Database,
  vaultKey: string | undefined,
  suppliers: readonly string[],
) {
  const { rows } = await database.db.execute<PendingAssessment>(
    sql`select * from pedicule.due_assessments()`,
  );
  const failures: unknown[] = [];
  for (const { workspaceId, projectId, actorId, id } of rows) {
    const checks = checkService(
      database,
      { id: actorId, name: "", email: "" },
      workspaceId,
      projectId,
      vaultKey,
      suppliers,
    );
    try {
      await checks.analysis.automation.dispatch(id);
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length)
    throw new AggregateError(failures, "Assessment dispatch failed");
  return rows.length;
}
