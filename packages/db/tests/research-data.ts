import { randomUUID } from "node:crypto";
import { readMigrationConfig } from "@repo/config";
import { resourceId, type ResearchCandidate } from "@repo/contracts";
import { and, eq } from "drizzle-orm";
import { openDatabase } from "../src";
import { required } from "../src/tenant";
import { prioritize } from "../src/research-signals";
import type { ResearchInput } from "../src/research-input";
import { researchRuns } from "../src/research-schema";

const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
if (
  !["127.0.0.1", "localhost"].includes(new URL(DATABASE_URL_UNPOOLED).hostname)
)
  throw new Error("Research fixtures require local PostgreSQL");
const owner = openDatabase({
  DATABASE_URL: DATABASE_URL_UNPOOLED,
  DATABASE_POOL_MAX: 1,
});
const scope = {
  requesterId: required(process.argv[2]),
  workspaceId: resourceId.parse(process.argv[3]),
  projectId: resourceId.parse(process.argv[4]),
};
const run = process.argv[5];
const saved = {
  keyword: "invoice reconciliation",
  source: "discovery",
  status: "approved",
  reason: "Buyer fit and difficulty support this guide.",
  volume: 480,
  difficulty: 0,
  impressions: null,
  days: null,
  position: null,
  fit: 0.91,
  evergreen: 0.8,
  competitor: 0.1,
  intent: "informational",
  cluster: "Invoices",
  shortlist: 1,
  rank: 1,
  worth: 0.84,
  priority: null,
  competition: {
    aiOverview: true,
    forums: 1,
    outdated: 0,
    results: [
      { title: "Invoice guide", url: "https://example.org/invoices" },
      { title: "Unavailable source", url: "file:///etc" },
    ],
  },
  signals: [],
} satisfies ResearchCandidate;
const promoted = "reconcile transactions";
const snapshot = randomUUID();

try {
  await owner.db.transaction(async (tx) => {
    if (!run || run === "archive") {
      const now = Date.now();
      const id = randomUUID(),
        prior = randomUUID();
      const input: ResearchInput = {
        authorization: randomUUID(),
        market: { country: "IN", language: "en" },
        projectCreated: new Date(now - 172800000).toISOString(),
        profile: {
          name: "Acme",
          url: "https://reports.invalid/",
          domain: "reports.invalid",
          about: "Accounting software",
          details: "Books for freelancers",
          categories: ["Accounting"],
          tags: ["Invoices"],
          market: "IN",
          language: "en",
          blockedTopics: [],
        },
        history: {
          pages: [],
          topics: [],
          approved: [],
          tracked: [],
          rejected: [],
          search: [],
        },
        recent: [],
        open: [],
        pillar: null,
        stats: { approved: 0, total: 0, fromSearch: 0 },
        articlesPerWeek: 1,
        dead: [],
        backoff: { recent_added: [], research_backoff_until: null },
        indexedCount: 0,
      };
      await tx.insert(researchRuns).values([
        ...Array.from({ length: run === "archive" ? 9 : 1 }, (_, i) => {
          const skipped = randomUUID();
          const at = now - 86400000 - i * 3600000;
          return {
            ...scope,
            id: skipped,
            input,
            request: {
              id: skipped,
              scheduled: true,
              policy: "default" as const,
              shadow: false,
              ignoreDead: false,
            },
            createdAt: new Date(at),
            finishedAt: new Date(at + 100000),
            status: "skipped" as const,
            reason: "Existing ideas meet the inventory target.",
          };
        }),
        {
          ...scope,
          id: prior,
          input,
          request: {
            id: prior,
            scheduled: false,
            policy: "default",
            shadow: false,
            ignoreDead: false,
          },
          status: "completed",
          createdAt: new Date(now - 172800000),
          finishedAt: new Date(now - 172700000),
          result: {
            engine: null,
            searchDays: 28,
            searchRoom: 1,
            measured: 0,
            passed: 0,
            shortlist: [],
            deadSeeds: [],
            candidates: [
              {
                ...saved,
                keyword: "small business payroll",
                source: "search",
                impressions: 117,
                days: 7,
                position: 11.4,
                volume: null,
                difficulty: null,
                cluster: null,
                rank: null,
                priority: null,
                competition: null,
                shortlist: null,
                worth: null,
              },
            ],
          },
        },
        {
          ...scope,
          id,
          input,
          createdAt: new Date(now),
          request: {
            id,
            scheduled: false,
            policy: "v2",
            shadow: true,
            ignoreDead: true,
          },
          nextAt: new Date(now + 3600000),
          status: "running",
          step: "Reading search results",
        },
      ]);
      console.log(JSON.stringify({ id, prior }));
      return;
    }
    const [completed] = await tx
      .update(researchRuns)
      .set({
        finishedAt: new Date(),
        status: "completed",
        nextAt: null,
        step: null,
        checkpoints: {
          measure: {
            ids: [snapshot],
            reused: [],
            receipts: [
              {
                key: "Snapshot",
                provider: "DataForSEO",
                id: snapshot,
                status: "complete",
                cached: false,
                costMicros: 2500,
              },
              {
                key: "Difficulty",
                provider: "DataForSEO",
                id: randomUUID(),
                status: "complete",
                cached: true,
                costMicros: 0,
              },
              {
                key: "Qualification",
                provider: "OpenAI",
                id: randomUUID(),
                status: "complete",
                cached: false,
                costMicros: null,
              },
            ],
          },
        },
        result: {
          engine: null,
          searchDays: 0,
          searchRoom: 0,
          measured: 2,
          passed: 2,
          shortlist: [saved.keyword],
          deadSeeds: ["expense ledger"],
          candidates: await prioritize(tx, scope, [
            saved,
            {
              ...saved,
              keyword: promoted,
              volume: 90,
              difficulty: 18,
              rank: 2,
              priority: null,
              competition: null,
              shortlist: null,
              worth: null,
              cluster: "Accounting",
            },
            {
              ...saved,
              keyword: "tax preparation",
              status: "deferred",
              fit: null,
              evergreen: null,
              competitor: null,
              reason: "The model deferred this decision.",
              cluster: null,
              shortlist: null,
              rank: null,
              priority: null,
              competition: null,
              worth: null,
            },
          ]),
        },
      })
      .where(
        and(
          eq(researchRuns.id, resourceId.parse(run)),
          eq(researchRuns.workspaceId, scope.workspaceId),
          eq(researchRuns.projectId, scope.projectId),
          eq(researchRuns.requesterId, scope.requesterId),
          eq(researchRuns.status, "running"),
        ),
      )
      .returning({ id: researchRuns.id });
    console.log(
      JSON.stringify({
        id: required(completed).id,
        promoted,
        keyword: saved.keyword,
        snapshot,
      }),
    );
  });
} finally {
  await owner.close();
}
