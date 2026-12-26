import { randomUUID } from "node:crypto";
import { readMigrationConfig } from "@repo/config";
import { resourceId } from "@repo/contracts";
import { and, eq, sql } from "drizzle-orm";
import { openDatabase } from "../src";
import { defaultWriter } from "../src/article-input";
import {
  articleRuns,
  challenges,
  contentIdeas,
  siteProfiles,
} from "../src/schema";
import { required, type Tx } from "../src/tenant";

const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
if (
  !["localhost", "127.0.0.1"].includes(new URL(DATABASE_URL_UNPOOLED).hostname)
)
  throw new Error("Content fixtures require local PostgreSQL");

const db = openDatabase({
  DATABASE_URL: DATABASE_URL_UNPOOLED,
  DATABASE_POOL_MAX: 1,
});
const workspaceId = resourceId.parse(process.argv[2]);
const projectId = resourceId.parse(process.argv[3]);
const scope = { workspaceId, projectId };

try {
  const rows = await db.db.transaction(async (tx) => {
    const profile = required(
      (
        await tx
          .select()
          .from(siteProfiles)
          .where(
            and(
              eq(siteProfiles.workspaceId, workspaceId),
              eq(siteProfiles.projectId, projectId),
            ),
          )
      )[0],
    );
    await tx.insert(challenges).values({
      ...scope,
      hostname: profile.hostname,
      method: "dns",
      value: randomUUID(),
      verifiedAt: new Date(),
    });
    if (process.argv[4] === "empty") return [];
    if (["articles", "editorial"].includes(process.argv[4] ?? ""))
      return savedArticles(tx, profile, required(process.argv[5]));
    const fields = { ...scope, site: profile.url };
    return tx
      .insert(contentIdeas)
      .values([
        {
          ...fields,
          keyword: "monthly bank reconciliation",
          title: "How to reconcile a bank statement",
          source: "discovery",
          status: process.argv[4] === "scheduled" ? "scheduled" : "approved",
          startedAt: process.argv[4] === "scheduled" ? new Date() : null,
          volume: 280,
          difficulty: 0,
          fit: 0.92,
          position: 1,
        },
        {
          ...fields,
          keyword: "vendor payment workflows",
          title: "Track supplier payments",
          source: "owner",
          status: "approved",
          position: 2,
        },
        {
          ...fields,
          keyword: "employee expense report",
          title: "Prepare an expense report",
          source: "agent",
          status: "pending",
        },
        {
          ...fields,
          keyword: "client invoice reminders",
          title: "Send invoice reminders",
          source: "search",
          status: "parked",
          reason: "Saved for a later date",
        },
        {
          ...fields,
          keyword: "archived accounts",
          title: "Archive old accounts",
          source: "discovery",
          status: "rejected",
          reason: "No audience fit",
        },
      ])
      .returning({
        id: contentIdeas.id,
        title: contentIdeas.title,
        status: contentIdeas.status,
      });
  });
  console.log(JSON.stringify(rows));
} finally {
  await db.close();
}

