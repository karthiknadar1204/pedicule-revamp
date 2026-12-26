import { randomUUID } from "node:crypto";
import { readMigrationConfig } from "@repo/config";
import {
  resourceId,
  type KeywordInput,
  type KeywordResponse,
} from "@repo/contracts";
import { openDatabase } from "../src";
import { fingerprint } from "../src/keyword-rules";
import { keywordTasks } from "../src/keyword-schema";
import { required } from "../src/tenant";

const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
if (
  !["localhost", "127.0.0.1"].includes(new URL(DATABASE_URL_UNPOOLED).hostname)
)
  throw new Error("Keyword fixtures require local PostgreSQL");
const owner = openDatabase({
  DATABASE_URL: DATABASE_URL_UNPOOLED,
  DATABASE_POOL_MAX: 1,
});
const scope = {
  requesterId: required(process.argv[2]),
  workspaceId: resourceId.parse(process.argv[3]),
  projectId: resourceId.parse(process.argv[4]),
  connectionId: resourceId.parse(process.argv[5]),
  version: 1,
};
const domain = "reports.invalid";
const keywords = [
  "accounting software",
  "budget tools",
  "business expenses",
  "tax returns",
];
function settled(
  operation: "rank" | "overview",
  terms: string[],
  response: Partial<KeywordResponse>,
  daysAgo: number,
) {
  const id = randomUUID();
  const at = new Date(Date.now() - daysAgo * 86400000);
  const input: KeywordInput = {
    tag: id,
    operation,
    keywords: terms,
    domain,
    country: "IN",
    language: "en",
    depth: operation === "rank" ? 100 : 10,
    limit: 100,
    sweep: operation === "rank",
  };
  return {
    ...scope,
    id,
    input,
    fingerprint: fingerprint(input),
    source: "manual",
    status: "complete",
    createdAt: at,
    postedAt: at,
    settledAt: at,
    response: {
      id: randomUUID(),
      code: 20000,
      status: "complete",
      costMicros: 1000,
      ...response,
    },
  } satisfies typeof keywordTasks.$inferInsert;
}
function rank(keyword: string, position: number | null, daysAgo: number) {
  const competitor = {
    position: 3,
    domain: "orbit.example",
    url: "https://orbit.example/reviews",
    title: "Reviews",
    publishedAt: null,
  };
  return settled(
    "rank",
    [keyword],
    {
      results:
        position == null
          ? [competitor]
          : [
              competitor,
              {
                ...competitor,
                position,
                domain,
                url: "https://" + domain + "/accounting",
                title: "Accounting",
              },
            ],
      aiOverview: true,
      aiReferences: [
        { domain, url: "https://" + domain + "/guide", title: "Guide" },
        {
          domain: "orbit.example",
          url: "file:///etc",
          title: "Unsupported link",
        },
      ],
    },
    daysAgo,
  );
}
try {
  await owner.db.insert(keywordTasks).values([
    rank(keywords[0]!, 22, 8),
    ...[10, 11, 32, null].map((position, i) => rank(keywords[i]!, position, 0)),
    settled(
      "overview",
      keywords,
      {
        metrics: keywords.map((keyword, i) => ({
          keyword,
          volume: 100,
          difficulty: i === 0 ? 0 : null,
          cpc: null,
          competition: null,
          detectedLanguage: null,
          otherLanguage: null,
          intent: null,
        })),
      },
      0,
    ),
  ]);
  console.log(JSON.stringify({ keywords }));
} finally {
  await owner.close();
}
