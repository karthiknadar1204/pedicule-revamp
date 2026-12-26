import { createHash, randomUUID, randomBytes } from "node:crypto";
import { readDatabaseConfig, readMigrationConfig } from "@repo/config";
import {
  assessmentModel,
  extractMentions,
  extractSources,
  MENTION_RULE,
  pageAudit,
  observationRoute,
  type Answer,
  type Capture,
  type ObservationRoute,
  type CurrentUser,
  type Outcome,
  type QuestionSet,
} from "@repo/contracts";
import { eq, sql } from "drizzle-orm";
import {
  authSchema,
  libraryService,
  openDatabase,
  siteService,
  spendingService,
  workspaceService,
} from "../src";
import { projectCredential } from "./project-credential";
import { catalogEntities } from "../src/analysis";
import {
  answers,
  checks,
  holds,
  judgments,
  observations,
  priceVersions,
} from "../src/schema";
import { required } from "../src/tenant";

const config = readDatabaseConfig(process.env);
const { DATABASE_URL_UNPOOLED } = readMigrationConfig(process.env);
for (const url of [config.DATABASE_URL, DATABASE_URL_UNPOOLED])
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error("Report fixtures require isolated PostgreSQL");

const api = openDatabase(config);
const owner = openDatabase({
  DATABASE_URL: DATABASE_URL_UNPOOLED,
  DATABASE_POOL_MAX: 1,
});
const targetUrl = "https://reports.invalid/accounting";
const market = "India";
const language = "en";
type Retained = {
  question: string;
  route: ObservationRoute;
  capture: Capture;
  answer: Omit<Answer, "id">;
};
const githubArticle =
  "https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages?ref=insys.fr";
const github: Retained = {
  question:
    "Search the web for GitHub Pages vs Netlify hosting. Tell me two facts about GitHub Pages using https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages only. Include an inline citation to this same article after EACH sentence. Link that article twice.",
  route: {
    id: "nano-search",
    assistant: "GPT-5.4 nano + web",
    channel: "api",
    supplier: "openai",
    model: "gpt-5.4-nano-2026-03-17",
    login: "api-key",
    search: true,
    capabilityVersion: 1,
  },
  capture: {
    searchRan: true,
    queriesCaptured: true,
    citationsComplete: true,
    observedMarket: null,
    observedLogin: "api-key",
    domains: [],
  },
  answer: {
    text: "1) GitHub Pages is a static site hosting service that takes HTML, CSS, and JavaScript files from a GitHub repository (and can optionally run them through a build process) to publish a website. ([docs.github.com](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages?ref=insys.fr&utm_source=openai))  \n[GitHub Pages article (link 1)](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)\n\n2) GitHub Pages lets you host a website about yourself, your organization, or your project directly from a repository on GitHub. ([docs.github.com](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages?ref=insys.fr&utm_source=openai))  \n[GitHub Pages article (link 2)](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)",
    searches: [
      {
        type: "search",
        queries: [
          "site:docs.github.com what is GitHub Pages Getting started with GitHub Pages",
        ],
        urls: [
          "https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site",
          "https://docs.github.com/en/pages/getting-started-with-github-pages",
          githubArticle,
          "https://docs.github.com/en/enterprise-cloud%40latest/pages/getting-started-with-github-pages/what-is-github-pages?apiVersion=2022-11-28",
          "https://docs.github.com/en/pages/quickstart",
          "https://docs.github.com/en/enterprise-server%403.22/pages/getting-started-with-github-pages/what-is-github-pages",
          "https://docs.github.com/en/enterprise-cloud%40latest/pages/getting-started-with-github-pages",
          "https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site?ref=the-contrarian",
          "https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site?source=post_page---------------------------",
          "https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site?source=post_page-----b18ac9da7d19----------------------",
          "https://docs.github.com/en/pages",
          "https://docs.github.com/en/pages/quickstart?apiVersion=2022-11-28",
        ],
      },
    ],
    citations: [
      {
        url: "https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages?ref=insys.fr&utm_source=openai",
        title: "What is GitHub Pages? - GitHub Docs",
        start: 193,
        end: 332,
      },
      {
        url: "https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages?ref=insys.fr&utm_source=openai",
        title: "What is GitHub Pages? - GitHub Docs",
        start: 586,
        end: 725,
      },
    ],
    bodyLinks: [
      "https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages?ref=insys.fr&utm_source=openai)",
      "https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages",
    ],
    entities: ["GitHub Pages"],
    searchCalls: 1,
    region: null,
    observedModel: "gpt-5.4-nano-2026-03-17",
    observedAt: "2026-12-22T14:54:31.000Z",
    inputTokens: 8567,
    cachedTokens: 0,
    outputTokens: 215,
  },
};
const questions = [
  "Which accounting tools suit freelancers?",
  "What software can reconcile transactions?",
  "How should I track expenses?",
  "Can Acme track my spending?",
  "Which tools track contractor invoices?",
  "What are affordable Canadian bookkeeping options?",
];
const rival = (name: string) => ({
  name,
  aliases: [],
  exclusions: [],
  domains: [name.toLowerCase() + ".invalid"],
  confirmed: true,
  evidence: "Accounting tools",
});

