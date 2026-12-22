import { operations, type CurrentUser } from "@repo/contracts";
import { sql } from "drizzle-orm";
import type { Database } from "./index";
import { tenant, WorkspaceError } from "./tenant";

export function operatorService(database: Database, actor: CurrentUser) {
  const { directory } = tenant(database, actor);
  function allowed() {
    return directory(async (tx) => {
      const { rows } = await tx.execute<{ allowed: boolean }>(
        sql`select pedicule.is_operator() as allowed`,
      );
      return rows[0]?.allowed === true;
    });
  }
  function overview(days: number) {
    return directory(async (tx) => {
      const { rows } = await tx.execute<{ report: unknown }>(
        sql`select pedicule.operator_overview(${days}::int) as report`,
      );
      if (!rows[0]?.report) throw new WorkspaceError(403, "FORBIDDEN");
      return operations.parse(rows[0].report);
    });
  }
  return { allowed, overview };
}
