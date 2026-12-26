import { expect, test } from "bun:test";
import { articleCommand } from "./articles";
const version = {
  id: crypto.randomUUID(),
  updatedAt: new Date().toISOString(),
};
test("editorial actions address a specific draft version and reject overposting", () => {
  for (const action of ["verify", "approve", "discard"] as const) {
    const command = { action, ...version };
    expect(articleCommand.parse(command)).toEqual(command);
    expect(articleCommand.safeParse({ action, id: version.id }).success).toBe(
      false,
    );
    expect(articleCommand.safeParse({ ...command, score: 100 }).success).toBe(
      false,
    );
  }
  expect(
    articleCommand.safeParse({ ...version, action: "restore", revision: 0 })
      .success,
  ).toBe(false);
});
test("an article edit is limited to the manuscript, FAQ and metadata", () => {
  const edit = {
    ...version,
    action: "edit" as const,
    title: "Guide",
    description: "How to read the results",
    markdown: "An article. ".repeat(15).trim(),
    faq: [],
  };
  expect(articleCommand.parse(edit)).toEqual(edit);
  for (const change of [
    { title: "First\nSecond" },
    { title: "A".repeat(201) },
    { description: "B".repeat(321) },
    { markdown: "short" },
    { markdown: "a".repeat(200001) },
    { citations: [] },
    { editorial: { state: "approved" } },
  ]) {
    expect(articleCommand.safeParse({ ...edit, ...change }).success).toBe(
      false,
    );
  }
});