type Scope = { workspaceId: string; projectId: string };
type Sample = {
  date: string;
  prompt: number;
  wording?: string;
  text: string;
  outcome?: Outcome;
  citations?: string[];
  returned?: string[];
  capture?: Partial<Capture>;
  recommend?: boolean;
  changedSupplier?: boolean;
  retained?: Retained;
};

function initialSamples(): Sample[] {
  const day = "2026-01-01T12:00:00Z";
  const base = { date: day, prompt: 0 };
  const records: Sample[] = [
    {
      ...base,
      text: "Top two:\n1. Orbit\n2. Acme\nI recommend Acme over Orbit.",
      citations: [targetUrl + "?utm_source=search", targetUrl],
      recommend: true,
    },
    {
      ...base,
      text: "Top four:\n1. Orbit\n2. Kite\n3. Delta\n4. Acme\nI recommend Acme alongside Orbit.",
      citations: ["https://reports.invalid/pricing"],
      recommend: true,
    },
    {
      ...base,
      text: "Acme or Orbit? I do not recommend Acme.",
      recommend: false,
    },
    {
      ...base,
      text: "Orbit works offline. Orbit supports exporting.",
      capture: { domains: ["reports.invalid"] },
    },
    ...Array.from({ length: 4 }, () => ({
      ...base,
      text: "Orbit supports teams. Orbit imports bank statements.",
    })),
    {
      ...base,
      text: "Orbit has a trial. Try Orbit.",
      capture: { citationsComplete: null },
    },
    {
      ...base,
      text: "Orbit has an app. Orbit works online.",
      capture: { searchRan: false },
    },
    { ...base, text: "", outcome: "no_overview" },
    { ...base, text: "", outcome: "no_overview" },
    { ...base, text: "", outcome: "failed" },
  ];
  for (const [prompt, count] of [10, 2].entries()) {
    for (let i = 0; i < count; i++)
      records.push({
        date: "2026-01-02T12:00:00Z",
        prompt,
        text: i + 1 < count ? "Acme" : "Orbit",
      });
  }
  for (const prompt of [0, 1, 2])
    records.push({ date: "2026-01-03T12:00:00Z", prompt, text: "Orbit" });
  for (const [date, count] of [
    ["2026-03-08T04:59:59Z", 1],
    ["2026-03-08T05:00:00Z", 1001],
    ["2026-03-09T03:59:59Z", 2],
    ["2026-03-09T04:00:00Z", 1],
  ] as const)
    for (let i = 0; i < count; i++)
      records.push({ date, prompt: 0, text: "Orbit" });
  return records;
}