async function savedArticles(
  tx: Tx,
  profile: typeof siteProfiles.$inferSelect,
  requesterId: string,
) {
  const heading = "Match payments to the ledger";
  const title = "Reconciling supplier invoices";
  const keyword = "invoice reconciliation";
  const reason = "No supporting pages could be read.";
  const url = "https://accounts.example.org/guide";
  const run = async (topic: string, status: "review" | "parked") => {
    const ideaId = randomUUID();
    await tx.insert(contentIdeas).values({
      ...scope,
      site: profile.url,
      id: ideaId,
      title: topic,
      keyword: topic,
      source: "owner",
      status,
    });
    return {
      ...scope,
      id: randomUUID(),
      ideaId,
      requesterId,
      context: {
        settings: defaultWriter,
        authorization: randomUUID(),
        check: null,
        previous: "approved" as const,
        earliest: null,
      },
      input: sql`jsonb_build_object('keyword',${topic}::text,'profile',jsonb_build_object('url',${profile.url}::text,'domain',${profile.hostname}::text),'pages','[]'::jsonb,'history','{"pages":[]}'::jsonb,'internalLinks',true,'market','{"language":"en","country":"US"}'::jsonb)`,
      memo: {},
    };
  };
  const ready = await run(keyword, "review");
  const editorial = process.argv[4] === "editorial";
  const parkedTitle = editorial ? "Vendor reminders" : "vendor reminders";
  const parked = await run(parkedTitle, editorial ? "review" : "parked");
  await tx.insert(articleRuns).values([
    {
      ...ready,
      stage: "write",
      status: "completed",
      step: "Ready for review",
      plan: {
        mode: "new",
        targetUrl: null,
        title,
        slug: "supplier-invoices",
        description: "Verify supplier invoices against payments.",
        introduction: "Start with a bank statement.",
        targetWords: 900,
        reader: "Accounts payable teams",
        angle: "Find missing references",
        intent: ["Reconciliation"],
        archetype: "reference",
        sections: [
          {
            heading,
            outcome: "Check each transfer",
            format: "prose",
            factIds: ["f1"],
          },
        ],
        gain: { type: "decision_rule", where: heading, backedBy: ["f1"] },
        layout: { summary: false, table: false, faq: false },
        reviews: [],
        faq: [],
      },
      evidence: {
        keyword,
        grounding: "serp",
        intent: "informational",
        medianWords: 900,
        retrievedAt: new Date().toISOString(),
        site: {
          name: profile.company,
          url: profile.url,
          about: profile.description,
          tone: "",
          ownerFacts: [],
          rivals: [],
          pages: [],
          queries: [],
          alreadyRanks: null,
        },
        sources: [
          {
            n: 1,
            url,
            title: "Payment matching",
            host: new URL(url).hostname,
            date: null,
            wordCount: 900,
            type: "guide",
            headings: [],
            shingles: [],
          },
        ],
        facts: [
          {
            id: "f1",
            url,
            claim: "Check the reference",
            quote: "Use the payment reference to find the invoice.",
            kind: "step",
            support: 1,
            date: null,
          },
        ],
        peopleAlsoAsk: [],
        relatedSearches: [],
        coverage: [],
        organic: [],
        unread: [],
      },
      draft: {
        markdown: `# ${title}

## ${heading}

Compare the [payment reference](${url}) with each invoice.`,
        citations: [
          {
            section: heading,
            title: "Payment matching",
            url,
            factIds: ["f1"],
            internal: false,
          },
        ],
        faq: [],
        faqHeading: null,
        cover: null,
        figures: [],
        warnings: [],
      },
    },
    {
      ...parked,
      stage: "research",
      status: "parked",
      step: "Search results",
      reason,
    },
  ]);
  if (editorial) {
    const [existing] = await tx
      .select()
      .from(articleRuns)
      .where(eq(articleRuns.id, ready.id));
    const plan = required(existing?.plan);
    const draft = required(existing?.draft);
    for (const row of [ready, parked]) {
      const blocked = row.id === parked.id;
      const heading = blocked ? parkedTitle : title;
      const markdown = draft.markdown.replace(title, heading);
      const at = new Date().toISOString();
      const revision = {
        title: heading,
        description: plan.description,
        at,
        faq: draft.faq,
      };
      const body =
        markdown +
        "\n\n| Reference | Result |\n| --- | --- |\n| Invoice | Match |\n";
      const question = "Compare the payment reference with each invoice.";
      await tx
        .update(articleRuns)
        .set({
          plan: { ...plan, title: heading },
          draft: { ...draft, markdown: body.trim() },
          evidence: required(existing?.evidence),
          editorial: {
            state: blocked ? "blocked" : "ready",
            decisions: [],
            revisions: [
              {
                ...revision,
                revision: 1,
                origin: "writer",
                markdown,
                report: null,
              },
              {
                ...revision,
                revision: 2,
                origin: "edit",
                markdown: body.trim(),
                report: {
                  at,
                  score: blocked ? 78 : 100,
                  issues: blocked
                    ? [
                        {
                          code: "citation",
                          message: "The source does not support this claim.",
                          passage: question,
                          severity: "block",
                          factIds: ["f1"],
                        },
                      ]
                    : [],
                  claims: [
                    {
                      text: question,
                      reason: blocked
                        ? "The reference is unrelated."
                        : "The payment reference identifies the invoice.",
                      confidence: 0.95,
                      verdict: blocked ? "contradicted" : "supported",
                      factIds: ["f1"],
                    },
                  ],
                  scores: { specificity: 1 },
                  fixes: [],
                },
              },
            ],
          },
          reason: null,
          stage: "verify",
          status: "completed",
          step: blocked ? "Needs revision" : "Ready for review",
        })
        .where(eq(articleRuns.id, row.id));
    }
  }
  return [
    { id: ready.id, title },
    { id: parked.id, title: parkedTitle, reason },
  ];
}
