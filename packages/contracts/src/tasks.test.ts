import { expect, test } from "bun:test";
import { summaryInput, summaryResult } from "./tasks";

test("summary inputs cannot override identity, project or execution state", () => {
  const input = { requestKey: crypto.randomUUID(), period: "30d" } as const;
  expect(summaryInput.parse(input)).toEqual(input);
  for (const override of [
    { actorId: "other" },
    { projectId: crypto.randomUUID() },
    { status: "completed" },
    { requestKey: "" },
    { period: "yesterday" },
  ]) {
    expect(summaryInput.safeParse({ ...input, ...override }).success).toBe(
      false,
    );
  }
  expect(
    summaryResult.safeParse({ events: 1, renames: 0, scheduleChanges: -1 })
      .success,
  ).toBe(false);
});
