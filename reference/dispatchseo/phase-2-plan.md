# Pedicule Phase 2 rebuild plan

**Status** · [Stage 25A](README.md#stage-25a-validation), [Stage 25B](README.md#stage-25b-validation), [Stage 25C](README.md#stage-25c-validation), [Stage 26](README.md#stage-26-validation), [Stage 27A](README.md#stage-27a-validation) and [Stages 27B–27D](README.md#stages-27b-through-27d-validation) passed local validation on `phase2-rebuild` from the Stage 24 checkpoint. [Stage 28](README.md#stage-28-validation) passed live read and recovery checks on Magnify. A temporary site and separate Google grant passed property creation, ownership verification, sitemap submission and download, and provider-side revocation. [Stages 29A and 29B](README.md#stages-29a-and-29b-validation) passed local validation using live GPT-5.4 mini and DataForSEO requests. Jev was tested offline. [Stages 30A–30H](README.md#stages-30a-through-30h-validation) passed two fresh local research replays. The historical 851-row comparison remains open. [Stage 31](README.md#stage-31-validation) passed local queue, scheduling and recovery checks. Live confirmation of three zero-impression articles remains untriggered. [Stages 32 and 33](README.md#stages-32-and-33-validation) produced a new Magnify draft, an existing-page update and an agent submission in local projects. OpenAI batch recovery passed. Anthropic batch execution remains unverified live. Docker ran locally. Remote Agent37 execution remains unverified. GitHub OAuth used the existing installation. Fresh installation, organization approval and public webhook delivery remain unverified on GitHub. Production remains unchanged.

[Stage index](#stage-index) · [Reference comparison](README.md) · [Missing behaviors](missing.md) · [Magnify evidence](magnify.md) · [Schema review](#schema-review) · [Stage acceptance](#stage-acceptance) · [Previous stage mapping](#previous-stage-mapping)

## Starting point

| Checkpoint | Revision |
| --- | --- |
| Completed Stage 24 with REST, CLI and MCP | [16e40a5](https://github.com/karthiknadar1204/pedicule-revamp/commit/16e40a5e94e0613c4dfd152c17e4036b3ab405f2) |
| First previous Stage 25 implementation | [4311e29](https://github.com/karthiknadar1204/pedicule-revamp/commit/4311e297d9cbfcbc2bbd4907b86b52f07a07e0f0) |
| Last previous Phase 2 implementation | [eb02110](https://github.com/karthiknadar1204/pedicule-revamp/commit/eb0211028e2b313f73226e0d75395ebec087c41b) |
| Permanent comparison of the previous implementation | [f3236b3](https://github.com/karthiknadar1204/pedicule-revamp/commit/f3236b3c0d83335b7e7154cbffa6a402f6c7b308) |
| DispatchSEO source specification | [3926fea](https://github.com/NeoZi12/dispatchseo/tree/3926fea583125148786e5f0df4cbe95847fe0dc5) |

The previous Phase 2 added 150 implementation commits and 27 database migrations after Stage 24. Preserve that work for comparison and selectively recover proven components.

### Restart sequence

1. Preserve the current implementation on an archive branch. Save the five outstanding local edits separately. They concern discovery, idea inventory, opportunities, the research cycle and research topics.
2. Start the rebuild in a separate branch and worktree based on `16e40a5`. Bring across this plan and the complete `reference/dispatchseo/` directory. Keep the existing branch history available.
3. Use an isolated development database, Redis namespace and worker configuration. Preserve Magnify's real data and prevent existing schedules from running twice.
4. Restore the later BYOK and user interface improvements selectively. Verify each dependency before bringing it across.
5. Run the complete Phase 1 regression suite, including authentication, tenant isolation, provider access, monitoring, reporting, REST, CLI and MCP.
6. Before switching over, verify both a clean installation and an upgrade from a copy of the current database. Reconcile existing schedules, provider receipts, pending work and customer records.

**Database boundary.** Stage 24 ends at `0032_agent_access.sql`. The previous Phase 2 runs from `0033_website_intelligence.sql` through `0059_immutable_research_attempts.sql`. Some migrations changed Phase 1 authorization, monitoring and scheduling. A Git rollback leaves the database unchanged. Keep the applied migration history intact, avoid reusing migration numbers and never run the old application against the current live database during the rebuild.

## Product experience

The customer signs in, adds a website, connects GitHub, connects Google Search Console and optionally GA4, connects AI and DataForSEO credentials, and enables automation.

Pedicule then understands the business, website, existing content and repository. It discovers buyer searches, measures demand and competition, prioritizes topics, researches evidence, writes and illustrates articles, verifies quality, builds native pages, publishes through GitHub, checks the live deployment and uses subsequent performance to guide future work.

| Area | Agreed behavior |
| --- | --- |
| Publishing | GitHub only. Support automatic publishing under the project's permissions and optional owner review. |
| Funding | Bring your own key (BYOK). No platform billing, trials or credits. Retain provider receipts, actual usage and duplicate-charge prevention. |
| Customer input | Infer keywords, topics, tone, author where reliable and editorial constraints. Allow optional owner corrections. |
| AI | Configurable models by task. GPT-5.4 mini is the initial default. Support structured judgments and provider fallback. |
| Search intelligence | DataForSEO and Search Console, with GA4 where connected. |
| Application | Turborepo, Next.js, Hono on Bun, Drizzle, Neon PostgreSQL and Better Auth. |
| Background execution | Inngest coordinates Phase 2. Retain Redis and BullMQ for existing Phase 1 processing. |
| Sandboxes | Local Docker for testing. Keep Agent37 available as an optional remote adapter. |
| UI | shadcn components, minimal navigation, persistent right-side drawers and confirmation dialogs. |
| Monitoring | Preserve Phase 1 visibility monitoring, insights, outcomes, reports and alerts. |

## What to retain and rewrite

### Retain from Stage 24

- Authentication, workspace and project isolation, website ownership verification and project settings.
- Buyer questions, AI checks, assistant monitoring, brand mentions, citations, competitors and visibility metrics.
- Google connections, traffic and crawler analytics, insights, decisions, actions and outcomes.
- Reports, alerts, REST, CLI, MCP, scoped access and activity history.

### Recover selectively from the previous Phase 2

| Area | Candidate components |
| --- | --- |
| Website | Sitemap parsing, extraction, URL scope, redirects, resumable crawling, browser rendering and screenshots |
| GitHub | Installation authorization, scoped tokens, signed events, repository inspection, commit pinning and restricted file changes |
| Search | DataForSEO adapters, response parsing, provider receipts, Google URL inspection and search health calculations |
| BYOK | Credential encryption, verification, rotation, model selection and receipt reconciliation |
| Execution | Inngest configuration, recovery tests, Docker execution, filtered archives and cleanup |
| UI | [Right-side drawers and tabs](https://github.com/karthiknadar1204/pedicule-revamp/commit/224e7953f152e6984bfcbb78f51b2ff830e2a4e5), mobile behavior and dashboard improvements |
| Tests | Existing integration scenarios, direct DispatchSEO comparisons, browser coverage and failure recovery cases |

### Rewrite

| Area | Change |
| --- | --- |
| Onboarding | Give setup, connection readiness and activation one consistent progression. |
| Research | Replace competing execution paths with one progressive research workflow. |
| Selection | Separate numerical qualification, purchasing, competition ranking, queue admission and writer eligibility. |
| Inventory | Use one definition of capacity, priority, topic history and destination reservations. |
| Planning | Create the detailed outline only after fresh evidence research. |
| Writing | Use shared eligibility for managed and agent work, rich article structures and durable model tasks. |
| Verification | Implement the full editorial checks, bounded repairs and revision-specific approvals. |
| Native delivery | Persist verified website conventions and follow the article beyond the pull request to the live page. |
| Dashboard | Expose customer decisions, progress and recovery actions through a small set of views. |

## Execution architecture

Website discovery → business profile → repository analysis → Google intelligence → research decision → progressive keyword research → audience qualification → competition analysis → topic prioritization → inventory → writing scheduler → evidence → plan → article → editorial review → native implementation → sandbox build → GitHub publication → live verification → performance monitoring → future research.

| System | Responsibility |
| --- | --- |
| Next.js | Display shared results and customer controls. |
| Hono | Authenticate, authorize and expose shared operations. |
| Shared TypeScript modules | Own business rules and decisions used by the dashboard, API, CLI, MCP and workers. |
| PostgreSQL | Preserve business state, evidence, history, receipts, uniqueness and data integrity. |
| Inngest | Schedule Phase 2 work, coordinate durable steps, retry, cancel and resume. |
| Redis and BullMQ | Continue existing Phase 1 background work. |
| Docker and optional Agent37 | Build and inspect customer websites in isolation. |
| GitHub App | Enforce repository access and carry out authorized publication. |
| AI and DataForSEO providers | Perform model tasks and supply measured search observations. |

Keep one execution owner for each Phase 2 operation. Avoid parallel scheduling decisions in SQL triggers, API polling loops, workers, frontend controls and MCP handlers. Preserve identical eligibility decisions across all entry points.

**DispatchSEO source** · [Autopilot](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/index.ts) · [Scheduler](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/scheduler.ts) · [Writer execution](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/runs.ts) · [Background jobs](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/jobs.ts)

## Schema review

**Review the existing tables before every stage. Default to no schema change when the existing model already represents the required behavior.**

1. Identify what must survive a restart and why. Separate durable business records from derived values, transient workflow steps and UI state.
2. Inspect existing tables, columns, relationships, constraints, indexes and access policies. Identify the authoritative record for each fact.
3. Compare reuse, a query or derived view, extending an existing table and adding a table. Prefer the simplest design that preserves correctness and tenant isolation.
4. For each proposed table or relationship, explain the entity, lifecycle, ownership, cardinality, access patterns, retention and why existing storage is inadequate. Check whether a uniqueness constraint or index solves the problem.
5. Avoid copying status, eligibility, counts or provider charges across multiple tables. Keep historical snapshots only when the original evidence, revision or receipt must remain reproducible.
6. Let Inngest track execution. Keep business rules in shared TypeScript. Use PostgreSQL constraints and transactions for integrity. Avoid unnecessary triggers, stored procedures and abstractions.
7. Include the schema decision in the stage review, even when no migration is needed. For migrations, verify existing data, scope, upgrade behavior and recovery before rollout.

## Stage acceptance

The [permanent comparison](README.md) records 348 decisions against the previous implementation. Its initial classification was 43 missing, 184 partial, 80 different, six unverified, 21 aligned, four excluded and ten deferred. These counts describe historical evidence. Reassess applicable records against the rebuild. Extend the comparison for later stages.

For every stage, follow the same process.

1. **Trace the reference.** Follow the actual entry point, callers, database reads and writes, configuration flags, model prompts, provider requests, fallback paths, UI state and next operation. Distinguish hosted, agent, optional and legacy behavior.
2. **Define expected behavior.** Associate each comparison ID with its inputs, expected decision, output, failure behavior, acceptance check and any intentional product difference. Complete the schema review.
3. **Establish the reference result.** Run executable DispatchSEO functions with the same controlled inputs. For database-dependent behavior use isolated databases and real integration paths. Compare the first divergence before filtering either result set.
4. **Implement the operation.** Use the agreed stack and shared rules. Preserve the reference revision and source links. Keep customer-specific data out of business logic.
5. **Verify the outcome.** Exercise normal and empty inputs, invalid data, duplicates, interruption, provider failures, revocation and workspace isolation. Use integrated tests with real services. Compare recorded evidence and independently generated live results for AI decisions. Assess usefulness, accuracy and judgment separately from exact wording.
6. **Update the comparison.** Record the implementation commit, reference revision, tests executed, observed result, intentional differences and unresolved verification. Commit and push regularly during implementation.

Use localhost in Brave with Magnify's real data for applicable customer flows. Verify desktop and mobile layouts. Test unrelated businesses where behavior should generalize. Run Phase 1 regressions. For background work, interrupt real workers and reconcile receipts before any retry.

A stage remains open while an applicable requirement is missing, partial or unverified. Explain deliberate differences and name the destination stage for deferred work. Separate source inspection, replay, isolated live execution and verified deployment in the evidence.

## Stage index

| Stage | Stage |
| --- | --- |
| [25 · Foundation and website intelligence](#stage-25-foundation-and-website-intelligence) | [35 · Native website implementation](#stage-35-native-website-implementation) |
| [26 · Automated customer onboarding](#stage-26-automated-customer-onboarding) | [36 · GitHub publication lifecycle](#stage-36-github-publication-lifecycle) |
| [27 · GitHub and native website understanding](#stage-27-github-and-native-website-understanding) | [37 · Live verification and indexing](#stage-37-live-verification-and-indexing) |
| [28 · Google Search intelligence](#stage-28-google-search-intelligence) | [38 · Content performance and outcomes](#stage-38-content-performance-and-outcomes) |
| [29 · Provider execution and keyword intelligence](#stage-29-provider-execution-and-keyword-intelligence) | [39 · Existing page improvements](#stage-39-existing-page-improvements) |
| [30 · Autonomous research and opportunity discovery](#stage-30-autonomous-research-and-opportunity-discovery) | [40 · Continuous autonomous operation](#stage-40-continuous-autonomous-operation) |
| [31 · Content inventory, queue and automation](#stage-31-content-inventory-queue-and-automation) | [41 · Trends and backlink opportunities](#stage-41-trends-and-backlink-opportunities) |
| [32 · Evidence-based article research](#stage-32-evidence-based-article-research) | [42 · Interactive website tools](#stage-42-interactive-website-tools) |
| [33 · Article planning, writing and illustration](#stage-33-article-planning-writing-and-illustration) | [43 · Reports, alerts and complete agent access](#stage-43-reports-alerts-and-complete-agent-access) |
| [34 · Editorial verification and repair](#stage-34-editorial-verification-and-repair) | [44 · Final integrated validation](#stage-44-final-integrated-validation) |

[Previous stage mapping](#previous-stage-mapping) · [Frontend](#frontend-throughout-phase-2) · [Completion checklist](#completion-checklist-for-each-stage)

## Stage 25. Foundation and website intelligence

### 25A. Restore the clean baseline

Restore Stage 24 in isolation. Recover BYOK, provider connection management and drawer-based UI improvements. Remove platform trial allowances. Recheck authentication, credential protection, authorization, project isolation and existing agent access.

**Acceptance** · Phase 1 regression tests pass. Magnify's monitoring history remains recoverable. No platform-funded requests are possible. Google connections, REST, CLI and MCP work under the original project boundaries.

### 25B. Workflow infrastructure

Set up Inngest, persistent execution, durable checkpoints, resource-level concurrency, cancellation, idempotent provider calls, failure recovery, receipt storage and project activity history. Preserve the original operation identity across retries.

**Acceptance** · Terminate workers before a provider call, after acceptance and after storing a result. Completed steps remain complete. Unfinished steps resume once. Reconcile uncertain charges before reissuing work. Duplicate events produce no duplicate effects. A failed project leaves other projects able to proceed.

**References** · [Jobs](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/jobs.ts) · [Writer runs](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/runs.ts) · [Execution comparison](34.6-durable-execution-and-sandboxes.md)

### 25C. Website crawling and understanding

Retain ownership verification, crawler primitives, screenshots, URL normalization and scope restrictions. Rewrite scheduling, classification, business understanding, profile generation, repository fallback and automatic refresh.

- Follow sitemaps and navigation with the reference traversal, limits and recovery behavior. The default reference crawl covers up to 150 pages.
- Identify the homepage, products, services, pricing, features, documentation, articles and existing subjects.
- Capture navigation, internal links, metadata, structured data, language, branding, visual design and product claims.
- Infer the business, customers, problems solved, offerings, differentiation and writing style. Attach supporting evidence to material claims.
- Refresh changed content and recover from blocked pages. Use verified repository evidence when available through Stage 27.

**Acceptance** · Inspect Magnify and unrelated businesses. Verify factual accuracy without site-specific logic. Exercise an unreachable homepage, partial blocking, changed product information and a restart during traversal. Recheck repository fallback when Stage 27 is connected.

**References** · [Crawler](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/site-crawl.ts) · [Site profile](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/profile.ts) · [Crawl handler](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/job-handlers/crawl.ts) · [Website comparison](25-website-intelligence.md)

## Stage 26. Automated customer onboarding

Present five steps. Enter the website, connect GitHub, connect Google, connect providers and enable automation. Perform available background work throughout setup.

- Qualify the website and detect existing projects.
- Infer the business profile, website age, country and language.
- Resume interrupted onboarding and reuse authorized connections.
- Show connection and publishing readiness, launch once and surface first-article progress.
- Allow optional factual corrections and editorial preferences. Do not require keywords, article ideas, outlines, competitors or exclusions.

**Acceptance** · Complete a new project and close the browser at each intermediate step. Verify return state, existing installations, missing Google properties, repeated activation and refresh. Each activation must lead to one workflow. Recheck the live integration handoffs as Stages 27–29 become available.

**References** · [Setup flow](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/setup-flow.ts) · [Onboarding](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/onboarding/page.tsx) · [Launch handler](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/job-handlers/launch.ts) · [Onboarding comparison](26-onboarding-and-activation.md)

## Stage 27. GitHub and native website understanding

### 27A. GitHub connection

Recover the GitHub App integration. Support existing and new installations, repository selection, automatic selection of the sole valid repository, approval callbacks, updates, revocation, reconnection, relocation and recovery from a wrong selection.

### 27B. Repository identification

Match the website to the repository using domains, deployment information, headings, navigation, public assets, routes, product names, repository configuration and monorepo structure. Check the real inspection caller supplies all the available evidence, including website assets.

### 27C. Website implementation

Identify the framework, application directory, package manager, build command, routing, blog directories, Markdown and MDX conventions, structured stores, shared components and article templates. Inspect typography, colors, styling, layout, metadata, Open Graph generation, sitemap, image handling and internal links. Retain verified conventions and invalidate affected findings when the repository changes.

### 27D. Sandbox infrastructure

Pin the source commit, filter the archive and exclude secrets and private configuration. Install dependencies in isolation, build the unchanged website, start a preview, inspect routes, capture desktop and mobile screenshots and clean up. Test locally with Docker. Keep Agent37 optional.

**Acceptance** · Use Magnify's actual `magify` repository. Reject an unrelated repository, identify the real article implementation, build the unchanged source and render an existing article. Compare both viewport sizes with production. Test permission changes, reconnection, worker interruption and cleanup.

**References** · [GitHub App](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/github-app.ts) · [Website match](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/repo-site-check.ts) · [Repository fallback](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/repo-site-read.ts) · [Blog storage](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/blog-store.ts) · [Repository publisher](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/repo-publish.ts) · [GitHub comparison](27-github-connection-and-repository-analysis.md)

## Stage 28. Google Search intelligence

Extend the existing Google integration.

- Match properties automatically, recover missing selections and support property creation when authorized.
- Import historical and daily data, provisional dates, hourly readings and rolling 24-hour results where available.
- Track query, page and query-page history, ranking movements, click-through gaps, decay and cannibalization.
- Inspect URLs, monitor sitemap freshness and support authorized resubmission.
- Establish page-level performance history and show progress before the first search impression. A site with no traffic can still enter research.

**Acceptance** · Compare Magnify with Search Console using the same property, dates, country, search type and freshness. Verify pagination, incomplete intervals, missing dates, revoked credentials and reconnection. Keep Morrow GA4 testing in a separate project until Magnify has a matching stream.

**References** · [Search Console](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/gsc.ts) · [Hourly collection](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/cron/hourly-gsc/route.ts) · [Refresh detection](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/refresh-detect.ts) · [Google comparison](28-google-search-intelligence.md)

## Stage 29. Provider execution and keyword intelligence

### 29A. AI execution

Use configurable model routing and project-owned keys. Separate task responsibilities.

| Role | Responsibility |
| --- | --- |
| Extractor | Extract information from sources. |
| Researcher | Understand markets and discover topics. |
| Judge | Answer identified questions and supply probability judgments. |
| Planner | Design an article structure. |
| Writer | Generate the article. |
| Patcher | Repair identified problems. |
| Illustrator | Produce visual material. |

DispatchSEO uses Typesafe Jev for structured judgments with a model fallback. Implement individually identified questions, probability responses, validation, missing-answer handling, fallback, retry rules and judgment history. Support the initial GPT-5.4 mini route and direct Jev integration. Compare the provider decisions independently, including error cases.

### 29B. DataForSEO

Recover provider adapters and receipt parsing. Implement credential readiness, balance checks, keyword overview, volume, suggestions, related searches, bulk difficulty recovery, domain strength and search result snapshots. Support competitor rankings, rank history, scheduled sweeps, deep confirmation, pending task collection, caching and actual cost accounting.

**Acceptance** · Reconcile real provider responses with the dashboard. Distinguish unknown difficulty from zero. Verify positions 10, 11 and 32 in first-page counts. Compare cached and fresh results, repeat collection of a paid task and isolate countries and languages. Test key rotation, rejection and missing model answers.

**References** · [Writer models](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/models.ts) · [DataForSEO](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo.ts) · [Ranking tasks](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo-tasks.ts) · [Provider comparison](34.7-provider-access-and-model-routing.md) · [Keyword comparison](29-keyword-research-and-rank-tracking.md)

## Stage 30. Autonomous research and opportunity discovery

Implement the complete research workflow here. Use the same operations for the dashboard, scheduled runs and agents.

### 30A. Research readiness

Check configuration, business profile, existing inventory, covered topics, prior refusals, previously measured terms, unmet inventory needs and whether a new provider purchase is justified.

### 30B. Search Console opportunities

Consider existing organic demand before buying additional data. Evaluate query history, impressions, ranking position, current pages, exposure duration and the share of inventory attributable to Search Console.

### 30C. Model-first discovery

Give the model the business profile, products, audience, country, language, existing topics, exhausted searches, observed demand and actual website capabilities. The default reference path proposes up to 30 specific searches. Measure them through DataForSEO before deciding whether expansion is needed.

### 30D. Progressive research

Follow the reference's order of operations, eligibility, cache checks, recovery rules and stopping conditions. Keep default and optional V2 policies distinguishable.

| Decision | Default reference behavior |
| --- | --- |
| Initial minimum monthly volume | 50 |
| First relaxed minimum | 20 |
| Second relaxed minimum | 10 |
| Difficulty relaxation | Five additional points |
| Initial model proposals | Up to 30 |
| Initial seed expansion | Up to eight seeds, adjusted for the inventory deficit |
| Wider expansion | Up to three seeds per group |
| Bulk difficulty recovery | Up to 200 terms |
| Ranking shortlist | Up to 12, subject to remaining need and spend conditions |
| Wider-search stop | US$0.25 |
| Research request sizing ceiling | US$0.30 |

Reproduce the conditions around these values, including cache reuse, previous empty runs, unknown difficulty, partial receipts, unproductive seeds and optional shadow comparison. These amounts guide research efficiency. They do not create platform billing or trial limits.

### 30E. Independent AI qualification

| Measurement | Numerical acceptance |
| --- | --- |
| Audience fit | At least 0.70 |
| Evergreen potential | At least 0.50 |
| Competitor promotion | Below 0.50 |
| Intent | Informational or commercial |

Count numerical passes independently. Keep editorial recommendations, product quotations, article outlines and valid edit destinations for their appropriate later checks. Preserve separate reasons for judgment failure, model deferral and insufficient evidence.

### 30F. Competition analysis

Compare the exact ordered shortlist before buying ranking snapshots. Evaluate page-one incumbents, forums, discussion sites, outdated information, AI Overviews and search intent. Calculate opportunity strength and apply topic priority. Compare the ordering before and after scoring.

### 30G. Topic concentration and duplicates

Check current pages, drafts, prior suggestions, rejected ideas, title similarity, stemming, phrase overlap, historical clusters and recent subjects. Apply age, comparison article, list and glossary limits in reference order. Projects younger than 90 days are limited to two named topic clusters in the reference path.

### 30H. Additional Pedicule intelligence

Once the DispatchSEO path is verified, incorporate Phase 1 buyer questions, missing mentions, competitor recommendations, missing citations, AI answer evidence and customer insights. Preserve the original reference decision and identify how each additional signal affected priority.

### Research acceptance

Replay the [Magnify case](magnify.md) from the earliest available common inputs. Compare every candidate and its first point of divergence.

| Historical result | Count |
| --- | ---: |
| Normalized measurements | 851 |
| AI decisions | 70 |
| New numerical passes | 15 |
| Candidates reaching ranking | 5 |
| Newly queued articles | 2 |
| Completed plans | 1 |

The prior comparison excluded six deferrals and four candidates missing evidence or outlines before ranking. Establish the independent reference request order before applying those exclusions. Record missing responses as unresolved. Then run a fresh cycle with real providers, reconciling candidate decisions, purchases, cached results and receipts.

**DispatchSEO source** · [Autonomous research](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts) · [Research rules](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/math.ts) · [Cache](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/keyword-research-cache.ts) · [Shadow comparison](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/cron/research-shadow/route.ts)

**Comparison** · [Discovery](30-opportunity-discovery-and-clustering.md) · [Qualification](34.8A-keyword-qualification-and-queue-selection.md) · [Purchasing](34.8B-progressive-research-and-purchasing.md) · [Ranking](34.8C-difficulty-recovery-and-search-result-analysis.md) · [Topic concentration](34.8D-topic-concentration-and-duplicate-prevention.md)

## Stage 31. Content inventory, queue and automation

Represent research candidates, qualified ideas, approvals, pending reserve, scheduled articles, rejections and parked topics. Support automatic replenishment, manual priority, optional owner suggestions, a publishing calendar and project activity. The queue holds a prioritized idea. Prepare its detailed outline after fresh evidence is collected.

| Articles per week | Visible target | Total inventory target |
| ---: | ---: | ---: |
| 1 | 6 | 8 |
| 2 | 6 | 16 |
| 3 | 6 | 24 |
| 4 | 8 | 32 |
| 7 | 14 | 56 |

Verify the formulas and the exact set of records included in each count. Total supply includes visible items.

- Allow early research after four days where eligible, normal research after 6.5 days and extended backoff after two empty cycles.
- Enforce publishing spacing, age and indexing limits, quiet weekdays and pending review limits.
- Pause on genuine search deterioration. Support manual pause and resume, automatic recovery where appropriate, and clear reasons for any continued hold.

**Acceptance** · Exercise an empty queue, full visible inventory with an incomplete reserve, two empty cycles, blocked work, failed calls, paused writing, expired assessments, recently covered subjects and occupied URLs. Verify the dashboard, agent and automated writer agree on the next eligible item.

**References** · [Queue](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/queue.ts) · [Ordering](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/idea-order.ts) · [Scheduler](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/scheduler.ts) · [Pause rules](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/pause.ts) · [Brief comparison](31-content-queue-and-briefs.md) · [Inventory comparison](34.8E-ranked-backlog-and-scheduling.md) · [Recovery comparison](34.8F-expiry-recovery-and-search-health.md)

## Stage 32. Evidence-based article research

Start research automatically when the scheduler selects an eligible idea.

- Retrieve fresh search results, analyze intent and existing rankings, and inspect competing articles.
- Prioritize appropriate sources and official documentation. Handle redirects, browser and HTML extraction, dates and source freshness.
- Extract facts with AI, verify verbatim quotations, check contradictions, remove duplicates and count independent sources.
- Collect first-party product facts separately. Identify rivals, related website pages and internal linking candidates.
- Measure competitor coverage and content depth. By default, require ten deduplicated facts and two supporting sources before adding the customer's own material. Reproduce the reference's configured exceptions.
- Distinguish unavailable sites, provider failures and genuinely insufficient evidence. Retry, broaden the search, continue with other sources, park an idea, select another eligible candidate or stop according to the actual failure.

**Acceptance** · Trace supporting facts to live sources. Exercise incorrect citations, duplicated articles, stale material, delayed redirects, unsupported product claims, malicious page instructions, inaccessible sources and interruptions. Verify a completed sheet can obtain an independently reviewed plan.

**References** · [Research](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/research.ts) · [Fetching](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/fetch.ts) · [Writer research stages](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L457-L759) · [Evidence comparison](32-evidence-collection.md) · [Discovery through planning](34.8G-discovery-through-evidence-and-planning.md)

## Stage 33. Article planning, writing and illustration

### 33A. Planning

Use the keyword, current search results, competitor coverage, supporting and customer-specific facts, prior articles, website conventions and relevant product pages. Determine the format, intent, original contribution, title, slug, introduction, sections, facts per section, links, illustrations, FAQs and product introduction. An independent judge evaluates the contribution over existing results.

### 33B. Writing

Support guides, tutorials, comparisons, explanations, lists, glossaries, research-backed articles and existing-page improvements. Support tables, lists, steps, callouts, examples, figures, citations, FAQs and appropriate product links. Preserve traceability between claims, sources and revisions.

### 33C. Visual content

Generate covers, article-specific illustrations, diagrams and data-backed charts where appropriate. Include captions, alternative text, website-compatible colors and fallback rendering.

### 33D. Execution modes

Support immediate BYOK generation, discounted batch processing where supported, CLI and MCP participation, individual delegated writer tasks and durable continuation after waiting for a model or agent.

**Acceptance** · Generate multiple distinct Magnify articles and repeat with unrelated businesses. Compare structure, usefulness, evidence, originality, product relevance and visual quality with the [existing DispatchSEO-generated Magnify article](https://www.justanothershittyidea.in/blog/product-photos-white-background-guide). Verify the correct plan type for new pages and edits, and recovery from interrupted or delayed tasks.

**References** · [Planning](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L760-L1080) · [Writing and illustrations](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1081-L1324) · [Agent tasks](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/agent-tasks.ts) · [Writing comparison](33-article-planning-and-writing.md)

## Stage 34. Editorial verification and repair

### Deterministic verification

Check broken links, invalid references, missing metadata, article structure, URLs, duplicate slugs, missing citations, numerical inconsistencies, unsafe HTML, unsupported blocks, search term placement and repetition, placeholders and required internal links.

### Independent AI verification

Judge factual accuracy, unsupported or misleading claims, citation fidelity, search intent, product relevance, competitor promotion, information gain, editorial quality, unnatural writing, repetition, originality, unsupported first-hand experience and contradictions. Inspect technically accurate claims that could mislead readers in context.

### Automatic repair

1. Identify the exact issue and passage.
2. Retrieve supporting evidence.
3. Repair the affected content.
4. Recheck the modified article.
5. Preserve the original revision and the evidence behind each verdict.
6. Stop according to the repair policy and expose any outstanding issue.

Support cross-article originality, privacy-preserving cross-project similarity checks, owner preferences, editing, revision history, approvals, review notifications and recovery during verification.

**Acceptance** · Introduce factual errors, unsupported prices, subtle paraphrases, incorrect citations, promotional language and repetition into controlled articles. Run the real semantic worker. Verify both successful and blocked reviews, targeted repairs, preserved correct content, approval invalidation after edits and recovery after a paid request.

**References** · [Validation](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-validate.ts) · [Writer stages](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts) · [Rendering](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-render.ts) · [Editorial comparison](34-editorial-verification-and-review.md)

## Previous stage mapping

The corrective substages are incorporated into the stages that own the relevant decisions. Use their existing records for acceptance.

| Previous scope | Rebuilt under |
| --- | --- |
| [34.5 · Business and website understanding](34.5-site-identity-and-native-page-preparation.md) | 25, 27 and 35 |
| [34.6 · Inngest](34.6-durable-execution-and-sandboxes.md) | 25B |
| [34.6 · Sandboxes](34.6-durable-execution-and-sandboxes.md) | 27D |
| [34.7 · BYOK](34.7-provider-access-and-model-routing.md) | 25A and 29A |
| [34.7 · Model routing](34.7-provider-access-and-model-routing.md) | 29A |
| [34.8A · Qualification](34.8A-keyword-qualification-and-queue-selection.md) | 30E |
| [34.8B · Progressive research](34.8B-progressive-research-and-purchasing.md) | 30C–30D |
| [34.8C · Difficulty and competition](34.8C-difficulty-recovery-and-search-result-analysis.md) | 29B and 30F |
| [34.8D · Topic concentration](34.8D-topic-concentration-and-duplicate-prevention.md) | 30G |
| [34.8E · Inventory](34.8E-ranked-backlog-and-scheduling.md) | 31 |
| [34.8F · Recovery and SEO safeguards](34.8F-expiry-recovery-and-search-health.md) | 25B and 31 |
| [34.8G · Research-to-writing progression](34.8G-discovery-through-evidence-and-planning.md) | 31–34 |
| [34.8H · Integrated validation](34.8H-end-to-end-validation.md) | Every stage |
| 34.9 · Research and editorial quality | 32–34 |
| 34.10 · Native website implementation | 35 |
| 34.11 · GitHub publication lifecycle | 36–37 |
| 34.12 · Integrated validation | Every stage and 44 |

## Stage 35. Native website implementation

Implement native Markdown, MDX and structured article stores. Reuse the verified components, typography, layout and conventions of the repository. Support native blog setup for repositories without a blog. Update metadata, structured data, navigation, article listings and internal links. Render desktop and mobile previews, review the visual result and repair defects automatically.

**Acceptance** · Build a complete article in an isolated copy of Magnify's repository. Compare the preview with existing Magnify pages and the DispatchSEO-generated article. Verify routes, metadata, navigation, responsive layout, design consistency and working interactions.

**References** · [Blog storage](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/blog-store.ts) · [Website style](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/site-style.ts) · [Repository publishing](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/repo-publish.ts) · [Native preparation comparison](34.5-site-identity-and-native-page-preparation.md)

## Stage 36. GitHub publication lifecycle

Create branches, commits and pull requests. Detect existing requests, monitor builds and CI, repair failures, resolve conflicts and update branches. Handle merges according to authorized settings, closed requests, empty merges and rollback.

**Acceptance** · Exercise a successful change, conflicts, failed checks, interrupted workers, a lost response after GitHub creates the request, an existing request and a closed request. Verify the exact head and absence of duplicate changes.

**References** · [PR lifecycle](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/pr-landing.ts) · [Repository publishing job](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/job-handlers/publish-repo.ts) · [Owner changes](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/job-handlers/owner-pr.ts)

## Stage 37. Live verification and indexing

Monitor deployment. Verify the public URL, actual article content and canonical. Detect soft 404s. Validate and submit sitemaps when authorized. Inspect URLs through Search Console, activate keyword tracking, record publication history and trigger the first publication notification.

**Acceptance** · Verify an actual deployed article. Reject a generic HTTP 200 response, wrong redirect, unchanged deployment and missing article. Distinguish a merged request, a verified public page and a Google indexing observation.

**References** · [Live verification](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/job-handlers/verify.ts) · [Sitemaps](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/gsc-sitemaps.ts) · [Keyword tracking](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/tracking.ts)

## Stage 38. Content performance and outcomes

Connect each verified publication to the Phase 1 opportunity, evidence and performance baseline. Track impressions, clicks, rankings, organic traffic, AI mentions, recommendations, citations, competitors, buyer question coverage and article-level contribution over comparable periods.

**Acceptance** · Verify the link from the original opportunity to the public article. Compare equivalent observation windows and show insufficient data where appropriate. Use real observations for longer-term outcomes.

**References** · [Article keyword statistics](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-keyword-stats.ts) · [Autopilot reporting](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/report.ts)

## Stage 39. Existing page improvements

Detect content decay and existing pages to improve. Support article updates, consolidation, cannibalization resolution, orphan page detection, internal links and coordinated changes to multiple pages.

**Acceptance** · Improve a real page in a controlled repository. Preserve its URL, essential content, working behavior and design. Review the affected files and verify the deployed result and links.

**References** · [Refresh detection](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/refresh-detect.ts) · [Article repair](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-repair.ts) · [Repair handler](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/job-handlers/article-repair.ts)

## Stage 40. Continuous autonomous operation

Connect research replenishment, writing cadence, verification, implementation, publication, performance monitoring and subsequent research. Apply project permissions, pending review limits, search health safeguards, pause, resume and recovery consistently.

**Acceptance** · Run multiple successive cycles. Verify recovery after interruption, changing eligibility, provider costs, replenishment, publication history and changing performance signals. Confirm one eligible start per permitted operation.

**References** · [Autopilot](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/index.ts) · [Scheduler](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/scheduler.ts) · [Health](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/health.ts) · [Pause and resume](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/pause.ts)

## Stage 41. Trends and backlink opportunities

Discover emerging searches, related topics, competitor backlinks, relevant directories and external citation opportunities. Prepare outreach drafts and track submission status and external pages.

**Acceptance** · Identify genuine Magnify opportunities and inspect the evidence for relevance. Prepare an outreach draft without sending it.

**References** · [Trends](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/trends.ts) · [Trend discovery](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/instructions/trend-scan.ts) · [Trend expansion](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/instructions/trend-expand.ts) · [Backlinks](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/instructions/backlinks.ts)

## Stage 42. Interactive website tools

Discover useful website tools through research. Generate the specification, implement the tool in an isolated repository, build it, inspect the rendered result and connect publication to performance tracking. Possible Magnify examples include aspect ratio calculators, resolution calculators, product photography utilities and image converters. The research determines the actual choice.

**Acceptance** · Demonstrate a working tool. Verify calculations, edge cases, keyboard accessibility, real browser behavior, responsive layout and native integration before publication.

**Reference** · [Tool building](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/instructions/build-tool.ts)

## Stage 43. Reports, alerts and complete agent access

Extend Phase 1 reporting and Stage 24 operations. Include content research, publication summaries, build failures, review requests, search deterioration, performance, agent-assisted research and writing, and complete operation history. Expose the supported actions through REST, CLI and MCP.

**Acceptance** · Exercise equivalent operations through all supported interfaces. Compare permissions, decisions, state and receipts. Verify notification delivery, denied actions and revocation.

**References** · [Report instructions](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/instructions/report.ts) · [Report implementation](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/report.ts) · [Agent tasks](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/agent-tasks.ts)

## Stage 44. Final integrated validation

Run the whole customer journey from a fresh account. Keep each result traceable to the same project, article and revision.

- [ ] 01. Sign in.
- [ ] 02. Create a workspace.
- [ ] 03. Add a website.
- [ ] 04. Verify ownership.
- [ ] 05. Connect GitHub.
- [ ] 06. Connect Google.
- [ ] 07. Connect AI providers and DataForSEO.
- [ ] 08. Activate automation.
- [ ] 09. Generate and verify a business profile.
- [ ] 10. Research keywords.
- [ ] 11. Select content opportunities.
- [ ] 12. Build the inventory.
- [ ] 13. Research an article.
- [ ] 14. Plan the article.
- [ ] 15. Write it.
- [ ] 16. Generate supporting visuals.
- [ ] 17. Verify and repair it.
- [ ] 18. Implement the native page.
- [ ] 19. Build and inspect the preview.
- [ ] 20. Open the GitHub pull request.
- [ ] 21. Complete authorized publication.
- [ ] 22. Verify the live page.
- [ ] 23. Monitor indexing.
- [ ] 24. Track Google performance.
- [ ] 25. Track AI visibility.
- [ ] 26. Generate the report.
- [ ] 27. Verify the next research cycle starts correctly.

Repeat critical parts with other businesses, languages, workspaces and website architectures. Include interruptions, rollback, duplicate deliveries, credential revocation, recorded costs and cross-workspace access controls. Track ranking improvements and long-term indexing as observations accumulate.

**References** · [Validation cases](34.8H-end-to-end-validation.md) · [Historical Magnify evidence](magnify.md) · [Hosted workflow](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/index.ts) · [Publication verification](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/job-handlers/verify.ts)

## Frontend throughout Phase 2

Keep the simplified sidebar. Add a single **Content** destination.

| Tab | Customer purpose |
| --- | --- |
| Overview | Automation status, next article and recent performance |
| Articles | Drafts, previews and published articles |
| Queue | Upcoming content and calendar |
| Research | Keywords, topics and opportunities |
| Performance | Rankings, traffic and AI visibility |

Keep connections and automation preferences in Settings. Use shadcn components, persistent right-side drawers, confirmation dialogs, actual website screenshots and responsive previews. Show the current operation, the next action and the reason for any block. Put technical details behind optional inspection controls.

## Completion checklist for each stage

- [ ] Trace the actual DispatchSEO execution path, inputs, outputs, configuration, database behavior and failure handling.
- [ ] Inspect relevant prompts, judgments and provider requests.
- [ ] Review existing tables and justify every proposed schema change.
- [ ] Associate the stage with the applicable permanent comparison records.
- [ ] Execute direct reference comparisons wherever possible and explain any intentional differences.
- [ ] Run integration tests with actual dependencies and verify isolation and revocation.
- [ ] Test applicable flows on localhost in Brave, with Magnify's real data and additional industries as needed.
- [ ] Verify desktop and mobile user experience.
- [ ] Interrupt and resume background work. Reconcile receipts and external side effects.
- [ ] Confirm existing Phase 1 behavior remains intact.
- [ ] Update the comparison with implementation revisions, observed outcomes and outstanding evidence.
- [ ] Commit and push the verified implementation and comparison changes.

[Back to stage index](#stage-index)