async function store(
  actor: CurrentUser,
  scope: Scope,
  set: QuestionSet,
  targetId: string,
  market: string,
  samples: Sample[],
) {
  const { workspaceId, projectId } = scope;
  const vault = randomBytes(32).toString("base64");
  const spending = spendingService(api, actor, workspaceId, projectId, vault);
  const { supplier } = required(
    (await spending.targets()).find((t) => t.id === targetId),
  );
  const key = await projectCredential(
    api,
    actor,
    workspaceId,
    projectId,
    supplier,
    vault,
  );
  const quote = await spending.preview({
    setId: set.id,
    connectionId: key.id,
    targetIds: [targetId],
    markets: [market],
    language,
    repeats: 1,
    inputTokens: 4096,
    outputTokens: 512,
    retries: 0,
    judgment: false,
    rendering: false,
    funding: "customer",
  });
  await spending.credentials.revoke(key.id, { version: key.version });
  const target = observationRoute.parse(quote.targets[0]);
  const [price] = await owner.db
    .select()
    .from(priceVersions)
    .where(eq(priceVersions.targetId, target.id));
  const { id, rates } = required(price);
  const entities = catalogEntities(set.context);
  const holdId = randomUUID();
  const jobs: (typeof checks.$inferInsert)[] = [];
  const observationsToInsert: (typeof observations.$inferInsert)[] = [];
  const retained: (typeof answers.$inferInsert)[] = [];
  const decisions: (typeof judgments.$inferInsert)[] = [];
  const extracted = new Map<string, unknown>();

  for (const [ordinal, sample] of samples.entries()) {
    const question = required(
      set.questions.find(
        (q) =>
          q.text ===
          (sample.retained?.question ??
            sample.wording ??
            questions[sample.prompt]),
      ),
    );
    const time = new Date(sample.date);
    const checkId = randomUUID();
    const promptId = question.id;
    const route =
      sample.retained?.route ??
      (sample.changedSupplier
        ? { ...target, supplier: "google" as const }
        : target);
    const capture: Capture = sample.retained?.capture ?? {
      searchRan: true,
      queriesCaptured: true,
      citationsComplete: true,
      observedMarket: market,
      observedLogin: route.login === "unknown" ? null : route.login,
      domains: [],
      ...sample.capture,
    };
    const outcome = sample.outcome ?? "answered";
    const repeat = (ordinal % 13) + 1;
    jobs.push({
      ...scope,
      id: checkId,
      ownerId: actor.id,
      requestKey: randomUUID(),
      quoteId: quote.id,
      holdId,
      comparisonId: checkId,
      ordinal,
      outcome,
      capture,
      status: outcome === "failed" ? "failed" : "completed",
      createdAt: time,
      finishedAt: time,
      input: {
        route,
        repeat,
        promptId,
        funding: "customer",
        maximumMicros: rates.observation,
        setVersion: set.version,
        language,
        attemptId: randomUUID(),
        purpose: "measurement",
        question: question.text,
        instructions: "",
        model: route.model,
        search: route.search,
        market,
        inputTokens: 4096,
        outputTokens: 512,
        entities,
        price: { id, ...rates },
      },
    });
    observationsToInsert.push({
      ...scope,
      checkId,
      promptId,
      revision: question.revision,
      target: route.id,
      capabilityVersion: route.capabilityVersion,
      market,
      repeat,
    });
    if (outcome !== "answered") continue;
    const answerId = randomUUID();
    const { text } = sample;
    const mentions = extractMentions(text, entities);
    const data = sample.retained?.answer ?? {
      text,
      observedModel: route.model,
      region: null,
      observedAt: time.toISOString(),
      inputTokens: null,
      cachedTokens: null,
      outputTokens: null,
      searchCalls: capture.searchRan ? 1 : 0,
      searches: capture.searchRan
        ? [
            {
              type: "search",
              queries: [question.text],
              urls: sample.returned ?? [],
            },
          ]
        : [],
      citations: (sample.citations ?? []).map((url) => ({
        url,
        title: "Accounting",
        start: 0,
        end: 0,
      })),
      bodyLinks: [],
      entities: [...new Set(mentions.map((m) => m.name))],
    };
    retained.push({ ...scope, id: answerId, checkId, data });
    extracted.set(answerId, { mentions, ...extractSources(data, capture) });
    if (sample.recommend !== undefined)
      decisions.push({
        ...scope,
        answerId,
        revision: 1,
        position: 1,
        data: {
          name: set.context.company,
          tone: sample.recommend ? "positive" : "negative",
          recommended: sample.recommend,
          excerpt: text,
          model: assessmentModel,
        },
      });
  }

  await owner.db.transaction(async (tx) => {
    await tx.insert(holds).values({
      ...scope,
      id: holdId,
      quoteId: quote.id,
      ownerId: actor.id,
      requestKey: randomUUID(),
      fingerprint: randomUUID(),
      period: required(samples[0]).date.slice(0, 7),
      funding: "customer",
      status: "settled",
      amountMicros: 0,
      units: samples.length,
      expiresAt: new Date(quote.expiresAt),
    });
    await tx.insert(checks).values(jobs);
    await tx.insert(observations).values(observationsToInsert);
    await tx.insert(answers).values(retained);
    await tx.execute(sql`select pedicule.save_analysis(v.id, entry.value, ${MENTION_RULE})
       from jsonb_each(${JSON.stringify(Object.fromEntries(extracted))}::jsonb) entry
       join analysis_versions v on v.answer_id=entry.key::uuid
       where v.workspace_id=${workspaceId} and v.project_id=${projectId} and v.revision=1`);
    if (decisions.length) await tx.insert(judgments).values(decisions);
  });
}

