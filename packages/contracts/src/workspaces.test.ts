import { expect, test } from "bun:test";
import {
  can,
  invitationInput,
  memberAccess,
  projectUpdate,
} from "./workspaces";

test("privileged operations are independent of project editing", () => {
  expect(can("viewer", "reports.read")).toBe(true);
  expect(can("viewer", "projects.edit")).toBe(false);
  expect(can("editor", "projects.edit")).toBe(true);
  expect(can("editor", "connections.manage")).toBe(false);
  expect(can("admin", "connections.manage")).toBe(true);
  for (const permission of [
    "members.manage",
    "billing.manage",
    "spend",
    "exports.sensitive",
    "agents.manage",
    "schedules.manage",
    "reports.rebuild",
  ] as const) {
    expect(can("admin", permission)).toBe(false);
    expect(can("owner", permission)).toBe(true);
  }
});

test("project grants require explicit scope and cannot grant ownership", () => {
  const id = crypto.randomUUID();
  const access = { role: "editor", projectIds: [id] };
  expect(
    invitationInput.parse({ ...access, email: "  Name@Example.org " }).email,
  ).toBe("name@example.org");
  for (const invalid of [
    { role: "owner" },
    { projectIds: [] },
    { projectIds: [id, id] },
    { workspaceId: id },
  ]) {
    expect(memberAccess.safeParse({ ...access, ...invalid }).success).toBe(
      false,
    );
  }
  expect(
    projectUpdate.safeParse({ name: "Brand", scheduled: true }).success,
  ).toBe(false);
});
