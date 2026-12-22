import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { env } from "node:process";
import { URL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { baseURL, startApi, startWorker, withSession } from "./api.js";

function seed(...args: string[]) {
  return execFileSync(
    "bun",
    ["--no-env-file", "tests/report-data.ts", ...args],
    {
      cwd: new URL("../../packages/db/", import.meta.url),
      encoding: "utf8",
      env: {
        PATH: env.PATH,
        DATABASE_URL: env.DATABASE_URL,
        DATABASE_URL_UNPOOLED: env.DATABASE_URL_UNPOOLED,
      },
    },
  );
}

async function get(page: Page, path: string) {
  const response = await page.request.get(path);
  await expect(response).toBeOK();
  return response.json();
}

const day = (date: string, timeZone: string) => ({
  from: date,
  to: date,
  timeZone,
});
const first = day("2026-01-01", "UTC");
const empty = day("2026-01-05", "UTC");
const bulk = day("2026-03-08", "America/New_York");

test("visibility metrics keep the same evidence across filters, comparisons and daily rebuilds", async ({
  page,
  context,
}) => {
  test.setTimeout(90000);
  const revision = "e2e-" + randomUUID();
  const stop = await startApi(revision);
  try {
    await withSession(context, async ({ user }) => {
      const { workspaceId, projectId, otherId, topicId, productId, promptId } =
        JSON.parse(seed(user.id));
      const projects = "/api/v1/workspaces/" + workspaceId + "/projects/";
      const api = projects + projectId;
      const reports = api + "/reports";
      const dashboard = (id: string) =>
        `/dashboard?workspace=${workspaceId}&project=${id}&view=reports`;
      const report = (filters: Record<string, string>) =>
        get(page, reports + "?" + new URLSearchParams(filters));
      const evidence = (snapshotId: string, query: string) =>
        get(page, reports + "/" + snapshotId + "/evidence?" + query);
      const show = (snapshotId: string) =>
        page.goto(dashboard(projectId) + "&snapshotId=" + snapshotId);
      const direct = "/api/v1/projects/" + projectId + "/reports";
      const initial = await report(first);
      expect(
        await get(page, direct + "?" + new URLSearchParams(first)),
      ).toEqual(initial);
      const outsider = await context.browser()!.newContext({ baseURL });
      try {
        expect((await outsider.request.get(direct)).status()).toBe(401);
        await withSession(outsider, async () => {
          for (const endpoint of [
            direct,
            reports,
            reports + "/" + initial.snapshotId + "/evidence",
          ])
            expect((await outsider.request.get(endpoint)).status()).toBe(404);
        });
      } finally {
        await outsider.close();
      }
      const { snapshotId, metrics } = initial;
      await test.step("Collection, visibility, ranking and citations have distinct denominators", async () => {
        expect(initial).toMatchObject({
          projectId,
          workspaceId,
          filters: { ...first, cohort: "discovery", version: "1" },
          rivals: ["Orbit"],
          analysisVersions: [1],
          excluded: { failed: 1, no_overview: 2 },
          channels: [{ channel: "app", metrics }],
        });
        expect(metrics).toMatchObject({
          scheduled: 13,
          eligible: 10,
          prose: 1,
          judgedTone: 3,
        });
        for (const [metric, numerator, denominator] of [
          ["collection", 12, 13],
          ["overview", 10, 12],
          ["mentionRate", 3, 10],
          ["shareOfVoice", 6, 25],
          ["judgmentCoverage", 3, 3],
          ["recommendationAmongMentions", 2, 3],
          ["recommendationAmongAnswers", 2, 10],
          ["positive", 2, 3],
          ["negative", 1, 3],
          ["neutral", 0, 3],
          ["mixed", 0, 3],
          ["citationCoverage", 8, 10],
          ["ownedPage", 2, 8],
          ["exactPage", 1, 8],
          ["averageRank", 6, 2],
          ["topThree", 1, 2],
        ] as const) {
          expect(metrics[metric], metric).toMatchObject({
            numerator,
            denominator,
          });
          expect(metrics[metric].value, metric).toBeCloseTo(
            numerator / denominator,
            10,
          );
          const result = await evidence(snapshotId, "metric=" + metric);
          expect(result.total).toBe(
            metric === "shareOfVoice" ? 10 : denominator,
          );
        }
        const [low, high] = metrics.mentionRate.interval;
        expect(low).toBeLessThan(0.3);
        expect(high).toBeGreaterThan(0.3);
        const { rows } = await evidence(snapshotId, "metric=mentionRate");
        expect(
          rows.map((r: { observationId: string }) => r.observationId).sort(),
        ).toEqual([...initial.eligibleIds].sort());
        const hit = rows.find((r: { exact: boolean }) => r.exact);
        expect(hit).toMatchObject({
          mentions: 2,
          rank: 2,
          owned: true,
          analysisRevision: 1,
        });
        const detail = await get(page, api + "/checks/" + hit.checkId);
        expect(detail).toMatchObject({
          observationId: hit.observationId,
          answer: { id: hit.answerId },
        });
        const history = await get(
          page,
          api + "/answers/" + hit.answerId + "/analysis",
        );
        expect(history.versions[0].revision).toBe(hit.analysisRevision);
        const topic = await report(day("2026-01-02", "UTC"));
        expect(topic.metrics.topicScore).toMatchObject({
          numerator: 1.4,
          denominator: 2,
          value: 0.7,
        });
        expect(topic.metrics.mentionRate).toMatchObject({
          numerator: 10,
          denominator: 12,
          value: 10 / 12,
        });
        expect(topic.metrics.mentionRate.interval).toBeNull();
      });

      await test.step("Snapshots support drill-down and distinguish partial, zero and missing data", async () => {
        await show(snapshotId);
        await expect(
          page.getByRole("heading", { name: "Reports", exact: true }),
        ).toBeVisible();
        await expect(page.getByText(/Partial coverage/).first()).toBeVisible();
        const mentions = page.getByRole("link", {
          name: "Brand mention rate evidence",
        });
        await expect(mentions).toContainText("30%");
        await mentions.click();
        await expect(
          page.getByRole("heading", { name: "Brand mention rate evidence" }),
        ).toBeVisible();
        expect(new URL(page.url()).searchParams.get("snapshotId")).toBe(
          snapshotId,
        );
        await expect(
          page
            .getByRole("link", {
              name: "Which accounting tools suit freelancers?",
            })
            .first(),
        ).toBeVisible();
        const zero = await report(day("2026-01-03", "UTC"));
        expect(zero.metrics.mentionRate.value).toBe(0);
        await show(zero.snapshotId);
        await expect(mentions).toContainText("0%");
        const none = await report(empty);
        expect(none.metrics.mentionRate.value).toBeNull();
        await show(none.snapshotId);
        await expect(page.getByText(/No eligible data/).first()).toBeVisible();
        const other = projects + otherId + "/reports";
        for (const url of [
          other + "?snapshotId=" + snapshotId,
          other + "/" + snapshotId + "/evidence",
        ])
          expect((await page.request.get(url)).status()).toBe(404);
        for (const input of [
          "version=2",
          "from=2026-01-01",
          "cohort=bad",
          "timeZone=invalid",
          "snapshotId=" + snapshotId + "&channel=api",
        ])
          expect((await page.request.get(reports + "?" + input)).status()).toBe(
            400,
          );
      });

      await test.step("The retained GitHub answer credits one page despite two citations", async () => {
        const other = projects + otherId;
        const params = new URLSearchParams({
          ...day("2026-12-22", "UTC"),
          cohort: "comparison",
          channel: "api",
          target: "nano-search",
        });
        const saved = await get(page, other + "/reports?" + params);
        expect(saved.metrics).toMatchObject({
          scheduled: 1,
          eligible: 1,
          mentionRate: { numerator: 1, denominator: 1 },
          citationCoverage: { numerator: 1, denominator: 1 },
          ownedPage: { numerator: 1, denominator: 1 },
          exactPage: { numerator: 1, denominator: 1 },
        });
        const { rows } = await get(
          page,
          other + "/reports/" + saved.snapshotId + "/evidence?metric=ownedPage",
        );
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          company: "GitHub Pages",
          mentions: 4,
          supplier: "openai",
          model: "gpt-5.4-nano-2026-03-17",
          search: true,
          rank: null,
        });
        const item = await get(page, other + "/checks/" + rows[0].checkId);
        expect(item.answer.citations).toHaveLength(2);
        expect(item.answer.searches[0].urls).toHaveLength(12);
        expect(item.answer.text).toContain(
          "GitHub Pages is a static site hosting service",
        );
        const history = await get(
          page,
          other + "/answers/" + rows[0].answerId + "/analysis",
        );
        expect(
          history.versions[0].sources.filter(
            (link: { firstCitation: boolean }) => link.firstCitation,
          ),
        ).toHaveLength(1);
        await page.goto(dashboard(otherId) + "&snapshotId=" + saved.snapshotId);
        await page
          .getByRole("link", { name: "Owned-page rate evidence" })
          .click();
        await page
          .getByRole("link", { name: rows[0].question, exact: true })
          .click();
        await expect(page.getByLabel("Analysis version")).toHaveValue("1");
        await expect(page.getByText(/1 cited page/)).toBeVisible();
        expect(new URL(page.url()).searchParams.get("check")).toBe(
          rows[0].checkId,
        );
        await expect(
          await page.request.post(other + "/reports/rebuild", {
            headers: { Origin: baseURL },
            data: day("2026-12-22", "UTC"),
          }),
        ).toBeOK();
        const { profile } = await get(page, other + "/site-profile");
        await expect(
          await page.request.patch(other + "/site-profile", {
            headers: { Origin: baseURL },
            data: {
              ...profile,
              exclusions: ["https://www.docs.github.com/en/pages/"],
            },
          }),
        ).toBeOK();
        const answer = other + "/answers/" + rows[0].answerId;
        await expect(
          await page.request.post(answer + "/reanalyze", {
            headers: { Origin: baseURL },
            data: { scope: "answer", requestKey: randomUUID() },
          }),
        ).toBeOK();
        await get(page, "/api/health/ready");
        const stopWorker = await startWorker(revision);
        try {
          await expect
            .poll(
              async () =>
                (await get(page, answer + "/analysis")).versions[0].revision,
            )
            .toBe(2);
        } finally {
          await stopWorker();
        }
        const updated = await get(page, other + "/reports?" + params);
        expect(updated.snapshotId).not.toBe(saved.snapshotId);
        expect(updated.analysisVersions).toEqual([2]);
        expect(updated.metrics.ownedPage.value).toBe(0);
        expect(updated.metrics.exactPage.value).toBe(0);
        expect(
          await get(page, other + "/reports?snapshotId=" + saved.snapshotId),
        ).toEqual(saved);
        await page.reload();
        await expect(page.getByLabel("Analysis version")).toHaveValue("1");
      });
      await test.step("A supplier change, a new rival and branded questions stay outside the matched trend", async () => {
        const prior = day("2026-01-03", "UTC");
        const current = day("2026-01-04", "UTC");
        const old = await report({ ...prior, to: current.to });
        expect(old.metrics.scheduled).toBe(3);
        seed(user.id, workspaceId, projectId);
        const comparison = await report({
          ...current,
          previousFrom: prior.from,
          previousTo: prior.to,
        });
        expect(comparison.metrics.scheduled).toBe(3);
        expect(comparison.excludedCohort).toBe(1);
        expect(comparison.trend).toMatchObject({
          previous: 0,
          current: 1,
          changePoints: 100,
          matchedQuestions: 1,
          previousCount: 1,
          currentCount: 1,
          excludedPrevious: 2,
          excludedCurrent: 2,
          insufficient: true,
          interval: null,
          reasons: { supplier: 2, rivals: 2 },
        });
        expect(
          (await report({ ...current, cohort: "all" })).metrics.scheduled,
        ).toBe(4);
        expect(
          (await report({ ...current, cohort: "branded" })).metrics.scheduled,
        ).toBe(1);
        expect(
          (await report({ ...current, cohort: "comparison" })).metrics
            .scheduled,
        ).toBe(0);
        expect(await report({ snapshotId: old.snapshotId })).toEqual(old);
        expect(await report({ snapshotId })).toEqual(initial);
        expect(
          (await evidence(old.snapshotId, "metric=collection")).total,
        ).toBe(3);
        expect(
          (
            await evidence(
              comparison.snapshotId,
              "period=previous&metric=collection",
            )
          ).total,
        ).toBe(3);
      });

      await test.step("Rebuilding twice preserves raw results over a daylight saving boundary and more than 1,000 observations", async () => {
        const dimensions = {
          productId,
          topicId,
          promptId,
          journey: "decision",
          track: "monitoring",
          targetUrl: "https://reports.invalid/accounting",
          market: "India",
          language: "en",
          channel: "app",
          assistant: "Google AI Overviews",
          target: "google-overview",
          supplier: "dataforseo",
          login: "signed-out",
          version: "1",
          cohort: "discovery",
        };
        for (const [period, filters, total] of [
          [first, dimensions, 13],
          [first, { channel: "api" }, 0],
          [empty, {}, 0],
          [bulk, dimensions, 1003],
          [day(bulk.from, "UTC"), {}, 1002],
        ] as const) {
          const params = { ...period, ...filters };
          const raw = await report({ ...params, source: "raw" });
          expect(raw.metrics.scheduled).toBe(total);
          for (let pass = 0; pass < 2; pass++) {
            const result = await page.request.post(reports + "/rebuild", {
              headers: { Origin: baseURL },
              data: period,
            });
            await expect(result).toBeOK();
            const summary = await report({ ...params, source: "daily" });
            expect(summary).toEqual({
              ...raw,
              snapshotId: summary.snapshotId,
              createdAt: summary.createdAt,
            });
          }
          if (total <= 1000) continue;
          expect(new Set(raw.eligibleIds).size).toBe(total);
          const page2 = await evidence(
            raw.snapshotId,
            "metric=mentionRate&limit=50&offset=1000",
          );
          expect(page2).toMatchObject({ offset: 1000, total });
          expect(page2.rows).toHaveLength(total - 1000);
          for (const row of page2.rows) {
            expect(row.day).toBe(period.from);
            expect(raw.eligibleIds).toContain(row.observationId);
          }
        }
        const misses = {
          productId: otherId,
          topicId: otherId,
          promptId: otherId,
          journey: "retention",
          track: "experiment",
          targetUrl: "https://reports.invalid/other",
          market: "Canada",
          language: "fr",
          channel: "api",
          assistant: "ChatGPT",
          target: "nano-search",
          supplier: "google",
          login: "api-key",
          cohort: "branded",
        };
        for (const [key, value] of Object.entries(misses)) {
          for (const source of ["raw", "daily"]) {
            const result = await report({ ...first, source, [key]: value });
            expect(result.metrics.scheduled, source + " " + key).toBe(0);
          }
        }
      });
    });
  } finally {
    await stop();
  }
});
