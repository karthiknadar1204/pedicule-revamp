import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import type {
  ArticleDraft,
  ArticlePlan,
  EditorialHistory,
  EvidenceSheet,
} from "@repo/contracts";
import {
  articleService,
  authSchema,
  contentService,
  dueNativeProjects,
  openDatabase,
  siteService,
  workspaceService,
} from "../src";
import {
  articleRuns,
  challenges,
  contentIdeas,
  inventories,
  siteProfiles,
} from "../src/schema";
import { setupService } from "../src/setup";
import { setupRepository } from "@repo/contracts";
import { articlePreview } from "../src/article-preview";
import { newHistory } from "../src/editorial-service";
import { defaultWriter } from "../src/article-input";
import { leaseFor } from "../src/article-provider";
import { initialContent } from "../src/content-view";
import type { ProviderScope } from "../src/provider-targets";
import { projectCredential } from "./project-credential";
import { inventory, profile } from "./inventory-fixture";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const connection of [config.DATABASE_URL, DATABASE_URL_UNPOOLED]) {
  if (!["localhost", "127.0.0.1"].includes(new URL(connection).hostname))
    throw new Error("Editorial tests require isolated local PostgreSQL");
}
const api = openDatabase(config);
const admin = openDatabase({
  DATABASE_URL: DATABASE_URL_UNPOOLED,
  DATABASE_POOL_MAX: 1,
});
const vault = randomBytes(32).toString("base64");
const owner = {
  id: randomUUID(),
  name: "Editor",
  email: randomUUID() + "@example.org",
  emailVerified: true,
  createdAt: new Date(),
};
const workspaces = workspaceService(api, owner);
let workspaceId: string;
const website = (scope: ProviderScope) =>
  "https://" + scope.projectId + ".example.org/";
const conflict = { code: "CONTENT_CHANGED", status: 409 };
beforeAll(async () => {
  await api.db.insert(authSchema.user).values(owner);
  workspaceId = (await workspaces.createWorkspace("Editorial")).id;
});
afterAll(async () => {
  await admin.db
    .delete(authSchema.user)
    .where(eq(authSchema.user.id, owner.id));
  await Promise.all([api.close(), admin.close()]);
});
function snapshotFor(url: string) {
  const snapshot = inventory();
  snapshot.url = url;
  if (snapshot.home) snapshot.home.url = url;
  for (const page of snapshot.pages) page.url = url;
  return snapshot;
}
async function project(name: string) {
  const projectId = (await workspaces.createProject(workspaceId, name)).id;
  const scope = { workspaceId, projectId };
  const url = website(scope),
    domain = new URL(url).hostname;
  const site = siteService(api, owner, workspaceId, projectId);
  await site.add({ url });
  await site.issue({ hostname: domain, method: "dns" });
  await admin.db
    .update(challenges)
    .set({ verifiedAt: new Date() })
    .where(eq(challenges.projectId, projectId));
  const snapshot = snapshotFor(url);
  await admin.db.insert(inventories).values({
    ...scope,
    url,
    snapshot,
    exclusions: [],
    profile,
    profileLocked: true,
    nextAt: null,
  });
  const setup = setupService(api, owner, scope);
  await setup.edit({ review: true, country: "US", language: "en" });
  return {
    scope,
    setup,
    service: articleService(api, owner, scope, vault),
    content: contentService(api, owner, scope, vault),
  };
}