async function catalog(
  actor: CurrentUser,
  scope: Scope,
  company: string,
  product: string,
  page: string,
  texts: string[],
  aliases?: string[],
  awareness?: string[],
  controls?: string[],
) {
  const { workspaceId, projectId } = scope;
  const site = siteService(api, actor, workspaceId, projectId);
  await site.add({ url: new URL(page).origin });
  await site.save({
    company,
    ...(aliases && { brandNames: { aliases, exclusions: [] } }),
    language,
    market,
    timeZone: "UTC",
    products: [product],
    exclusions: [],
    subdomains: [],
    description: "",
    reviewed: true,
  });
  const library = libraryService(api, actor, workspaceId, projectId);
  const { id: buyerId } = await library.saveLabel("buyers", null, {
    name: "Founders",
    evidence: "",
  });
  const { id: topicId } = await library.saveLabel("topics", null, {
    name: product,
    evidence: "",
  });
  const { id: productId } = required((await library.products())[0]);
  if (company === "Acme") await library.saveRival(null, rival("Orbit"));
  await library.importQuestions(
    texts.map((text) => ({
      text,
      buyerId,
      topicId,
      productId,
      language,
      market,
      targetUrl: controls?.includes(text) ? page + "/other" : page,
      journey: awareness?.includes(text) ? "awareness" : "decision",
      intent: "Research",
      source: "csv",
      track: "monitoring",
      constraints: "",
      evidence: "",
    })),
  );
  await library.review({ items: await library.prompts(), status: "approved" });
  return library.freeze();
}

async function alertCase(actor: CurrentUser, delivery: boolean) {
  const agency = workspaceService(api, actor);
  const workspaceId = (await agency.createWorkspace("Alert test")).id;
  const projectId = (await agency.createProject(workspaceId, "Expenses")).id;
  const scope = { workspaceId, projectId };
  const set = await catalog(
    actor,
    scope,
    "Acme",
    "Ledger",
    targetUrl,
    questions,
  );
  const discovery = [0, 1, 2, 4, 5];
  const samples: Sample[] = [];
  const addWeek = (week: number, hits: number, total: number) => {
    const date = new Date(Date.UTC(2026, 0, 1 + week * 7, 12)).toISOString();
    for (let i = 0; i < total; i++) {
      const named = i < hits;
      samples.push({
        date,
        prompt: discovery[i % discovery.length]!,
        text: named ? "Acme" : "Orbit",
        citations: named ? [targetUrl] : [],
      });
    }
    return date;
  };
  const lostCapture = {
    date: "2026-02-11T23:45:00.000Z",
    prompt: 0,
    text: "Orbit",
    capture: { citationsComplete: false },
  };
  if (delivery) {
    addWeek(3, 45, 75);
    addWeek(4, 45, 75);
    addWeek(5, 30, 75);
    samples.push(lostCapture);
    await store(actor, scope, set, "nano-search", market, samples);
    return scope;
  }
  for (let week = 0; week < 3; week++) {
    const date = new Date(Date.UTC(2025, 9, 1 + week * 7, 12)).toISOString();
    for (const prompt of discovery) {
      const repeats = prompt === 0 ? 80 : 5;
      for (let i = 0; i < repeats; i++)
        samples.push({
          date,
          prompt,
          text: i < repeats * (week === 2 ? 0.4 : 0.6) ? "Acme" : "Orbit",
          citations: week === 2 ? [] : [targetUrl],
          capture: { citationsComplete: week !== 2 || i < 40 },
        });
    }
  }
  const weeks = [
    [29, 50],
    [29, 50],
    [21, 50],
    [120, 200],
    [120, 200],
    [80, 200],
  ] as const;
  for (const [week, [hits, total]] of weeks.entries()) {
    const date = addWeek(week, hits, total);
    for (let i = 0; i < 10; i++) {
      samples.push({ date, prompt: 3, text: week === 5 ? "Acme" : "Orbit" });
      if (week === 5)
        samples.push({ date, prompt: 0, text: "Acme", changedSupplier: true });
    }
  }
  samples.push(lostCapture, {
    date: lostCapture.date,
    prompt: 1,
    text: "",
    outcome: "failed",
  });
  await store(actor, scope, set, "nano-search", market, samples);
  await store(actor, scope, set, "nano", market, [
    {
      date: "2026-02-06T12:00:00Z",
      prompt: 1,
      text: "Acme",
      capture: { searchRan: false, citationsComplete: false },
    },
  ]);
  return scope;
}

