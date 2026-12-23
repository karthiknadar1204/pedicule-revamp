import { expect, test } from "bun:test";
import { nativePageRequest, nativePageState } from "./publication";

const sha = "a".repeat(40);

test("a page build targets one commit and only automation can be turned off", () => {
  const request = { sha, automatic: false, mode: "preview" } as const;
  expect(nativePageRequest.parse(request)).toEqual(request);
  expect(
    nativePageRequest.safeParse({ ...request, mode: "pull_request" }).success,
  ).toBe(true);
  for (const change of [
    { mode: "off" },
    { mode: "merge" },
    { sha: "main" },
    { sha: sha.slice(0, 7) },
    { repository: "other/site" },
    { automatic: "false" },
  ])
    expect(nativePageRequest.safeParse({ ...request, ...change }).success).toBe(
      false,
    );
  expect(
    nativePageRequest.safeParse({ sha, automatic: true, mode: "off" }).success,
  ).toBe(true);
});

test("page reports allow GitHub pull requests and reject foreign links", () => {
  const page = {
    sha,
    owner: false,
    mode: "off",
    repository: "dawn/site",
    publish: false,
  } as const;
  expect(nativePageState.parse(page)).toEqual(page);
  const pr = "https://github.com/dawn/site/pull/16";
  const report = { pr, setupPr: pr };
  expect(nativePageState.parse({ ...page, report }).report).toEqual(report);
  for (const url of [
    "https://github.com.example.org/dawn/site/pull/16",
    "https://github.com/dawn/site/settings",
    "javascript:alert(1)",
  ]) {
    for (const field of ["pr", "setupPr"])
      expect(
        nativePageState.safeParse({ ...page, report: { [field]: url } })
          .success,
      ).toBe(false);
  }
});