async function manuscript(scope: ProviderScope, keyword: string) {
  const url = website(scope),
    domain = new URL(url).hostname;
  const id = randomUUID(),
    ideaId = randomUUID();
  const heading = "Compare the schedules";
  const title = keyword + " for working adults";
  const inputDate = new Date().toISOString();
  const plan: ArticlePlan = {
    mode: "new",
    targetUrl: null,
    title,
    slug: keyword.replaceAll(" ", "-"),
    description: "Choose classes around a shift.",
    introduction: "Check your calendar.",
    targetWords: 900,
    reader: "Students",
    angle: "Schedule conflicts",
    intent: ["Choose a class"],
    archetype: "reference",
    sections: [
      { heading, outcome: "Check timing", format: "prose", factIds: [] },
    ],
    gain: { type: "decision_rule", where: heading, backedBy: [] },
    layout: { summary: false, table: false, faq: false },
    reviews: [],
    faq: [],
  };
  const evidence: EvidenceSheet = {
    keyword,
    intent: "informational",
    grounding: "serp",
    medianWords: 900,
    retrievedAt: inputDate,
    site: {
      name: profile.name,
      url,
      about: profile.short,
      tone: "",
      ownerFacts: [],
      rivals: [],
      pages: [],
      queries: [],
      alreadyRanks: null,
    },
    sources: [],
    facts: [],
    peopleAlsoAsk: [],
    relatedSearches: [],
    coverage: [],
    organic: [],
    unread: [],
  };
  const draft: ArticleDraft = {
    markdown: `# ${title}\n\nOpen the school's public calendar before selecting a class.\n\n## ${heading}\n\nCompare each class with your scheduled hours. Ask about alternative sessions when shifts overlap.`,
    citations: [],
    faq: [],
    faqHeading: null,
    cover: null,
    figures: [],
    warnings: [],
  };
  const history: EditorialHistory = newHistory(plan, draft, new Date());
  history.state = "ready";
  history.revisions[0]!.report = {
    at: inputDate,
    score: 100,
    claims: [],
    issues: [],
    scores: {},
    fixes: [],
  };
  await admin.db.insert(contentIdeas).values({
    ...scope,
    id: ideaId,
    site: url,
    title,
    keyword,
    source: "owner",
    status: "review",
  });
  const [saved] = await admin.db
    .insert(articleRuns)
    .values({
      ...scope,
      id,
      ideaId,
      requesterId: owner.id,
      context: {
        settings: defaultWriter,
        authorization: randomUUID(),
        previous: "approved",
        earliest: null,
        check: null,
      },
      status: "completed",
      stage: "verify",
      step: "Ready for review",
      memo: {},
      plan,
      draft,
      evidence,
      editorial: history,
      input: {
        keyword,
        runId: id,
        intent: evidence.intent,
        profile: {
          domain,
          name: profile.name,
          url,
          about: profile.short,
          details: profile.long,
          categories: profile.categories,
          tags: [],
          market: "US",
          language: "en",
          blockedTopics: [],
        },
        pages: snapshotFor(url).pages,
        history: {
          pages: [],
          topics: [],
          approved: [],
          tracked: [],
          rejected: [],
          search: [],
        },
        market: { language: "en", country: "US" },
        now: inputDate,
        requireSources: true,
        minFacts: 10,
        target: null,
        instructions: "",
        style: "",
        tone: "",
        ownerFacts: [],
        internalLinks: true,
        colors: [],
        prior: [],
        crossSite: [],
        disabledBlocks: [],
        disabledArchetypes: [],
        latinSlugs: false,
        cachedSheet: null,
      },
    })
    .returning();
  return saved!;
}
function cursor(row: { id: string; updatedAt: string | Date }) {
  return { id: row.id, updatedAt: new Date(row.updatedAt).toISOString() };
}

