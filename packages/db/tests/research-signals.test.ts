import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import { assessmentModel, type ResearchCandidate } from "@repo/contracts";
import {
  authSchema,
  insightService,
  libraryService,
  openDatabase,
} from "../src";
import { connect } from "../src/connection";
import { prioritize } from "../src/research-signals";
import { required, tenant } from "../src/tenant";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Research evidence tests require isolated PostgreSQL");
const api = openDatabase(config);
const db = connect(DATABASE_URL_UNPOOLED, 1);
const id = randomUUID();
const actor = {
  id,
  name: "Research",
  email: id + "@example.org",
  createdAt: new Date(),
  emailVerified: true,
};

beforeAll(async () => {
  await api.db.insert(authSchema.user).values(actor);
});
afterAll(async () => {
  await db`delete from "user" where id=${id}`;
  await Promise.all([db.close(), api.close()]);
});

function candidate(keyword: string, rank: number | null): ResearchCandidate {
  return {
    keyword,
    rank,
    source: "discovery",
    status: rank ? "approved" : "rejected",
    reason: "Numerical qualification",
    volume: 80,
    difficulty: 15,
    impressions: null,
    days: null,
    position: null,
    fit: rank ? 0.8 : 0.5,
    evergreen: 0.7,
    competitor: 0,
    intent: "commercial",
    cluster: null,
    shortlist: rank,
    worth: null,
    priority: null,
    competition: null,
    signals: [],
  };
}

function setup(example: string) {
  const result = Bun.spawnSync([
    process.execPath,
    "--no-env-file",
    import.meta.dir + "/report-data.ts",
    id,
    "stage20",
    example,
  ]);
  if (result.exitCode) throw new Error(result.stderr.toString());
  const scope = JSON.parse(result.stdout.toString()) as {
    workspaceId: string;
    projectId: string;
  };
  const { workspaceId, projectId } = scope;
  return {
    ...scope,
    read: (candidates: ResearchCandidate[]) =>
      tenant(api, actor).scoped(workspaceId, projectId, "read", (tx) =>
        prioritize(tx, scope, candidates),
      ),
    insights: insightService(api, actor, workspaceId, projectId),
    library: libraryService(api, actor, workspaceId, projectId),
  };
}

test("answer and insight evidence can reorder priority without changing qualification or the original ranking", async () => {
  const project = setup("groups");
  const candidates = [
    candidate("local business taxes", 1),
    candidate("record receipts", 2),
    candidate("track spending", null),
  ];
  const initial = await project.insights.refresh();
  const result = await project.read(candidates);
  expect(result.map((row) => row.priority)).toEqual([2, 1, null]);
  expect(result.map((row) => row.status)).toEqual([
    "approved",
    "approved",
    "rejected",
  ]);
  expect(result.map((row) => row.rank)).toEqual([1, 2, null]);
  expect(result[0]?.signals).toHaveLength(0);
  expect(candidates[1]?.signals).toHaveLength(0);
  const signals = required(result[1]).signals;
  const reference = required(
    signals.find((signal) => signal.kind === "insight"),
  );
  const linked = required(
    initial.proposals.find((proposal) => proposal.id === reference.insightId),
  );
  const proof = required(
    signals.find((signal) => signal.kind === "missing_brand"),
  );
  expect(proof.answerId).toBeTruthy();
  expect(proof.text).toContain("India");
  expect(
    signals.some(
      (signal) => signal.kind === "missing_citation" && signal.answerId,
    ),
  ).toBeTrue();
  expect(
    result[2]?.signals.some((signal) => signal.kind === "question"),
  ).toBeTrue();
  await project.insights.review(linked.id, {
    action: "dismiss",
    revision: linked.revision,
  });
  const refreshed = await project.read(candidates);
  expect(
    refreshed[1]?.signals.some((signal) => signal.insightId === linked.id),
  ).toBeFalse();
  const original = required(
    (await project.library.prompts()).find(
      (prompt) => prompt.id === proof.questionId,
    ),
  );
  const { id, kind, status, ...revision } = original;
  expect(kind).toBe("discovery");
  expect(status).toBe("approved");
  const edited = await project.library.edit(id, {
    ...revision,
    text: "Where can I record receipts on my phone?",
  });
  expect((await project.read(candidates))[1]?.signals).toHaveLength(0);
  await project.library.review({ items: [edited], status: "approved" });
  const updated = required((await project.read(candidates))[1]);
  expect(updated.signals).toEqual([
    {
      kind: "question",
      questionId: id,
      text: edited.text,
      insightId: null,
      answerId: null,
    },
  ]);
}, 30000);

test("competitor recommendations require a confirmed mention and a positive judgment in the same project", async () => {
  const project = setup("publisher");
  const candidates = [
    candidate("track spending", 1),
    candidate("record receipts", 2),
  ];
  const before = await project.read(candidates);
  expect(
    before
      .flatMap((row) => row.signals)
      .some((signal) => signal.kind === "competitor"),
  ).toBeFalse();
  const source = required(
    before[0]?.signals.find((signal) => signal.kind === "question"),
  );
  const detail = {
    name: "Orbit",
    tone: "positive",
    recommended: true,
    excerpt: "Orbit tracks spending.",
    model: assessmentModel,
  };
  const rows = await db`
    insert into judgments(workspace_id,project_id,answer_id,revision,position,data)
    select workspace_id,project_id,answer_id,revision,1,${JSON.stringify(detail)}::text::jsonb
    from entity_mentions where project_id=${project.projectId} and data->>'name'='Orbit'
      and answer_id in (select a.id from answers a join observations o on o.check_id=a.check_id
        where o.prompt_id=${source.questionId})
    limit 1 returning answer_id`;
  const chosen = required(rows[0]);
  const after = await project.read(candidates);
  expect(
    after[0]?.signals.find((signal) => signal.kind === "competitor"),
  ).toMatchObject({
    answerId: chosen.answer_id,
    text: expect.stringContaining("Orbit"),
  });
  expect(
    after[1]?.signals.some((signal) => signal.kind === "competitor"),
  ).toBeFalse();
  await db`update competitors set data=jsonb_set(data,'{confirmed}','false') where project_id=${project.projectId}`;
  expect(
    (await project.read(candidates))[0]?.signals.some(
      (signal) => signal.kind === "competitor",
    ),
  ).toBeFalse();
}, 30000);
