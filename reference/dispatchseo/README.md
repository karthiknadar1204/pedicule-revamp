# DispatchSEO and Pedicule · Phase 2 reference comparison

**Stages 25 through 34.8H remain partially aligned.** The most consequential difference occurs before the writing step. DispatchSEO counts numerical passes when deciding whether to buy more research. Pedicule applies several editorial checks earlier. In the [historical Magnify run](magnify.md), 15 new candidates passed the numerical rules, five reached ranking, two entered the queue and one received a plan. No independent DispatchSEO run validated those final choices.

[Stage index](#stage-index) · [Missing behaviors](missing.md) · [Magnify evidence](magnify.md) · [Status definitions](#status-definitions) · [Scope and method](#scope-and-method)

[Rebuild plan](phase-2-plan.md) · [Stage 25A validation](#stage-25a-validation)

## Decisions that change the customer outcome

| Area | Finding | Records |
| --- | --- | --- |
| First launch | A blocked crawl can leave the project without usable business facts. A stale inventory has no equivalent scheduled recovery. The repository matcher accepts asset evidence that the live caller omits. | [25.11](25-website-intelligence.md#2511-scheduled-refresh-and-recovery), [25.12](25-website-intelligence.md#2512-repository-fallback-for-unreachable-sites), [26.12](26-onboarding-and-activation.md#2612-first-article-progress-and-recovery), [27.07](27-github-connection-and-repository-analysis.md#2707-repository-to-site-identity) |
| Search data | Property detection still requires a choice. Some recovery paths and hourly readings are absent. A separate dashboard bug counts rank 32 as a first-page result. | [28.04](28-google-search-intelligence.md#2804-property-selection-and-first-sync-repair), [28.05](28-google-search-intelligence.md#2805-creating-a-missing-property), [28.09](28-google-search-intelligence.md#2809-hour-by-hour-views-and-rolling-24-hours), [29.24](29-keyword-research-and-rank-tracking.md#2924-first-page-count-after-a-deep-rank-check) |
| Research cost | Extra action, quote, destination and outline checks change which terms reach ranking. The reserve and visible queue can produce different stop decisions. Compare actual requested terms and order before comparing cost. | [30.15](30-opportunity-discovery-and-clustering.md#3015-qualification-versus-evidence-readiness), [34.8A.02](34.8A-keyword-qualification-and-queue-selection.md#348a02-qualification-versus-eligibility-to-write), [34.8B.04](34.8B-progressive-research-and-purchasing.md#348b04-widen-using-the-current-pool-first), [34.8C.03](34.8C-difficulty-recovery-and-search-result-analysis.md#348c03-serp-shortlist-membership-and-ordering), [34.8E.13](34.8E-ranked-backlog-and-scheduling.md#348e13-how-much-to-buy-when-the-visible-queue-is-full) |
| Topic selection | The same duplicate and diversity rules can produce different winners when they run in a different order. A saved test failure also calls the page reservation rule into question. | [34.8D.02](34.8D-topic-concentration-and-duplicate-prevention.md#348d02-age-and-topic-concentration), [34.8D.05](34.8D-topic-concentration-and-duplicate-prevention.md#348d05-order-of-duplicate-and-format-filters), [34.8E.02](34.8E-ranked-backlog-and-scheduling.md#348e02-supply-count-and-active-reservations), [34.8H.05](34.8H-end-to-end-validation.md#348h05-destination-reservation-regression) |
| Automatic progression | A one-time research authorization ends at planning. Continuing analysis, managed writing, external agents and editorial checks use different eligibility rules. A ready badge can precede writer rejection. | [32.18](32-evidence-collection.md#3218-no-active-ai-analysis), [34.8G.01](34.8G-discovery-through-evidence-and-planning.md#348g01-what-completion-authorizes), [34.8G.07](34.8G-discovery-through-evidence-and-planning.md#348g07-ready-display-versus-a-usable-strategy), [34.8G.08](34.8G-discovery-through-evidence-and-planning.md#348g08-external-agent-versus-managed-selection), [34.8G.09](34.8G-discovery-through-evidence-and-planning.md#348g09-review-access-after-one-time-planning), [34.8G.11](34.8G-discovery-through-evidence-and-planning.md#348g11-repeated-cycles-with-research-already-attached) |
| Article quality | The provider and judging contract differ. Gaps include article structure, final originality checks, search term placement and successful independent verification through the live worker. | [33.18](33-article-planning-and-writing.md#3318-article-cover-generation-and-fallback), [33.19](33-article-planning-and-writing.md#3319-in-article-figures-and-data-labels), [34.09](34-editorial-verification-and-review.md#3409-search-term-placement-and-repetition), [34.13](34-editorial-verification-and-review.md#3413-layout-lists-and-faq-recovery), [34.17](34-editorial-verification-and-review.md#3417-cross-project-final-originality), [34.33](34-editorial-verification-and-review.md#3433-evidence-for-the-live-verification-path), [34.7.04](34.7-provider-access-and-model-routing.md#34704-jev-and-categorical-judgments) |
| Delivery | Repository conventions, an approved article, a sandbox build, an open request and a page visible on the customer domain are separate outcomes. The last two require distinct verification. | [34.5.05](34.5-site-identity-and-native-page-preparation.md#34505-native-store-detection-and-recipe-lifecycle), [34.5.14](34.5-site-identity-and-native-page-preparation.md#34514-pull-request-lifecycle-and-deployed-article-verification), [34.5.17](34.5-site-identity-and-native-page-preparation.md#34517-check-failures-conflicts-and-empty-merges), [34.5.18](34.5-site-identity-and-native-page-preparation.md#34518-live-page-and-feedback-into-future-research), [34.5.20](34.5-site-identity-and-native-page-preparation.md#34520-retrying-a-draft-after-setup-is-repaired) |
| Recovery | Work crosses API dispatchers, PostgreSQL, BullMQ, Inngest and the publisher. Recovery after an accepted external request requires matching its original receipt before a retry. | [34.6.01](34.6-durable-execution-and-sandboxes.md#34601-durable-execution-boundary), [34.6.04](34.6-durable-execution-and-sandboxes.md#34604-stage-replay-and-interruption), [34.6.09](34.6-durable-execution-and-sandboxes.md#34609-publication-checkpoints-and-write-recovery), [34.8F.08](34.8F-expiry-recovery-and-search-health.md#348f08-lost-pollers-and-abandoned-agent-tasks), [34.8H.08](34.8H-end-to-end-validation.md#348h08-recovery-at-each-paid-or-external-boundary) |

## Stage index

Each record includes the decision, its impact, both implementations with pinned file and line links, an acceptance check and any directly related Pedicule tests identified during review. The 348 checks include related views of the same behavior at different stages. The counts describe decision records. They should not be added up as separate defects or interpreted as a completion percentage.

| Stage | Checks | Missing | Partial | Different | Unverified | Aligned | Excluded | Later |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [25 · Website intelligence](25-website-intelligence.md) | 17 | 2 | 9 | 6 | 0 | 0 | 0 | 0 |
| [26 · Onboarding and activation](26-onboarding-and-activation.md) | 15 | 1 | 9 | 2 | 0 | 2 | 1 | 0 |
| [27 · GitHub connection and repository analysis](27-github-connection-and-repository-analysis.md) | 19 | 4 | 8 | 7 | 0 | 0 | 0 | 0 |
| [28 · Google Search intelligence](28-google-search-intelligence.md) | 22 | 5 | 9 | 3 | 0 | 4 | 0 | 1 |
| [29 · Keyword research and rank tracking](29-keyword-research-and-rank-tracking.md) | 25 | 5 | 12 | 6 | 0 | 2 | 0 | 0 |
| [30 · Opportunity discovery and clustering](30-opportunity-discovery-and-clustering.md) | 26 | 5 | 10 | 10 | 0 | 1 | 0 | 0 |
| [31 · Content queue and briefs](31-content-queue-and-briefs.md) | 26 | 7 | 10 | 7 | 0 | 1 | 0 | 1 |
| [32 · Evidence collection](32-evidence-collection.md) | 18 | 1 | 12 | 4 | 0 | 1 | 0 | 0 |
| [33 · Article planning and writing](33-article-planning-and-writing.md) | 19 | 3 | 13 | 2 | 0 | 1 | 0 | 0 |
| [34 · Editorial verification and review](34-editorial-verification-and-review.md) | 40 | 9 | 21 | 6 | 1 | 0 | 0 | 3 |
| [34.5 · Site identity and native page preparation](34.5-site-identity-and-native-page-preparation.md) | 21 | 0 | 10 | 6 | 0 | 0 | 1 | 4 |
| [34.6 · Durable execution and sandboxes](34.6-durable-execution-and-sandboxes.md) | 13 | 0 | 7 | 6 | 0 | 0 | 0 | 0 |
| [34.7 · Provider access and model routing](34.7-provider-access-and-model-routing.md) | 10 | 0 | 6 | 3 | 0 | 0 | 1 | 0 |
| [34.8A · Keyword qualification and queue selection](34.8A-keyword-qualification-and-queue-selection.md) | 7 | 0 | 5 | 1 | 0 | 1 | 0 | 0 |
| [34.8B · Progressive research and purchasing](34.8B-progressive-research-and-purchasing.md) | 12 | 1 | 10 | 1 | 0 | 0 | 0 | 0 |
| [34.8C · Difficulty recovery and search result analysis](34.8C-difficulty-recovery-and-search-result-analysis.md) | 7 | 0 | 5 | 0 | 0 | 2 | 0 | 0 |
| [34.8D · Topic concentration and duplicate prevention](34.8D-topic-concentration-and-duplicate-prevention.md) | 6 | 0 | 5 | 0 | 0 | 1 | 0 | 0 |
| [34.8E · Ranked backlog and scheduling](34.8E-ranked-backlog-and-scheduling.md) | 13 | 0 | 7 | 2 | 0 | 3 | 1 | 0 |
| [34.8F · Expiry, recovery and search health](34.8F-expiry-recovery-and-search-health.md) | 10 | 0 | 4 | 4 | 0 | 2 | 0 | 0 |
| [34.8G · Discovery through evidence and planning](34.8G-discovery-through-evidence-and-planning.md) | 11 | 0 | 7 | 4 | 0 | 0 | 0 | 0 |
| [34.8H · End-to-end validation](34.8H-end-to-end-validation.md) | 11 | 0 | 5 | 0 | 5 | 0 | 0 | 1 |
| **Total** | 348 | 43 | 184 | 80 | 6 | 21 | 4 | 10 |

## Status definitions

| Status | Meaning |
| --- | --- |
| Missing | The reviewed Pedicule path lacks a corresponding behavior. Some rows cover optional reference modes. |
| Partial | Pedicule implements part of the behavior. The record specifies the remaining mismatch or missing evidence. |
| Different | The flows make materially different decisions. Keep intentional product choices visible and check the customer impact of other differences. |
| Unverified | Available evidence leaves the result unresolved. A corresponding acceptance check is provided. |
| Aligned | The specific rule agrees for the stated inputs by source inspection or a cited historical comparison. Whole-stage and live behavior require separate evidence. |
| Excluded | The reference feature lies outside the agreed GitHub-only, bring-your-own-key product scope. |
| Later | The decision depends on a later delivery or validation stage. It remains visible to avoid treating a prerequisite as the final outcome. |

## Scope and method

- **Reference.** [DispatchSEO at `3926fea`](https://github.com/NeoZi12/dispatchseo/tree/3926fea583125148786e5f0df4cbe95847fe0dc5). The primary path is the hosted writer using a GitHub repository. The external agent, legacy repository workflows, optional research V2 and shadow mode are identified separately. A source option does not establish the settings of the hosted service.
- **Baseline.** [Pedicule at `eb02110`](https://github.com/karthiknadar1204/pedicule-revamp/tree/eb0211028e2b313f73226e0d75395ebec087c41b). This snapshot uses committed files, including later SQL replacements of earlier functions and triggers. The excluded working-tree edits in `packages/db/src` are `discovery.ts`, `idea-inventory.ts`, `opportunities.ts`, `research-cycle.ts` and `research-topics.ts`. The comparison commit itself changes only the reference directory.
- **Product scope.** Automatic discovery and writing, optional owner controls, GitHub delivery, project-owned provider keys and a page consistent with the customer's existing site. WordPress, required manual keyword entry, platform trials, subscription pricing and alternate hosts are excluded. Provider charges, receipt recovery and authorization boundaries still apply. Local Docker is the selected test environment. Remote Agent37 execution has no live result here.
- **Coverage.** The links reach 170 DispatchSEO files and 208 Pedicule files, including tests. All 18 modules under `src/lib/autopilot`, eight under `src/lib/writer` and 15 under `src/lib/job-handlers` have a source reference. The comparison also follows the relevant UI, cron, repository, Google, keyword, API and persistence paths. Marketing pages, unrelated free tools, self-hosted account setup and unrelated Phase 1 behavior are outside the comparison.
- **Evidence.** This is a read-only source review plus [prior isolated observations](magnify.md). No application tests or new external actions were run for this inventory. The 419 test links point to existing code. Some exercise only one part of the proposed scenario. Seventy-five records have no direct test identified. Check the [conditional comparison setup](34.8H-end-to-end-validation.md#348h01-reproducible-comparison-at-a-fixed-source-version) before using a successful local test run as evidence.

## Keeping the comparison current

Keep a record's ID stable. When the behavior changes, preserve the old baseline in Git history and cite the exact new source revision and the test result for the changed decision. For live claims, record the market, mode, scoped input counts, first divergence, observed outcome and any unresolved side effects. Distinguish a static comparison, a replay with shared inputs, an isolated live test and a verified production result. Keep customer data, secrets and provider payloads out of this directory.

## Stage 25A validation

[Pedicule `1884eae`](https://github.com/karthiknadar1204/pedicule-revamp/tree/1884eae13165134f4e5dba552ec0541d4755acd2) starts from Stage 24 on `phase2-rebuild`. The comparison above describes the previous implementation.

| Decision | Reference and result |
| --- | --- |
| [34.7.01 and 34.7.02](34.7-provider-access-and-model-routing.md#34701-key-ownership-and-route-selection) | Executed the pinned [DispatchSEO readiness functions](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/models.ts#L168-L184) with neither key, Anthropic alone, both keys and dry run. Missing credentials and warnings counted `1/1`, `0/1`, `0/0` and `0/0`. Pedicule intentionally requires a verified, authorized project connection. [Utility routing tests](../../packages/db/tests/model-settings.test.ts) cover independent selections, rotation, removal and project boundaries. Writer routing remains in Stage 29A. |
| [34.7.08 through 34.7.10](34.7-provider-access-and-model-routing.md#34708-usage-accounting-and-runaway-work) | Retained usage receipts and grouped monitoring. [Migration tests](../../packages/db/tests/migrations.test.ts) and [worker checks](../../packages/db/tests/checks.test.ts) cover legacy funding, stale work, claims, schedules and revocation. Stage 24 grants retain read access. Running checks with project keys requires fresh explicit consent. [Browser tests](../../tests/e2e/agents.spec.ts) exercised both scopes. |
| [Schema review](../../packages/db/migrations/0060_project_keys.sql) | Reuse project connections, holds, schedules, usage and grants. One owner-managed settings row per project preserves versioned model choices independently of key rotation. Verification can incur usage before any check exists, so each receipt belongs to the project and connection version. Removed trial entitlements, spending budgets and per-run agent approvals. No new tables on the existing 0055 or 0059 paths. |
| Database recovery | Tested fresh installation, seeded 0032 upgrade, a read-only export at 0055 and a second copy advanced through 0059. Reapplying 0060 made no changes. Counts and row digests matched before and after both copy upgrades across 19 groups, including 85 checks, 68 answers, 1,493 source records and 84 usage events. One pre-existing unresolved check remained unresolved. No work was resubmitted. |
| Magnify on localhost | The first run rejected nine historical content findings on Home and Insights. [The regression test](../../packages/db/tests/insights.test.ts) preserves accepted findings across later monitoring passes. Brave loaded ten views at 1440 and 390 pixels using the local copy, all markets, December 1–25, 2026. The model and answer drawers stayed open on outside clicks and closed with Escape. The CLI and MCP returned identical reports for one saved snapshot. A read-only MCP grant rejected writes. Both temporary grants were revoked. |
| Test scope | 122 package and app tests, 86 database tests, 5 worker recovery tests, 43 integration tests and 46 Brave tests passed. Build, lint, types and Drizzle checks passed. Local Better Auth sessions exercised saved Google grants and project keys, including failure on mismatched identities. No new Google OAuth exchange, paid provider calls or production migration ran. |