test("approval requires the latest reviewed text, an unchanged report and the exact project", async () => {
  const { scope, service } = await project("Approval");
  const sibling = await project("Sibling");
  const row = await manuscript(scope, "online classes");
  const approval = { ...cursor(row), action: "approve" as const };
  await expect(sibling.service.detail(row.id)).rejects.toMatchObject({
    status: 404,
  });
  await expect(sibling.service.change(approval)).rejects.toMatchObject({
    status: 404,
  });
  const altered = {
    ...row.draft!,
    markdown: row.draft!.markdown + " Changed after review.",
  };
  await admin.db
    .update(articleRuns)
    .set({ draft: altered })
    .where(eq(articleRuns.id, row.id));
  await expect(service.change(approval)).rejects.toMatchObject(conflict);
  for (const patch of [
    { slug: "another-route" },
    { title: "A different heading" },
    { description: "A different summary" },
  ]) {
    await admin.db
      .update(articleRuns)
      .set({ draft: row.draft, plan: { ...row.plan!, ...patch } })
      .where(eq(articleRuns.id, row.id));
    await expect(service.change(approval)).rejects.toMatchObject(conflict);
  }
  const record = structuredClone(row.editorial!);
  record.revisions[0]!.report!.issues.push({
    severity: "block",
    message: "Unsupported fact",
    code: "unsupported_claim",
  });
  await admin.db
    .update(articleRuns)
    .set({ plan: row.plan, draft: row.draft, editorial: record })
    .where(eq(articleRuns.id, row.id));
  await expect(service.change(approval)).rejects.toMatchObject(conflict);
  await admin.db
    .update(articleRuns)
    .set({ editorial: row.editorial })
    .where(eq(articleRuns.id, row.id));
  const race = await Promise.allSettled([
    service.change(approval),
    service.change(approval),
  ]);
  expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(race.find((r) => r.status === "rejected")?.reason).toMatchObject(
    conflict,
  );
  const approved = await service.detail(row.id);
  expect(approved.editorial?.decisions).toHaveLength(1);
  expect(approved.review).toBe("approved");
  await expect(
    service.change({ ...cursor(approved), action: "approve" }),
  ).rejects.toMatchObject(conflict);
});

