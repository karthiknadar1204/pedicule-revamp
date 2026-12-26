import { execFileSync } from "node:child_process";
import { env } from "node:process";
import { URL, URLSearchParams } from "node:url";
import { expect, test } from "@playwright/test";
import { baseURL, connectOpenAI, startApi, withSession } from "./api.js";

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
      const usage = (await get(api + "/providers")).usage;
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
        const voice = page
          .getByRole("table", { name: /Share of voice by company/ })
          .filter({ hasText: "Beacon" })
          .first();
        await expect(voice).toContainText("Avg. prominence");
        await expect(voice).toContainText("Your brand");
        await post("/candidates", { action: "exclude", id: beacon.id }, 409);
        const roster = async () => (await current()).answers[0].results;
        const tracked = expect.objectContaining({ name: "Beacon" });
        expect(await roster()).toContainEqual(tracked);
        await post("/candidates", { action: "undo", id: beacon.id }, 200);
        expect(await roster()).not.toContainEqual(tracked);
        await post(
          "/candidates",
          {
            action: "accept",
            id: beacon.id,
            domains: ["beacon.invalid"],
          },
          200,
        );
        expect(await roster()).toContainEqual(tracked);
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
        const heading = page.getByRole("heading", { name: "Original answer" });
        const answer = page.getByRole("article").filter({ has: heading });
        const expenses = link("How should I track expenses?");
        await page
          .locator("summary")
          .filter({ hasText: "Previous period" })
          .click();
        await expenses.click();
        await expect(answer).toContainText("**Beacon** supports payroll.");
        await expect(answer.locator("mark")).toHaveText("Beacon");
        await link("Back to competitors").click();
        await expect(link("Losses")).toHaveAttribute("aria-current", "page");
        await expect(expenses).toBeVisible();
        await link("Co-mentions").click();
        await expect(
          link("Which accounting tools suit freelancers?"),
        ).toBeVisible();
        await expect(missed).toHaveCount(0);
        await link("Citation only").click();
        await expenses.click();
        await expect(answer).toContainText("Orbit handles receipts.");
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
        const { answerId, excerpt } = claim.evidence[0];
        await post(
          "/claims",
          { ...price, answerId, excerpt, plan: "Basic" },
          400,
        );
        await post(
          "/claims",
          {
            ...price,
            answerId,
            excerpt: "Acme Pro costs $800/month.",
            value: "USD 800/month",
          },
          400,
        );
        await page.goto(url + "&mode=current&tab=claims");
        const receipt = report.answers.find(
          (r: { day: string }) => r.day === "2026-01-06",
        );
        await button("Record excerpt").click();
        const dialog = page.getByRole("dialog");
        const field = (name: string) =>
          dialog.getByLabel(name, { exact: true });
        await dialog
          .getByRole("combobox", { name: "Answer" })
          .selectOption(receipt.answerId);
        await expect(
          dialog.getByRole("textbox", {
            name: "Select text in the saved answer",
            exact: true,
          }),
        ).toHaveValue("Orbit handles receipts.");
        await field("Exact excerpt").fill("Orbit handles receipts.");
        await dialog
          .getByRole("combobox", { name: "Company" })
          .selectOption("Orbit");
        await field("Attribute").fill("handles");
        await field("Value").fill("receipts");
        await button("Save excerpt").click();
        await expect(
          page.getByText("Orbit · handles", { exact: true }),
        ).toBeVisible();
        const manual = (await current()).claims.find(
          (c: { company: string }) => c.company === "Orbit",
        );
        expect(manual.evidence).toMatchObject([
          {
            answerId: receipt.answerId,
            excerpt: "Orbit handles receipts.",
            day: receipt.day,
          },
        ]);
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
          if (reason === dispute)
            await post(
              "/reviews",
              { action: "dispute", claimId: claim.id, reason },
              409,
            );
        }
        await expect(page.getByText(dispute, { exact: true })).toBeVisible();
        expect((await current()).claims.find(pro).reviews).toMatchObject([
          { action: "resolve", reason: resolution, actorName: user.name },
          { action: "dispute", reason: dispute, actorName: user.name },
        ]);
      });
      expect((await original()).answers).toEqual(initial.answers);
      expect(await get(api + "/checks")).toEqual(checks);
      expect((await get(api + "/providers")).usage).toEqual(usage);
    });
  } finally {
    await stop();
  }
});

test("project keys enable saved assessments and owners can stop automatic assessment", async ({
  page,
  context,
}) => {
  const stop = await startApi("e2e-automatic-assessments");
  try {
    await withSession(context, async ({ user }) => {
      const { workspaceId, projectId } = seed(user.id);
      const api =
        "/api/v1/workspaces/" +
        workspaceId +
        "/projects/" +
        projectId +
        "/assessments";
      const overview = async () => {
        const response = await page.request.get(api);
        await expect(response).toBeOK();
        return response.json();
      };
      await connectOpenAI(page.request, api.replace("/assessments", ""), false);
      const initial = await overview();
      expect(initial.approvals).toEqual([]);
      expect(initial.options).toContainEqual(
        expect.objectContaining({ funding: "customer", eligible: 5 }),
      );
      await page.goto(
        "/dashboard?workspace=" +
          workspaceId +
          "&project=" +
          projectId +
          "&view=checks",
      );
      const card = page.getByRole("region", {
        name: "Sentiment and recommendations",
      });
      const dialog = page.getByRole("dialog");
      await card.getByRole("button", { name: "Assess saved answers" }).click();
      await expect(
        dialog.getByText("$0.014595", { exact: true }),
      ).toBeVisible();
      await expect(
        dialog.getByRole("button", { name: "Start assessment" }),
      ).toBeEnabled();
      await dialog.getByRole("button", { name: "Cancel" }).click();
      expect((await overview()).approvals).toEqual([]);
      await card.getByRole("button", { name: "Set up automation" }).click();
      const cap = dialog.getByRole("spinbutton");
      await cap.fill("1001");
      await expect(
        dialog.getByRole("button", { name: "Enable automatic assessment" }),
      ).toBeDisabled();
      await cap.fill("3");
      await expect(dialog.getByRole("checkbox")).toHaveCount(0);
      await dialog
        .getByRole("button", { name: "Enable automatic assessment" })
        .click();
      const cancel = card.getByRole("button", { name: "Stop", exact: true });
      await expect(cancel).toBeVisible();
      expect((await overview()).approvals).toMatchObject([
        {
          mode: "future",
          quantity: 3,
          maximumMicros: 8757,
          stopped: false,
          spentMicros: 0,
        },
      ]);
      await cancel.click();
      await expect(card.getByText("Stopped", { exact: true })).toBeVisible();
      expect((await overview()).approvals).toMatchObject([
        { stopped: true, pending: 0 },
      ]);
    });
  } finally {
    await stop();
  }
});
