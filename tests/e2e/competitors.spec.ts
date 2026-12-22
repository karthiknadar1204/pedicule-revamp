import { execFileSync } from "node:child_process";
import { env } from "node:process";
import { URL, URLSearchParams } from "node:url";
import { expect, test } from "@playwright/test";
import { baseURL, startApi, withSession } from "./api.js";

const headers = { Origin: baseURL };
const named = (name: string) => (row: { name: string }) => row.name === name;
const price = {
  company: "Acme",
  plan: "Pro",
  attribute: "price",
  value: "USD 19/month",
};
const pro = (row: { company: string; plan: string }) =>
  row.company === "Acme" && row.plan === "Pro";

function seed(userId: string): {
  workspaceId: string;
  projectId: string;
  productId: string;
} {
  return JSON.parse(
    execFileSync(
      "bun",
      ["--no-env-file", "tests/report-data.ts", userId, "competitors"],
      {
        cwd: new URL("../../packages/db/", import.meta.url),
        encoding: "utf8",
        env: {
          PATH: env.PATH,
          DATABASE_URL: env.DATABASE_URL,
          DATABASE_URL_UNPOOLED: env.DATABASE_URL_UNPOOLED,
        },
      },
    ),
  );
}

test("competitors and dated claims use saved answers without changing the original comparison", async ({
  page,
  context,
  browser,
}) => {
  test.setTimeout(90000);
  const stop = await startApi("e2e-competitors");
  try {
    await withSession(context, async ({ user }) => {
      const { workspaceId, projectId, productId } = seed(user.id);
      const workspace = "/api/v1/workspaces/" + workspaceId;
      const api = workspace + "/projects/" + projectId;
      async function get(path: string) {
        const response = await page.request.get(path);
        await expect(response).toBeOK();
        return response.json();
      }
      const filters = new URLSearchParams({
        from: "2026-01-02",
        to: "2026-01-31",
        timeZone: "UTC",
        previousFrom: "2026-01-01",
        previousTo: "2026-01-01",
      });
      const { snapshotId } = await get(api + "/reports?" + filters);
      const endpoint = api + "/reports/" + snapshotId + "/competitors";
      const url =
        "/competitors?" +
        new URLSearchParams({
          workspace: workspaceId,
          project: projectId,
          snapshotId,
        });
      const current = () => get(endpoint + "?mode=current");
      const original = () => get(endpoint + "?mode=original");
      const post = async (path: string, data: object, status: number) => {
        const response = await page.request.post(endpoint + path, {
          data,
          headers,
        });
        expect(response.status(), await response.text()).toBe(status);
      };
      const link = (name: string) =>
        page.getByRole("link", { name, exact: true });
      const button = (name: string) =>
        page.getByRole("button", { name, exact: true });
      const initial = await original();
      const checks = await get(api + "/checks");
      const budgets = await get(api + "/budgets");
      const beacon = initial.candidates.find(named("Beacon"));
      expect(beacon).toMatchObject({ state: "pending", count: 2 });

      await test.step("Only project editors can change the comparison", async () => {
        const viewer = await browser.newContext({ baseURL });
        try {
          const path = endpoint + "?mode=original";
          expect((await viewer.request.get(path)).status()).toBe(401);
          await withSession(viewer, async ({ user: teammate }) => {
            expect((await viewer.request.get(path)).status()).toBe(404);
            const invite = await page.request.post(workspace + "/invitations", {
              headers,
              data: {
                email: teammate.email,
                role: "viewer",
                projectIds: [projectId],
              },
            });
            await expect(invite).toBeOK();
            await expect(
              await viewer.request.post("/api/v1/invitations/accept", {
                headers,
                data: await invite.json(),
              }),
            ).toBeOK();
            await expect(await viewer.request.get(path)).toBeOK();
            const denied = await viewer.request.post(endpoint + "/candidates", {
              headers,
              data: { action: "exclude", id: beacon.id },
            });
            expect(denied.status()).toBe(403);
          });
        } finally {
          await viewer.close();
        }
      });

      await test.step("15A. Accept a suggestion, recalculate and open the exact evidence for each outcome", async () => {
        await page.goto(url);
        await link("Discover").click();
        await button("Accept Beacon").click();
        await page
          .getByLabel("Domains", { exact: true })
          .fill("beacon.invalid");
        await button("Accept competitor").click();
        const loss = link("Beacon · Losses · 1");
        await expect(loss).toBeVisible();
        await post("/candidates", { action: "exclude", id: beacon.id }, 409);
        await link("Original set").click();
        await expect(link("Original set")).toHaveAttribute(
          "aria-current",
          "page",
        );
        await expect(loss).toHaveCount(0);
        await link("Recalculate").click();
        for (const label of [
          "All mentions · 2 of 7",
          "Co-mentions · 1",
          "Ranked · 1.0",
          "Top three · 1",
          "Owned citations · 1",
          "Citation only · 1",
        ])
          await expect(link("Beacon · " + label)).toBeVisible();
        await loss.click();
        const missed = link("What software can reconcile transactions?");
        await expect(missed).toBeVisible();
        await expect(link("Losses")).toContainText("Was 1");
        await link("Co-mentions").click();
        await expect(
          link("Which accounting tools suit freelancers?"),
        ).toBeVisible();
        await expect(missed).toHaveCount(0);
        await link("Citation only").click();
        const cited = link("How should I track expenses?");
        await expect(cited).toBeVisible();
        await cited.click();
        const heading = page.getByRole("heading", { name: "Original answer" });
        await expect(heading).toBeVisible();
        await expect(
          page.getByRole("article").filter({ has: heading }),
        ).toContainText("Orbit handles receipts.");
      });

      await test.step("15B. Group paraphrases by distinct answer, plan and market, and apply each fact on the evidence date", async () => {
        const claims = (await current()).claims;
        const acme = claims.find(pro);
        expect(acme).toMatchObject({ ...price, market: "India", productId });
        expect(claims).toContainEqual(
          expect.objectContaining({
            ...price,
            plan: "Basic",
            value: "USD 9/month",
          }),
        );
        expect(claims).toContainEqual(
          expect.objectContaining({
            ...price,
            company: "Beacon",
            value: "USD 21/month",
          }),
        );
        await page.goto(url + "&mode=current&tab=claims");
        const summary = page
          .locator("summary")
          .filter({ hasText: price.value });
        await expect(summary).toContainText("3 answers");
        await summary.click();
        await button("Review fact").click();
        const approved = {
          ...price,
          productId,
          market: "India",
          source: "https://reports.invalid/pricing",
          validFrom: "2026-01-01",
          validTo: "2026-01-20",
          independent: false,
          insteadOf: null,
        };
        for (const [name, value] of Object.entries({
          Value: price.value,
          "Source URL": approved.source,
          "Valid from": approved.validFrom,
          "Valid through": approved.validTo,
        }))
          await page.getByLabel(name, { exact: true }).fill(value);
        await button("Approve fact").click();
        await expect(summary).toContainText("Supported");
        const first = (await current()).facts[0];
        expect(first).toMatchObject({ ...approved, actorName: user.name });
        const revision = {
          ...approved,
          insteadOf: first.id,
          validFrom: "2026-01-10",
          value: "USD 29/month",
        };
        await post("/facts", revision, 200);
        await post("/facts", revision, 409);
        await post(
          "/facts",
          {
            ...approved,
            market: "Canada",
            validFrom: "2026-01-11",
            validTo: null,
          },
          200,
        );
        const updated = await current();
        expect(updated.claims.find(pro).evidence).toHaveLength(3);
        expect(updated.claims.find(pro).evidence).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ day: "2026-01-04", status: "supported" }),
            expect.objectContaining({
              day: "2026-01-15",
              status: "contradicted",
            }),
            expect.objectContaining({ day: "2026-01-25", status: "stale" }),
          ]),
        );
        expect(
          updated.claims.find((r: { plan: string }) => r.plan === "Basic")
            .evidence[0].status,
        ).toBe("unverified");
        const rival = {
          ...approved,
          company: "Beacon",
          source: "https://beacon.invalid/pricing",
        };
        await post("/facts", { ...rival, independent: true }, 400);
        await post("/facts", rival, 200);
        const rivalStatus = async () =>
          (await current()).claims.find(
            (r: { company: string }) => r.company === "Beacon",
          ).evidence[0].status;
        expect(await rivalStatus()).toBe("unverified");
        const old = (await current()).facts.find(
          (f: { company: string }) => f.company === "Beacon",
        );
        await post(
          "/facts",
          {
            ...rival,
            independent: true,
            source: "https://comparison.invalid/prices",
            insteadOf: old.id,
            validFrom: "2026-01-02",
          },
          200,
        );
        expect(await rivalStatus()).toBe("contradicted");
      });

      await test.step("15C. Undo an exclusion, remove a false alias, reject an unsupported excerpt and retain both reviews", async () => {
        const { id } = initial.candidates.find(named("Quartz"));
        const rivalId = initial.rivals.find(named("Orbit")).id;
        await post("/candidates", { action: "exclude", id }, 200);
        await post("/candidates", { action: "undo", id }, 200);
        await post("/candidates", { action: "merge", id, rivalId }, 200);
        const aliasMatch = async () =>
          (await current()).answers
            .find((r: { day: string }) => r.day === "2026-01-07")
            .results.find(named("Orbit")).mentioned;
        expect(await aliasMatch()).toBe(true);
        await post(
          "/candidates",
          { action: "removeAlias", alias: "Quartz", rivalId },
          200,
        );
        expect(await aliasMatch()).toBe(false);
        const report = await current();
        expect(report.candidates.find(named("Quartz")).history).toMatchObject([
          { action: "removeAlias", actorName: user.name },
          { action: "merge" },
          { action: "undo" },
          { action: "exclude" },
        ]);
        const claim = report.claims.find(pro);
        await post(
          "/claims",
          {
            ...price,
            answerId: claim.evidence[0].answerId,
            excerpt: "Acme Pro costs $800/month.",
            value: "USD 800/month",
          },
          400,
        );
        await page.goto(url + "&mode=current&tab=claims");
        await page.locator("summary").filter({ hasText: price.value }).click();
        const dispute = "Please confirm the effective date.";
        const resolution = "The January price list confirms the change.";
        for (const [action, reason] of [
          ["Dispute claim", dispute],
          ["Resolve dispute", resolution],
        ] as const) {
          await button(action).click();
          await page.getByLabel("Reason").fill(reason);
          await button("Save decision").click();
          await expect(page.getByText(reason, { exact: true })).toBeVisible();
        }
        await expect(page.getByText(dispute, { exact: true })).toBeVisible();
        expect((await current()).claims.find(pro).reviews).toMatchObject([
          { action: "resolve", reason: resolution, actorName: user.name },
          { action: "dispute", reason: dispute, actorName: user.name },
        ]);
      });
      expect((await original()).answers).toEqual(initial.answers);
      expect(await get(api + "/checks")).toEqual(checks);
      expect(await get(api + "/budgets")).toEqual(budgets);
    });
  } finally {
    await stop();
  }
});