async function outcomeCase(actor: CurrentUser) {
  const agency = workspaceService(api, actor);
  const workspaceId = (await agency.createWorkspace("Comparison test")).id;
  const projectId = (await agency.createProject(workspaceId, "Bookkeeping")).id;
  const scope = { workspaceId, projectId };
  const prompts = [
    "receipts",
    "expenses",
    "invoices",
    "taxes",
    "mileage",
    "payroll",
    "payments",
    "bills",
    "audits",
    "costs",
    "suppliers",
    "contracts",
    "refunds",
  ].map((term) => "Which accounting tools can track " + term + "?");
  const set = await catalog(
    actor,
    scope,
    "Acme",
    "Bookkeeping",
    targetUrl,
    prompts,
    undefined,
    undefined,
    prompts.slice(8),
  );
  const samples: Sample[] = [];
  for (const [prompt, wording] of prompts.entries()) {
    const control = prompt >= 8;
    const repeats = control ? 10 : 13;
    for (let week = -4; week < 4; week++) {
      const after = week >= 0;
      const date = new Date(
        Date.UTC(2026, 0, 30 + 7 * week + (week === -1 ? 6 : 0), 12),
      ).toISOString();
      const hits = control ? (after ? 6 : 4) : after ? 13 : 6 + (prompt % 2);
      for (let repeat = 0; repeat < repeats; repeat++) {
        const named = repeat * 4 + ((week + 4) % 4) < hits;
        samples.push({
          prompt,
          wording,
          date,
          text: named ? "Acme tracks expenses." : "Orbit tracks expenses.",
          citations: !control && named ? [targetUrl] : [],
        });
      }
    }
  }
  await store(actor, scope, set, "google-overview", market, samples);
  const promptIds = set.questions
    .filter((q) => q.targetUrl === targetUrl)
    .map((q) => q.id);
  return { ...scope, promptIds, url: targetUrl };
}

async function insightCase(actor: CurrentUser, scenario: string) {
  const agency = workspaceService(api, actor);
  const workspaceId = (await agency.createWorkspace("Insights test")).id;
  const projectId = (await agency.createProject(workspaceId, "Accounting")).id;
  const scope = { workspaceId, projectId };
  const prompts = [
    "Which bookkeeping tools let me track spending?",
    "How do I record receipts online?",
    "Which tools import my business expenses?",
    "How do I track travel expenses?",
    "Can I categorize card expenses automatically?",
    "Which app tracks expenses by project?",
    "How do I log recurring expenses?",
    "What software tracks expenses for teams?",
    "Where can I read the privacy policy?",
    "How does the app handle data deletion?",
  ];
  const set = await catalog(
    actor,
    scope,
    "Acme",
    "Expense tracking",
    targetUrl,
    prompts,
    undefined,
    scenario === "journey" ? prompts.slice(0, 2) : undefined,
  );
  const size = required(
    new Map([
      ["groups", 30],
      ["publisher", 20],
      ["large", 50],
      ["small", 4],
      ["lost", 15],
      ["journey", 12],
    ]).get(scenario),
  );
  const promptsPerDay =
    scenario === "groups" ? 10 : scenario === "journey" ? 4 : 3;
  const samples: Sample[] = Array.from({ length: size }, (_, i) => {
    const prompt = i % promptsPerDay;
    const ago =
      scenario === "lost"
        ? 4 - Math.floor(i / 3)
        : Math.floor(i / promptsPerDay) % 4;
    const date = new Date(Date.now() - (ago + 1) * 86400000).toISOString();
    const sample = { date, prompt, wording: required(prompts[prompt]) };
    const text = "Acme and Orbit track expenses.";
    if (scenario === "groups" || (scenario === "journey" && prompt < 2))
      return { ...sample, text: "A bookkeeping tool can track expenses." };
    if (scenario === "journey") return { ...sample, text };
    if (scenario === "publisher")
      return {
        ...sample,
        text: i < 12 ? "Orbit tracks spending." : "Compare expense trackers.",
        citations: ["https://magazine.invalid/guide"],
      };
    if (scenario === "lost")
      return { ...sample, text, citations: i < 6 ? [targetUrl] : [] };
    const citations = [
      "https://orbit.invalid/expenses",
      "https://orbit.invalid/guide",
    ];
    if (i < (scenario === "large" ? 20 : 2)) citations.push(targetUrl);
    return { ...sample, text, citations };
  });
  await store(actor, scope, set, "nano-search", market, samples);
  return scope;
}

