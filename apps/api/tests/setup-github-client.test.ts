import { expect, test } from "bun:test";
import {
  githubFailure,
  githubRequest,
  installationCapability,
  installerAccess,
  repositoryPage,
} from "../src/setup-github-client";

function item(id: number) {
  return {
    id,
    full_name: "studio/project-" + id,
    archived: false,
    disabled: false,
    permissions: { push: true },
  };
}

test("repository pagination counts every entry and waits for the final page before deciding whether only one is writable", () => {
  const seen = new Set<number>();
  const first = Array.from({ length: 100 }, (_, i) => ({
    ...item(i + 1),
    permissions: { push: false },
  }));
  first[0] = item(1);
  const page = repositoryPage(
    { total_count: 104, repositories: first },
    seen,
    false,
  );
  expect(page.more).toBeTrue();
  expect(page.eligible.map((r) => r.id)).toEqual([1]);
  const remaining = repositoryPage(
    {
      total_count: 104,
      repositories: [
        { ...item(101), archived: true },
        { ...item(102), disabled: true },
        { ...item(103), permissions: { maintain: true } },
        { ...item(104), permissions: { admin: true } },
      ],
    },
    seen,
    false,
  );
  expect(remaining.more).toBeFalse();
  expect(remaining.eligible.map((r) => r.id)).toEqual([103, 104]);
  expect(seen.size).toBe(104);
});

test("an incomplete or shifting repository list cannot become a sole match", () => {
  const seen = new Set<number>();
  const page = { total_count: 2, repositories: [item(10)] };
  expect(repositoryPage(page, seen, true).more).toBeTrue();
  expect(() => repositoryPage(page, seen, true)).toThrow("GITHUB_UNAVAILABLE");
  expect(() =>
    repositoryPage({ ...page, repositories: [] }, seen, true),
  ).toThrow("GITHUB_UNAVAILABLE");
  expect(
    repositoryPage({ total_count: 0, repositories: [] }, new Set(), true),
  ).toEqual({ eligible: [], more: false });
});

test("installer checks distinguish authorization, revoked rights and missing proof", async () => {
  const user = { id: 42, permissions: { push: true } };
  for (const permission of ["admin", "maintain", "write"]) {
    expect(installerAccess({ user, permission }, user.id)).toBeTrue();
    expect(installerAccess({ user, permission }, 51)).toBeFalse();
  }
  for (const permission of ["read", "triage", "none"])
    expect(installerAccess({ user, permission }, user.id)).toBeFalse();
  expect(
    installerAccess({ permission: "none", user: null }, user.id),
  ).toBeFalse();
  expect(installerAccess({ user }, user.id)).toBeTrue();
  await expect(
    githubRequest(async () =>
      installerAccess({ user: { id: user.id } }, user.id),
    ),
  ).rejects.toMatchObject({ code: "GITHUB_UNAVAILABLE" });
});

test("publishing requires an active grant for the right App and both independent write permissions", () => {
  const grant = {
    id: 22,
    app_id: 71,
    suspended_at: null,
    permissions: { contents: "write", pull_requests: "write" },
  };
  expect(installationCapability(grant, "71", 22)).toBe("ready");
  expect(installationCapability(grant, "71", 23)).toBe("revoked");
  expect(installationCapability(grant, "72", 22)).toBe("revoked");
  expect(
    installationCapability(
      { ...grant, suspended_at: new Date().toISOString() },
      "71",
      22,
    ),
  ).toBe("revoked");
  expect(
    installationCapability(
      { ...grant, permissions: { metadata: "read" } },
      "71",
      22,
    ),
  ).toBe("revoked");
  for (const name of ["contents", "pull_requests"]) {
    const permissions = { ...grant.permissions, [name]: "read" };
    expect(installationCapability({ ...grant, permissions }, "71", 22)).toBe(
      "read_only",
    );
  }
});

test("rate limits and outages preserve connection state until GitHub can verify access again", () => {
  const headers = new Headers();
  for (const status of [401, 429, 500, 502, 503, 504])
    expect(githubFailure(status, headers, "")).toBe("GITHUB_UNAVAILABLE");
  expect(
    githubFailure(403, headers, "You have exceeded a secondary rate limit"),
  ).toBe("GITHUB_UNAVAILABLE");
  expect(
    githubFailure(403, new Headers({ "X-RateLimit-Remaining": "0" }), ""),
  ).toBe("GITHUB_UNAVAILABLE");
  expect(githubFailure(403, new Headers({ "Retry-After": "60" }), "")).toBe(
    "GITHUB_UNAVAILABLE",
  );
  expect(
    githubFailure(403, headers, "Resource not accessible by integration"),
  ).toBe("GITHUB_ACCESS");
  expect(githubFailure(404, headers, "")).toBe("GITHUB_ACCESS");
  expect(githubFailure(301, headers, "")).toBe("GITHUB_CHANGED");
  expect(githubFailure(409, headers, "")).toBe("GITHUB_EMPTY");
});
