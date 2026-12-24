import { expect } from "bun:test";
import { sql } from "drizzle-orm";
import type { CurrentUser } from "@repo/contracts";
import type { Database } from "../src";
import type { connect } from "../src/connection";
import {
  checkResearchHealth,
  currentResearchHealth,
  resumeResearch,
  indexedArticleCount,
} from "../src/research-health";
import { tenant } from "../src/tenant";

export async function verifySearchHealth(
  db: ReturnType<typeof connect>,
  api: Database,
  owner: CurrentUser,
  admin: CurrentUser,
  w: string,
  p: string,
  link: string,
) {
  const scope = { workspaceId: w, projectId: p };
  const { scoped } = tenant(api, owner);
  const check = () =>
    scoped(w, p, "write", (tx) => checkResearchHealth(tx, scope));
  const allowed = () =>
    scoped(
      w,
      p,
      "read",
      async (tx) =>
        (
          await tx.execute<{ ok: boolean }>(
            sql`select pedicule.content_authorized(${w},${p}) as ok`,
          )
        ).rows[0]!.ok,
    );
  const resume = () => scoped(w, p, "write", (tx) => resumeResearch(tx, scope));
  expect(await allowed()).toBe(true);
  expect(
    await scoped(w, p, "read", (tx) => indexedArticleCount(tx, scope)),
  ).toBe(0);
  expect(await check()).toEqual({});
  await db`update search_daily set impressions=5 where link_id=${link} and published and report='totals' and date >= (now() at time zone 'UTC')::date-9`;
  const paused = await check();
  expect(paused.rule).toBe("collapse");
  expect(paused.announced?.collapse).toEqual(paused.pausedAt);
  expect(await allowed()).toBe(false);
  await db`update search_daily set impressions=50 where link_id=${link} and published and report='totals'`;
  expect(await check()).toEqual(paused);
  await expect(
    tenant(api, admin).scoped(w, p, "write", (tx) => resumeResearch(tx, scope)),
  ).rejects.toMatchObject({ status: 403 });
  expect(
    await scoped(w, p, "read", (tx) => currentResearchHealth(tx, scope)),
  ).toEqual(paused);
  const state = await resume();
  expect(state.pausedAt).toBeUndefined();
  expect(state.resumedAt).toBeTruthy();
  expect(await resume()).toEqual(state);
  expect(await allowed()).toBe(true);
  await db`update search_daily set impressions=5 where link_id=${link} and published and report='totals' and date >= (now() at time zone 'UTC')::date-9`;
  expect(await check()).toEqual(state);
}