async function initializeSources(
  actor: CurrentUser,
  citationDate: string | undefined,
  omissionDate: string | undefined,
) {
  const agency = workspaceService(api, actor);
  const workspaceId = (await agency.createWorkspace("Source test")).id;
  const projectId = (await agency.createProject(workspaceId, "Accounting")).id;
  const otherId = (await agency.createProject(workspaceId, "Separate project"))
    .id;
  const scope = { workspaceId, projectId };
  const set = await catalog(
    actor,
    scope,
    "Acme",
    "Books",
    targetUrl,
    questions.slice(0, 3),
    ["OldLedger"],
  );
  const article = "https://magazine.invalid/guide";
  await store(actor, scope, set, "nano-search", market, [
    {
      date: "2026-01-01T12:00:00Z",
      prompt: 0,
      text: "Accounting software for small teams.",
      returned: ["https://reports.invalid/archive"],
    },
    {
      date: (omissionDate ?? "2026-01-02") + "T12:00:00Z",
      prompt: 0,
      text: "Orbit offers bookkeeping for freelancers.",
      citations: [
        article + "?utm_source=chatgpt#top",
        "https://magazine.invalid/tools",
        article,
      ],
      returned: ["https://uncited.invalid/promotion", article],
    },
    {
      date: (citationDate ?? "2026-01-03") + "T12:00:00Z",
      prompt: 1,
      text: "Acme and Orbit support bank reconciliation.",
      citations: [targetUrl, "https://orbit.invalid/pricing"],
    },
    {
      date: "2026-01-04T12:00:00Z",
      prompt: 2,
      text: "Choose an expense tracker.",
      citations: ["https://uncited.invalid/incomplete"],
      capture: { citationsComplete: false },
    },
  ]);
  return { ...scope, otherId };
}

async function finishSource(
  actor: CurrentUser,
  taskId: string,
  example: string,
) {
  const { rows } = await owner.db.execute<{ url: string }>(sql`
    select i.input->>'url' as url from page_inspections i join tasks t on t.id=i.task_id
    where i.task_id=${taskId} and t.requester_id=${actor.id}
  `);
  const { url } = required(rows[0]);
  const observedAt = new Date().toISOString();
  const moved = example === "moved";
  const finalUrl = moved ? "https://reports.invalid/new-guide" : url;
  const excerpt = required(
    new Map([
      ["alias", "OldLedger offers tools for freelancers."],
      ["omission", "Compare bookkeeping software for growing companies."],
      ["unavailable", "Access unavailable."],
      ["owned", "Acme supports automatic bank reconciliation."],
      ["moved", "Acme now reconciles transactions in multiple currencies."],
      ["rival", "Orbit imports transactions from bank statements."],
    ]).get(example),
  );
  const data = pageAudit.parse({
    originalUrl: url,
    observedAt,
    paidEvidence: null,
    finalUrl,
    status: example === "unavailable" ? "blocked" : "ready",
    reason: example === "unavailable" ? "blocked" : null,
    httpStatus: example === "unavailable" ? 403 : 200,
    title: "Accounting tools",
    excerpt,
    fingerprint: createHash("sha256").update(excerpt).digest("hex"),
    canonicalUrl: finalUrl,
    language: "en",
    headings: ["Accounting tools"],
    redirects: moved
      ? [{ from: url, to: finalUrl, status: 301, observedAt }]
      : [],
    checks: [
      {
        key: "canonical",
        label: "Canonical URL",
        state: "pass",
        evidence: finalUrl,
      },
    ],
    score: 100,
    internalLinks: moved ? ["https://reports.invalid/support"] : [],
    sitemap: moved ? ["https://reports.invalid/help"] : [],
    boundary: "One article and its sitemap.",
    articleStatus:
      example === "unavailable"
        ? "unknown"
        : example === "alias"
          ? "correction"
          : excerpt.includes("Acme")
            ? "included"
            : "verified_omission",
    articleEvidence: excerpt,
    renderingRequired: false,
  });
  const result = await owner.db.execute<{ saved: boolean }>(sql`
    select pedicule.finish_page(${taskId},pedicule.claim_job(${taskId},'website'),${JSON.stringify(data)}::jsonb) as saved
  `);
  if (!result.rows[0]?.saved) throw new Error("Inspection failed");
}