test("editing or restoring an approved draft invalidates its approval and rejects stale decisions", async () => {
  const { scope, service } = await project("Editing");
  const row = await manuscript(scope, "evening classes");
  await service.change({ ...cursor(row), action: "approve" });
  const approved = await service.detail(row.id);
  const edit = {
    action: "edit" as const,
    ...cursor(approved),
    title: row.plan!.title,
    description: row.plan!.description,
    markdown: row.draft!.markdown + "\n\nCheck the time zone too.",
    faq: [],
  };
  await expect(
    service.change({ ...edit, markdown: edit.markdown + "<script>" }),
  ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  await service.change(edit);
  const edited = await service.detail(row.id);
  expect(edited.review).toBe("blocked");
  expect(edited.revision).toEqual(2);
  await expect(
    service.change({ ...cursor(approved), action: "discard" }),
  ).rejects.toMatchObject(conflict);
  await expect(
    service.change({ ...cursor(edited), action: "approve" }),
  ).rejects.toMatchObject(conflict);
  await service.change({ ...cursor(edited), action: "restore", revision: 1 });
  const restored = await service.detail(row.id);
  expect(restored.draft).toEqual(row.draft!);
  expect(restored.editorial?.revisions.map((r) => r.origin)).toEqual([
    "writer",
    "edit",
    "restore",
  ]);
  expect(restored.editorial?.revisions.at(-1)?.report).toBeNull();
  await expect(
    service.change({ ...cursor(restored), action: "approve" }),
  ).rejects.toMatchObject(conflict);
});

test("re-verifying an exact approval keeps the original verdict and cancels a leased review without losing its paid receipt", async () => {
  const { scope, service, content } = await project("Cancellation");
  const row = await manuscript(scope, "weekend classes");
  await projectCredential(
    api,
    owner,
    scope.workspaceId,
    scope.projectId,
    "openai",
    vault,
  );
  await admin.db
    .update(siteProfiles)
    .set({
      content: { ...initialContent(website(scope), owner.id), enabled: true },
    })
    .where(eq(siteProfiles.projectId, scope.projectId));
  await service.change({ ...cursor(row), action: "approve" });
  const approved = await service.detail(row.id);
  await service.change({ ...cursor(approved), action: "verify" });
  const queued = await service.detail(row.id);
  expect(queued).toMatchObject({
    stage: "verify",
    status: "queued",
    review: "checking",
    revision: 2,
  });
  expect(queued.editorial?.revisions[0]?.report?.score).toBe(100);
  expect(queued.editorial?.revisions[1]?.report).toBeNull();
  await expect(
    service.change({ ...cursor(queued), action: "approve" }),
  ).rejects.toMatchObject(conflict);
  const receipt = {
    step: "claim",
    provider: "judge",
    status: "complete",
    costMicros: 216,
    id: randomUUID(),
  };
  const [leased] = await admin.db
    .update(articleRuns)
    .set({
      status: "running",
      nextAt: new Date(Date.now() + 300000),
      memo: { claim: { receipts: [receipt] } },
    })
    .where(eq(articleRuns.id, row.id))
    .returning();
  await service.change({ id: row.id, action: "cancel" });
  const stale = await admin.db
    .update(articleRuns)
    .set({ editorial: row.editorial })
    .where(leaseFor(scope, leased!))
    .returning();
  expect(stale).toHaveLength(0);
  const stopped = await service.detail(row.id);
  expect(stopped).toMatchObject({
    status: "completed",
    review: "blocked",
    costMicros: 216,
    receipts: [receipt],
  });
  expect(stopped.draft).toEqual(row.draft!);
  await expect(
    service.change({ ...cursor(stopped), action: "approve" }),
  ).rejects.toMatchObject(conflict);
  expect((await content.dashboard()).schedule.nextCheck).not.toBeNull();
});

test("a third pending draft holds review mode, policy changes preserve decisions and discard releases a slot", async () => {
  const { scope, service, setup, content } = await project("Review queue");
  const first = await manuscript(scope, "morning class");
  await manuscript(scope, "evening class");
  await manuscript(scope, "summer class");
  const reason = async () => (await content.dashboard()).schedule.reason;
  expect(await reason()).toContain("3 waiting articles");
  await setup.edit({ review: false });
  expect(await reason()).not.toContain("3 waiting articles");
  expect((await service.detail(first.id)).review).toEqual("ready");
  await setup.edit({ review: true });
  expect(await reason()).toContain("3 waiting articles");
  await service.change({ ...cursor(first), action: "discard" });
  const discarded = await service.detail(first.id);
  expect(discarded.review).toBe("discarded");
  await expect(
    service.change({ ...cursor(discarded), action: "restore", revision: 1 }),
  ).rejects.toMatchObject(conflict);
  await expect(
    service.change({ ...cursor(discarded), action: "approve" }),
  ).rejects.toMatchObject(conflict);
  expect(await reason()).not.toContain("3 waiting articles");
});

test("a new completed run for the same idea supersedes a previously open review", async () => {
  const { scope, service } = await project("Revisions");
  const earlier = await manuscript(scope, "school term");
  const later = {
    ...earlier,
    id: randomUUID(),
    createdAt: new Date(+earlier.createdAt + 1000),
  };
  await admin.db.insert(articleRuns).values(later);
  expect((await service.detail(earlier.id)).superseded).toBe(true);
  expect((await service.detail(later.id)).superseded).toBe(false);
  expect((await service.pending()).articles.map((a) => a.id)).toEqual([
    later.id,
  ]);
  await expect(
    service.change({ ...cursor(earlier), action: "approve" }),
  ).rejects.toMatchObject(conflict);
  await service.change({ ...cursor(later), action: "approve" });
  expect((await service.detail(later.id)).review).toBe("approved");
});

test("a waiting review stays visible after the hundred most recent attempts", async () => {
  const { scope, service } = await project("Review backlog");
  const draft = await manuscript(scope, "fall semester");
  await admin.db.insert(articleRuns).values(
    Array.from({ length: 100 }, (_, index) => ({
      ...draft,
      id: randomUUID(),
      createdAt: new Date(+draft.createdAt + (index + 1) * 1000),
      status: "parked" as const,
      draft: null,
      editorial: null,
    })),
  );
  const dashboard = await service.dashboard();
  expect(dashboard.articles).toHaveLength(101);
  expect(dashboard.articles.at(-1)?.id).toBe(draft.id);
  expect((await service.pending()).articles.map((a) => a.id)).toEqual([
    draft.id,
  ]);
  await service.change({ ...cursor(draft), action: "approve" });
  expect((await service.pending()).articles).toHaveLength(0);
  expect((await service.dashboard()).articles).toHaveLength(100);
});

test("search metadata follows the article, visible answers, site and owner byline without inventing a publication", async () => {
  const { scope, service, setup } = await project("Article preview");
  const saved = await manuscript(scope, "registration period");
  const first = await service.detail(saved.id);
  const preview = first.preview!;
  expect(preview.author).toMatchObject({
    "@type": "Organization",
    name: profile.name,
  });
  expect(preview.schema).not.toHaveProperty("@graph");
  expect(preview.published).toBe(first.editorial!.revisions[0]!.at);
  const author = {
    name: "Alex Lee",
    url: "https://school.example.org/team/alex",
  };
  await setup.edit({ author });
  await service.change({ ...cursor(saved), action: "approve" });
  const approved = await service.detail(saved.id);
  expect(approved.preview!.schema).toMatchObject({
    author: { "@type": "Person", ...author },
    publisher: preview.author,
    dateModified: preview.modified,
    datePublished: preview.published,
  });
  const draft = {
    ...first.draft!,
    markdown:
      "# Guide\n\n~~~\n" +
      "code ".repeat(600) +
      "\n~~~\n\n- Unrelated list\n\nVisit the [registration page](https://school.example.org/enroll). Later dates differ.\n\n## Questions\n\n### Where?\n\n**Online** [here](https://school.example.org).",
    faqHeading: "Questions",
    faq: [
      {
        question: "Where?",
        answer: "**Online** [here](https://school.example.org).",
      },
    ],
  };
  const target = website(scope) + "classes/how-to-register";
  const metadata = articlePreview(
    { ...first, target, draft, plan: { ...first.plan!, description: "" } },
    { language: "en" },
  )!;
  expect(metadata.excerpt).toBe("Visit the registration page.");
  expect(metadata.minutes).toBe(1);
  expect(metadata.words).toBeLessThan(20);
  expect(metadata.schema["@graph"]).toMatchObject([
    { mainEntityOfPage: { "@id": target } },
    {
      "@type": "FAQPage",
      mainEntity: [
        { name: "Where?", acceptedAnswer: { text: "Online here." } },
      ],
    },
  ]);
  const long = articlePreview(
    {
      ...first,
      plan: { ...first.plan!, description: "Evening classes ".repeat(20) },
    },
    { language: "en" },
  )!;
  expect(long.excerpt.length).toBeLessThanOrEqual(155);
  expect(long.excerpt).toMatch(/(?:Evening|classes)\.\.\.$/);
});

async function inspect(
  { scope, setup }: Awaited<ReturnType<typeof project>>,
  repositoryId: number,
  pattern: string,
) {
  const repo = setupRepository.parse({
    ownerId: owner.id,
    installationId: 38,
    repositoryId,
    fullName: "studio/content-" + repositoryId,
    sha: randomBytes(20).toString("hex"),
    branch: "main",
    login: "studio",
    githubUserId: 7,
    canPublish: false,
  });
  await setup.bind(repo, { expected: null });
  const job = (await setup.current()).setup.githubJob!;
  await setup.bind(repo, {
    expected: repo,
    completed: {
      job,
      review: {
        verdict: "match",
        previous: null,
        named: 3,
        found: 3,
        matches: 0,
        inspection: {
          site: website(scope),
          sha: repo.sha,
          inspectedAt: new Date().toISOString(),
          identity: {
            root: "",
            verdict: "match",
            signals: [],
            candidates: [""],
            assets: { named: 3, found: 3 },
          },
          files: 3,
          excluded: 0,
          pages: 1,
          deployments: 0,
          proposal: null,
          preview: null,
          implementation: {
            root: "",
            framework: "next",
            packageManager: "npm",
            buildCommand: "npm run build",
            routing: "app",
            articleRoutes: [],
            exampleRoutes: ["/"],
            articles: {
              kind: "markdown",
              directory: "content",
              pattern,
              template: null,
              frontmatter: ["title"],
              dated: false,
              bodyHeading: false,
              store: null,
              reason: "Markdown articles",
            },
            occupied: [],
            suggestedRoute: null,
            forwarded: ["/blog"],
            layouts: [],
            components: [],
            styles: [],
            fonts: [],
            colors: [],
            metadata: [],
            openGraph: [],
            sitemaps: [],
            images: [],
            internalLinks: [],
          },
        },
      },
    },
  });
  return repo;
}

test("35 · A late repository connection permits one build of the approved revision in the owning project", async () => {
  const site = await project("Late connection");
  const sibling = await project("Sibling repository");
  const { scope, service } = site;
  const row = await manuscript(scope, "evening workshops");
  const early = { ...cursor(row), action: "implement" as const };
  await expect(service.change(early)).rejects.toMatchObject(conflict);
  await service.change({ ...cursor(row), action: "approve" });
  const approved = await service.detail(row.id);
  expect(approved.implementation).toBeNull();
  const request = { ...cursor(approved), action: "implement" as const };
  await expect(service.change(request)).rejects.toMatchObject({
    status: 409,
    code: "NATIVE_REPOSITORY",
  });
  await inspect(site, 551, "/guides/{slug}");
  await expect(service.change(early)).rejects.toMatchObject(conflict);
  await expect(sibling.service.change(request)).rejects.toMatchObject(conflict);
  await expect(sibling.service.detail(row.id)).rejects.toMatchObject({
    status: 404,
  });
  expect(await dueNativeProjects(api)).not.toContain(scope.projectId);
  const race = await Promise.allSettled([
    service.change(request),
    service.change(request),
  ]);
  expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(race.find((r) => r.status === "rejected")?.reason).toMatchObject(
    conflict,
  );
  expect(await dueNativeProjects(api)).toContain(scope.projectId);
  expect(await dueNativeProjects(api)).not.toContain(sibling.scope.projectId);
  const queued = await service.detail(row.id);
  expect(queued).not.toHaveProperty("job");
  expect(queued.implementation).toMatchObject({
    revision: 1,
    status: "queued",
    route: "/guides/evening-workshops",
  });
  await expect(
    service.change({ ...cursor(queued), action: "implement" }),
  ).rejects.toMatchObject(conflict);
  expect((await service.detail(row.id)).implementation?.id).toBe(
    queued.implementation!.id,
  );
});

test("35 · Approval queues a read-only build, locks its text and drops stale access on disconnect", async () => {
  const site = await project("Preview lifecycle");
  const { scope, service, setup } = site;
  const repo = await inspect(site, 552, "/learn/{slug}");
  const row = await manuscript(scope, "speaking practice");
  await service.change({ ...cursor(row), action: "approve" });
  const queued = await service.detail(row.id);
  expect(queued.implementation).toMatchObject({
    revision: 1,
    status: "queued",
    route: "/learn/speaking-practice",
    listing: "/learn",
    repository: repo.fullName,
    sha: repo.sha,
  });
  const canonical = website(scope) + "learn/speaking-practice";
  expect(queued.preview).toMatchObject({
    url: canonical,
    schema: { mainEntityOfPage: { "@id": canonical } },
  });
  expect(await dueNativeProjects(api)).toContain(scope.projectId);
  const edit = {
    action: "edit" as const,
    ...cursor(queued),
    title: row.plan!.title,
    description: row.plan!.description,
    markdown: row.draft!.markdown + "\n\nReview your class schedule.",
    faq: [],
  };
  await expect(service.change(edit)).rejects.toMatchObject(conflict);
  await expect(
    service.change({ ...cursor(queued), action: "discard" }),
  ).rejects.toMatchObject(conflict);
  await setup.repository(null);
  const stale = await service.detail(row.id);
  expect(stale.review).toBe("approved");
  expect(stale.implementation).toMatchObject({ status: "stale", captures: [] });
  await expect(
    service.change({ ...cursor(stale), action: "implement" }),
  ).rejects.toMatchObject({ code: "NATIVE_REPOSITORY" });
  await service.change({ ...edit, ...cursor(stale) });
  const revised = await service.detail(row.id);
  expect(revised).toMatchObject({
    revision: 2,
    review: "blocked",
    implementation: null,
  });
  expect(await dueNativeProjects(api)).not.toContain(scope.projectId);
  await inspect(site, 552, "/learn/{slug}");
  await expect(
    service.change({ ...cursor(revised), action: "implement" }),
  ).rejects.toMatchObject(conflict);
});

test("35 · An externally routed collection cannot queue a native build or reserve a route", async () => {
  const site = await project("External articles");
  const { scope, service } = site;
  await inspect(site, 553, "/blog/{slug}");
  const row = await manuscript(scope, "admission rules");
  await service.change({ ...cursor(row), action: "approve" });
  const approved = await service.detail(row.id);
  expect(approved).toMatchObject({ review: "approved", implementation: null });
  await expect(
    service.change({ ...cursor(approved), action: "implement" }),
  ).rejects.toMatchObject({ code: "NATIVE_ROUTE", status: 409 });
  expect(await dueNativeProjects(api)).not.toContain(scope.projectId);
});

test("35 · Stored approval cannot authorize a changed manuscript, superseded run or stale byline", async () => {
  const site = await project("Bound preview");
  const { scope, service, setup } = site;
  const row = await manuscript(scope, "pronunciation practice");
  await service.change({ ...cursor(row), action: "approve" });
  const approved = await service.detail(row.id);
  const request = { ...cursor(approved), action: "implement" as const };
  await inspect(site, 554, "/resources/{slug}");
  const changed = {
    ...row.draft!,
    markdown: row.draft!.markdown + "\n\nNew details.",
  };
  await admin.db
    .update(articleRuns)
    .set({ draft: changed })
    .where(eq(articleRuns.id, row.id));
  await expect(service.change(request)).rejects.toMatchObject(conflict);
  expect(await dueNativeProjects(api)).not.toContain(scope.projectId);
  await admin.db
    .update(articleRuns)
    .set({ draft: row.draft })
    .where(eq(articleRuns.id, row.id));
  await service.change(request);
  const first = (await service.detail(row.id)).implementation!;
  await setup.edit({ author: { name: "Robin Smith" } });
  const stale = await service.detail(row.id);
  expect(stale.implementation).toMatchObject({ id: first.id, status: "stale" });
  await service.change({ ...cursor(stale), action: "implement" });
  const rebuilt = await service.detail(row.id);
  expect(rebuilt.implementation!.id).not.toBe(first.id);
  expect(rebuilt.implementation!.status).toBe("queued");
  await admin.db
    .insert(articleRuns)
    .values({
      ...row,
      id: randomUUID(),
      createdAt: new Date(+row.createdAt + 1000),
    });
  const older = await service.detail(row.id);
  expect(older.superseded).toBe(true);
  expect(older.implementation).toMatchObject({ status: "stale", captures: [] });
  await expect(
    service.change({ ...cursor(older), action: "implement" }),
  ).rejects.toMatchObject(conflict);
});