async function initializeCompetitors(actor: CurrentUser) {
  const agency = workspaceService(api, actor);
  const workspaceId = (await agency.createWorkspace("Competitor test")).id;
  const projectId = (await agency.createProject(workspaceId, "Accounting")).id;
  const scope = { workspaceId, projectId };
  const set = await catalog(
    actor,
    scope,
    "Acme",
    "Books",
    targetUrl,
    questions.slice(0, 3),
  );
  const { productId } = required(set.questions[0]);
  const day = (date: string) => "2026-01-" + date + "T12:00:00Z";
  await store(actor, scope, set, "nano-search", market, [
    { date: day("01"), prompt: 2, text: "**Beacon** supports payroll." },
    {
      date: day("04"),
      prompt: 0,
      text: "Top two:\n1. **Beacon**\n2. Acme\nAcme Pro costs $19 per month. Acme’s Pro plan is $19/month.",
      returned: ["https://beacon.invalid/guide"],
    },
    {
      date: day("05"),
      prompt: 1,
      text: "**Beacon**\nBeacon Pro costs $21/month.",
    },
    {
      date: day("06"),
      prompt: 2,
      text: "Orbit handles receipts.",
      citations: ["https://beacon.invalid/pricing"],
    },
    { date: day("07"), prompt: 2, text: "**Quartz** handles payroll." },
    { date: day("08"), prompt: 2, text: "Acme Basic costs $9/month." },
    { date: day("15"), prompt: 0, text: "Acme’s Pro plan is $19/month." },
    { date: day("25"), prompt: 0, text: "Acme Pro costs $19/month." },
    { date: day("26"), prompt: 1, text: "", outcome: "failed" },
  ]);
  return { ...scope, productId };
}

async function initialize(actor: CurrentUser, dashboards: boolean) {
  const agency = workspaceService(api, actor);
  const workspaceId = (await agency.createWorkspace("Report test")).id;
  const projectId = (await agency.createProject(workspaceId, "Accounting")).id;
  const otherId = (await agency.createProject(workspaceId, "Retained answers"))
    .id;
  const scope = { workspaceId, projectId };
  const set = await catalog(
    actor,
    scope,
    "Acme",
    "Books",
    targetUrl,
    questions.slice(0, 3),
  );
  const samples = initialSamples();
  await store(
    actor,
    scope,
    set,
    "google-overview",
    market,
    dashboards ? samples.filter(({ date }) => date < "2026-02") : samples,
  );
  const replay = { workspaceId, projectId: otherId };
  const previous = await catalog(
    actor,
    replay,
    "GitHub Pages",
    "Static sites",
    githubArticle,
    [github.question],
  );
  await store(actor, replay, previous, github.route.id, market, [
    {
      date: github.answer.observedAt,
      prompt: 0,
      text: github.answer.text,
      retained: github,
    },
  ]);
  const { productId, topicId, buyerId } = required(set.questions[0]);
  const promptId = required(
    set.questions.find((q) => q.text === questions[0]),
  ).id;
  const ids = { ...scope, otherId, topicId, productId, promptId, buyerId };
  if (!dashboards) return ids;

  const library = libraryService(api, actor, workspaceId, projectId);
  const { id: secondBuyerId } = await library.saveLabel("buyers", null, {
    name: "Finance leads",
    evidence: "",
  });
  const base = {
    buyerId,
    topicId,
    productId,
    targetUrl,
    language,
    market,
    journey: "decision",
    intent: "Research",
    source: "manual",
    track: "monitoring",
    constraints: "",
    evidence: "",
  } as const;
  const invoices = await library.create({
    ...base,
    buyerId: secondBuyerId,
    text: required(questions[4]),
  });
  const canadian = await library.create({
    ...base,
    market: "Canada",
    text: required(questions[5]),
  });
  await library.review({ items: [invoices, canadian], status: "approved" });
  await library.create({
    ...base,
    source: "variant",
    track: "experiment",
    constraints: "Under $25",
    text: "Which accounting tools cost less than $25?",
  });
  const mixed = await library.freeze();
  const date = "2026-02-01T12:00:00Z";
  const miss = {
    date,
    prompt: 1,
    text: "Orbit automatically reconciles monthly transactions.",
    citations: ["https://orbit.invalid/reconcile"],
    returned: ["https://orbit.invalid/guide"],
  };
  await store(actor, scope, mixed, "google-overview", market, [
    { date, prompt: 0, text: "Acme supports freelancers." },
    miss,
    miss,
    { date, prompt: 4, text: "Acme tracks contractor invoices." },
  ]);
  await store(actor, scope, mixed, "nano-search", market, [
    { date, prompt: 0, text: "I recommend Acme." },
    { date, prompt: 0, text: "Acme offers automatic imports." },
    miss,
    miss,
  ]);
  await store(actor, scope, mixed, "nano-search", "Canada", [
    { date, prompt: 5, text: "Acme supports Canadian accounts." },
  ]);
  return { ...ids, secondBuyerId };
}

async function lateAnswer(actor: CurrentUser, scope: Scope) {
  const library = libraryService(
    api,
    actor,
    scope.workspaceId,
    scope.projectId,
  );
  const set = await library.getSet(required((await library.sets())[0]).id);
  if (set.context.hostname !== "reports.invalid" || set.version !== 2)
    throw new Error("Expected a dedicated dashboard project");
  await store(actor, scope, set, "nano-search", market, [
    {
      date: "2026-02-01T13:00:00Z",
      prompt: 0,
      text: "Acme is suitable for freelancers.",
    },
  ]);
}

async function extend(actor: CurrentUser, scope: Scope) {
  const library = libraryService(
    api,
    actor,
    scope.workspaceId,
    scope.projectId,
  );
  const old = await library.getSet(required((await library.sets())[0]).id);
  if (old.context.hostname !== "reports.invalid" || old.version !== 1)
    throw new Error("Expected a dedicated report project");
  const date = "2026-01-04T12:00:00Z";
  await store(actor, scope, old, "google-overview", market, [
    { date, prompt: 0, text: "Acme" },
    { date, prompt: 1, text: "Acme", changedSupplier: true },
  ]);
  await library.saveRival(null, rival("Juniper"));
  const { buyerId, topicId, productId } = required(old.questions[0]);
  const branded = await library.create({
    buyerId,
    topicId,
    productId,
    targetUrl,
    text: required(questions[3]),
    language,
    market,
    journey: "decision",
    intent: "Research",
    source: "manual",
    track: "monitoring",
    constraints: "",
    evidence: "",
  });
  await library.review({ items: [branded], status: "approved" });
  await store(actor, scope, await library.freeze(), "google-overview", market, [
    { date, prompt: 2, text: "Juniper or Acme" },
    { date, prompt: 3, text: "Acme" },
  ]);
}

try {
  const [actorId, workspaceId, projectId, action] = process.argv.slice(2);
  const [user] = await owner.db
    .select()
    .from(authSchema.user)
    .where(eq(authSchema.user.id, required(actorId)));
  const actor = required(user);
  if (workspaceId === "stage22") {
    console.log(
      JSON.stringify(await alertCase(actor, projectId === "delivery")),
    );
  } else if (workspaceId === "stage21") {
    console.log(JSON.stringify(await outcomeCase(actor)));
  } else if (workspaceId === "stage20") {
    console.log(JSON.stringify(await insightCase(actor, required(projectId))));
  } else if (workspaceId === "single-miss") {
    console.log(
      JSON.stringify(
        await initializeSources(actor, undefined, required(projectId)),
      ),
    );
  } else if (workspaceId === "sources") {
    if (projectId && action) await finishSource(actor, projectId, action);
    else
      console.log(
        JSON.stringify(await initializeSources(actor, projectId, undefined)),
      );
  } else if (workspaceId && projectId) {
    const scope = { workspaceId, projectId };
    if (action === "late") await lateAnswer(actor, scope);
    else await extend(actor, scope);
  } else if (workspaceId === "competitors")
    console.log(JSON.stringify(await initializeCompetitors(actor)));
  else
    console.log(
      JSON.stringify(await initialize(actor, workspaceId === "insights")),
    );
} finally {
  await Promise.all([api.close(), owner.close()]);
}
