# Stage 26 · Onboarding and activation

[All stages](README.md) · [Previous stage](25-website-intelligence.md) · [Next stage](27-github-connection-and-repository-analysis.md) · [Magnify evidence](magnify.md)

Which actions are automatic, which require a decision and how an interrupted connection is restored.

The [Stage 26 rebuild results](README.md#stage-26-validation) cover the current implementation. The status table below preserves the original baseline.

The comparison uses DispatchSEO `3926fea` and Pedicule `eb02110`. [Status definitions](README.md#status-definitions) describe the evidence required for each result. The checks below are acceptance scenarios.

| ID | Decision | Status |
| --- | --- | --- |
| [26.01](#2601-preflight-before-signup) | Preflight before signup | Partial |
| [26.02](#2602-pending-address-and-sign-in) | Pending address and sign-in | Partial |
| [26.03](#2603-returning-projects-and-folder-sites) | Returning projects and folder sites | Partial |
| [26.04](#2604-business-confirmation-and-continued-monitoring) | Business confirmation and continued monitoring | Different |
| [26.05](#2605-market-source-of-truth) | Market source of truth | Partial |
| [26.06](#2606-website-age-during-setup) | Website age during setup | Missing |
| [26.07](#2607-optional-editorial-constraints) | Optional editorial constraints | Partial |
| [26.08](#2608-review-preference-and-provider-readiness) | Review preference and provider readiness | Partial |
| [26.09](#2609-billing-and-other-publishing-destinations) | Billing and other publishing destinations | Excluded |
| [26.10](#2610-connection-and-property-readiness) | Connection and property readiness | Partial |
| [26.11](#2611-launch-idempotence-and-stale-selections) | Launch idempotence and stale selections | Aligned |
| [26.12](#2612-first-article-progress-and-recovery) | First-article progress and recovery | Partial |
| [26.13](#2613-qualification-evidence-and-form-prefill) | Qualification evidence and form prefill | Partial |
| [26.14](#2614-dashboard-access-before-content-activation) | Dashboard access before content activation | Different |
| [26.15](#2615-safe-setup-resume-after-a-lost-repository) | Safe setup resume after a lost repository | Aligned |

### 26.01 Preflight before signup

**Partial** · A new customer lacks an equivalent early explanation of a moved site, unsupported platform or missing deployment before creating the project.

**DispatchSEO** · checkSite calls probeSite to distinguish taken domains, an absent DNS record, unknown reachability and cross-domain moves. It checks platform, host and existing blog signals together. [setup-actions.ts 44–70](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/onboarding/setup-actions.ts#L44-L70) · [setup-flow.ts 403–448](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/setup-flow.ts#L403-L448) · [site-platform.ts 295–326](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/site-platform.ts#L295-L326)

**Pedicule** · The start form validates URL syntax, then opens or creates the site in the workspace. Site reading extracts metadata after creation. Repository analysis later infers the stack. [start-website.tsx 90–123](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/start/start-website.tsx#L90-L123) · [sites.ts 93–110](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/sites.ts#L93-L110) · [reader.ts 13–42](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/reader.ts#L13-L42)

**Acceptance check** · Start with an absent domain, a redirect to a new host and a reachable site with a blog. Record the first diagnosis and whether a project was created.

**Related tests** · [website.spec.ts 69–117](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/website.spec.ts#L69-L117)

### 26.02 Pending address and sign-in

**Partial** · New tabs, deleted browser storage and callbacks that fail after the URL is consumed need independent recovery checks.

**DispatchSEO** · A signed expiring setup cookie and sign-in marker carry the checked address through authentication. createSiteAfterSignIn checks pending projects before creation. [setup-flow.ts 124–170](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/setup-flow.ts#L124-L170) · [setup-flow.ts 795–809](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/setup-flow.ts#L795-L809) · [setup-actions.ts 122–141](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/onboarding/setup-actions.ts#L122-L141)

**Pedicule** · sessionStorage carries the normalized URL through the Google sign-in callback. The server resolves workspace access and the personal owner workspace. [start-website.tsx 47–88](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/start/start-website.tsx#L47-L88) · [start-website.tsx 101–116](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/start/start-website.tsx#L101-L116) · [content-routes.ts 58–78](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/content-routes.ts#L58-L78)

**Acceptance check** · Interrupt login, reopen in another tab, finish sign-in, repeat the callback and count created projects.

**Related tests** · [website.spec.ts 308–361](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/website.spec.ts#L308-L361)

### 26.03 Returning projects and folder sites

**Partial** · A hostname lookup alone cannot distinguish sibling folder projects. Verify which exact project resumes after a user enters an address with a different folder.

**DispatchSEO** · resolveSetupStage honors a named unfinished site within the signed-in owner scope, then prefers unfinished projects. GitHub Pages receives a separate folder-fit check. [setup-flow.ts 947–967](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/setup-flow.ts#L947-L967) · [page.tsx 308–315](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/onboarding/page.tsx#L308-L315)

**Pedicule** · Explicit workspace and project IDs select the existing setup. startWebsite finds prior entries by hostname. [sites.ts 93–110](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/sites.ts#L93-L110) · [content-routes.ts 126–148](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/content-routes.ts#L126-L148) · [index.tsx 128–148](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/index.tsx#L128-L148)

**Acceptance check** · Create two projects on the same host with different roots. Resume each by ID and then submit the second URL from the start page.

**Related tests** · [website.spec.ts 205–260](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/website.spec.ts#L205-L260) · [website.spec.ts 308–385](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/website.spec.ts#L308-L385)

### 26.04 Business confirmation and continued monitoring

**Different** · A separate compulsory content questionnaire would repeat profile work. Keep graceful manual correction for unreadable sites and verify monitoring remains usable without a publishing grant.

**DispatchSEO** · The hosted setup sequence advances through the available connections. Business description generation uses the site digest and homepage. [setup-flow.ts 965–978](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/setup-flow.ts#L965-L978) · [profile.ts 117–139](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/profile.ts#L117-L139)

**Pedicule** · A reviewed profile, a successful website read or crawl results can supply discovery. Proof and a usable crawl independently gate content activation. Existing monitoring data is project-scoped. [index.tsx 242–261](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/index.tsx#L242-L261) · [site-profile.tsx 248–315](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/site-profile.tsx#L248-L315) · [content-routes.ts 160–177](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/content-routes.ts#L160-L177) · [0043_respect_crawl_restrictions.sql 25–42](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0043_respect_crawl_restrictions.sql#L25-L42)

**Acceptance check** · Reuse a verified monitoring project, correct only its company name and leave GitHub disconnected. Check that existing monitoring continues.

**Related tests** · [website.spec.ts 69–145](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/website.spec.ts#L69-L145) · [website.spec.ts 148–203](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/website.spec.ts#L148-L203)

### 26.05 Market source of truth

**Partial** · A previous campaign can override an edited profile. The viewed country, saved profile and next autonomous run can diverge.

**DispatchSEO** · validateMarket checks supported country and language combinations. setProjectMarket persists the pair to the project. [market.ts 126–153](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/market.ts#L126-L153) · [market-store.ts 7–18](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/market-store.ts#L7-L18)

**Pedicule** · market favors the latest completed keyword country, then recent Search Console pair impressions, then profile market and US. The dashboard picker changes the URL. The research start validates language. [sites.ts 150–160](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/sites.ts#L150-L160) · [research-market.ts 10–38](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/research-market.ts#L10-L38) · [country.tsx 22–37](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/country.tsx#L22-L37) · [research-cycle.ts 247–259](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/research-cycle.ts#L247-L259)

**Acceptance check** · Change a project from US English to a different supported market after an initial run. Compare the next automatic request, dashboard and retained history.

**Related tests** · No direct test identified in this review.

### 26.06 Website age during setup

**Missing** · An established site newly connected to Pedicule can receive a new-project treatment. Registration, first live evidence, project age and publication age require separate meanings.

**DispatchSEO** · DispatchSEO can obtain domain registration and estimate launch from the earliest Search Console or archived evidence. applyDetectedLaunch protects manual dates. [domain-age.ts 23–42](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/domain-age.ts#L23-L42) · [site-launch.ts 54–83](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/site-launch.ts#L54-L83) · [site-launch.ts 91–139](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/site-launch.ts#L91-L139)

**Pedicule** · Queue age is derived from project creation and writing limits have their own starting point. [idea-queue.ts 19–33](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-queue.ts#L19-L33) · [writing-cadence.ts 48–70](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/writing-cadence.ts#L48-L70)

**Acceptance check** · Connect a year-old domain today with months of impressions. Compare each age-sensitive decision to its actual reference input, preserving publication ramp rules.

**Related tests** · No direct test identified in this review.

### 26.07 Optional editorial constraints

**Partial** · The optional preference and owner-fact contract is incomplete. No mandatory topic or keyword input is required by this comparison.

**DispatchSEO** · Content preferences include allowed article types, optional blocks and house rules. normalizeOwnerFacts limits explicit facts to eight entries of 240 characters. [content-prefs.ts 13–58](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/content-prefs.ts#L13-L58) · [content-prefs.ts 69–118](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/content-prefs.ts#L69-L118) · [content-prefs.ts 142–164](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/content-prefs.ts#L142-L164)

**Pedicule** · The user can correct business details. The model infers editorial voice, chooses a format by action and grounds claims in evidence. [site-profile.tsx 136–167](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/site-profile.tsx#L136-L167) · [site-intelligence.ts 184–218](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/site-intelligence.ts#L184-L218) · [research-plan.ts 304–344](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/research-plan.ts#L304-L344)

**Acceptance check** · Use a default project and one with an owner correction. Trace restrictions and source precedence in both plan and draft without requiring a questionnaire.

**Related tests** · No direct test identified in this review.

### 26.08 Review preference and provider readiness

**Partial** · A ready connection can still lack the keys or settings for an automated article. Show which operations the current authorization actually enables.

**DispatchSEO** · Eligible hosted accounts can choose review or automatic publication during onboarding. Connection selection follows that choice. [setup-flow.ts 969–978](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/setup-flow.ts#L969-L978) · [setup-actions.ts 219–230](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/onboarding/setup-actions.ts#L219-L230)

**Pedicule** · Setup readiness checks site, repository, Search Console and GitHub configuration. Approval is a separate writing setting. API key selection and availability are checked later. [index.tsx 142–149](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/index.tsx#L142-L149) · [writing.tsx 157–182](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/writing.tsx#L157-L182) · [intelligence.ts 157–184](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/intelligence.ts#L157-L184)

**Acceptance check** · Activate with valid GitHub and Google access but no model key. Distinguish connection completion from readiness to generate and publish.

**Related tests** · [intelligence.ts 20–39](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/intelligence.ts#L20-L39)

### 26.09 Billing and other publishing destinations

**Excluded** · Billing, trial limits, WordPress and a DispatchSEO-hosted destination are intentionally excluded. Do not add these as parity blockers.

**DispatchSEO** · Cloud configuration can introduce a plan step. The wider setup resolver includes other publishing targets. [setup-flow.ts 927–945](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/setup-flow.ts#L927-L945) · [setup-path-core.ts 952–961](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/setup-path-core.ts#L952-L961)

**Pedicule** · The selected Phase 2 scope uses GitHub and project-owned provider credentials. [index.tsx 142–149](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/index.tsx#L142-L149) · [intelligence.ts 170–185](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/intelligence.ts#L170-L185)

**Acceptance check** · Complete the GitHub path with project keys. No subscription selection, vendor plan or alternate destination should be required.

**Related tests** · No direct test identified in this review.

### 26.10 Connection and property readiness

**Partial** · This stronger property gate protects cross-site data. The full deferred-step and remediation experience differs. Separate missing consent, missing property and sync failure states.

**DispatchSEO** · The hosted route checks the repository and Google refresh token. The separate step resolver can use Search Console rows or verified property membership and can revisit deferred steps. [setup-flow.ts 975–978](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/setup-flow.ts#L975-L978) · [setup-path-core.ts 337–374](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/setup-path-core.ts#L337-L374)

**Pedicule** · Setup reuses a compatible, nonfailed Search Console link. launch_ready checks user scope, proof, crawl, repository status, Google link validity and property coverage. [content-routes.ts 136–182](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/content-routes.ts#L136-L182) · [0043_respect_crawl_restrictions.sql 25–42](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0043_respect_crawl_restrictions.sql#L25-L42) · [index.tsx 458–474](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/index.tsx#L458-L474)

**Acceptance check** · Reconnect a Google account with only unrelated properties, then select a matching one. Verify repeat consent is unnecessary for an existing valid link and GA4 is optional.

**Related tests** · [content.test.ts 674–729](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/content.test.ts#L674-L729)

### 26.11 Launch idempotence and stale selections

**Aligned** · The overlapping rule is duplicate launch prevention. DispatchSEO initiates launch from onboarding while Pedicule requires activation. Concurrent multi-session behavior remains a regression check.

**DispatchSEO** · The finishing request conditionally claims setup_connected_at. Only the winner attempts to enqueue launch. [page.tsx 354–368](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/onboarding/page.tsx#L354-L368)

**Pedicule** · An explicit activation checks the latest repository SHA, branch and status. queue_launch uses the connection row and returns success for an already active or completed task. [content-routes.ts 242–253](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/content-routes.ts#L242-L253) · [content.ts 114–120](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content.ts#L114-L120) · [0034_content_onboarding.sql 75–88](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0034_content_onboarding.sql#L75-L88)

**Acceptance check** · Activate twice concurrently, repeat after completion, then simulate a different repository revision. Expect one launch and a recheck requirement for a changed selection.

**Related tests** · [content.test.ts 721–750](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/content.test.ts#L721-L750)

### 26.12 First-article progress and recovery

**Partial** · Finishing setup gives no equivalent single progress view through the first article. Separate a stalled activation from a blocked planning or writing step.

**DispatchSEO** · DispatchSEO distinguishes writing, publishing and live article evidence. The separate agent setup recovery path guards re-dispatch of work that never started. [setup-path-core.ts 850–883](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/setup-path-core.ts#L850-L883) · [first-article-progress.ts 58–102](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/first-article-progress.ts#L58-L102) · [setup-retry.ts 42–68](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/setup-retry.ts#L42-L68)

**Pedicule** · Setup reports activation, surfaces errors and links to the content queue. Analysis and writing configuration remain separate from the launch task. [index.tsx 492–533](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/index.tsx#L492-L533) · [queue.ts 273–305](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/queue.ts#L273-L305) · [keyword-cycle.tsx 52–75](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/keyword-cycle.tsx#L52-L75)

**Acceptance check** · Close the browser immediately after activation. Resume after a worker interruption and inspect whether progress locates the exact unfinished step without new model purchases.

**Related tests** · [content.test.ts 721–750](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/content.test.ts#L721-L750)

### 26.13 Qualification evidence and form prefill

**Partial** · The Google sign-in flow has no corresponding durable pre-project diagnosis. Retain the simple URL entry and distinguish a known incompatibility from an inconclusive probe. This reference path is separate from cloudSetupFlow.

**DispatchSEO** · The separate qualifier action accepts an optional domain and records the platform, confidence, detection signals and verdict per user. The older setup path can recover a domain and choices from this result. Cloud selects its writer without asking an AI question. Probe failure lets setup proceed. [actions.ts 28–36](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/qualify/actions.ts#L28-L36) · [actions.ts 50–65](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/qualify/actions.ts#L50-L65) · [qualifier.ts 132–145](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/qualifier.ts#L132-L145) · [qualifier.ts 227–256](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/qualifier.ts#L227-L256) · [page.tsx 700–712](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/onboarding/page.tsx#L700-L712) · [setup-actions.ts 75–95](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/setup-actions.ts#L75-L95)

**Pedicule** · The start endpoint normalizes the URL and resolves a workspace project. The content setup view infers discovery from a profile, website read or scanned pages and shows later connection state. [start-website.tsx 13–36](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/start/start-website.tsx#L13-L36) · [sites.ts 93–110](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/sites.ts#L93-L110) · [content-routes.ts 162–181](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/content-routes.ts#L162-L181)

**Acceptance check** · Interrupt setup after a successful platform probe and restart on another device. Compare an unsupported platform and a temporary timeout. Confirm which findings survive and avoid requiring manual keyword or AI choices.

**Related tests** · [website.spec.ts 69–117](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/website.spec.ts#L69-L117)

### 26.14 Dashboard access before content activation

**Different** · Keep monitoring accessible before content setup. A returning user should reach the next incomplete action without a blanket redirect or automatic launch.

**DispatchSEO** · requireOnboarded redirects guarded pages if no scoped project qualifies. Cloud recognizes a completed connection, installed pipeline, saved finale or a legacy repository connection. Degraded project reads avoid a redirect loop. [onboarding-gate.ts 37–50](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/onboarding-gate.ts#L37-L50) · [onboarding-gate.ts 87–92](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/onboarding-gate.ts#L87-L92) · [page.tsx 416–422](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/%28dashboard%29/dashboard/page.tsx#L416-L422) · [page.tsx 59–64](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/%28dashboard%29/keywords/page.tsx#L59-L64)

**Pedicule** · The dashboard resolves current workspace access. Owners can create a site or an empty monitoring project. Members see only assigned projects. GitHub and Google prerequisites govern content activation separately. [page.tsx 90–118](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/page.tsx#L90-L118) · [projects.tsx 138–172](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/projects.tsx#L138-L172) · [index.tsx 143–150](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/index.tsx#L143-L150)

**Acceptance check** · Sign in with no projects, then with a monitoring-only project, then with a completed site and an unfinished one. Check access, dashboard destinations and whether the unfinished project can be resumed without switching the other one.

**Related tests** · [workspaces.spec.ts 90–118](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/workspaces.spec.ts#L90-L118)

### 26.15 Safe setup resume after a lost repository

**Aligned** · The shared protection is preventing unintended writes on page load. Pedicule has no legacy wizard screen to migrate. Check stale tabs and concurrent revocation against the backend as well.

**DispatchSEO** · The default cloud path resolves current project state. The legacy wizard validates saved screens, corrects the branch, falls back to the GitHub step on unknown state and forces that step if the repository is missing. An unknown screen cannot by itself trigger installation. [page.tsx 290–299](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/onboarding/page.tsx#L290-L299) · [page.tsx 676–690](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/onboarding/page.tsx#L676-L690) · [wizard-branch.ts 62–84](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/wizard-branch.ts#L62-L84) · [wizard-screens.ts 29–41](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/wizard-screens.ts#L29-L41) · [legacy-resume.ts 51–72](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/onboarding/legacy-resume.ts#L51-L72) · [legacy-resume.ts 85–93](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/onboarding/legacy-resume.ts#L85-L93)

**Pedicule** · The setup page recomputes readiness from live connection state. A missing or revoked repository prevents readiness even if a prior launch completed. The activation request comes from an explicit action. [content-routes.ts 147–181](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/content-routes.ts#L147-L181) · [index.tsx 143–150](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/index.tsx#L143-L150) · [index.tsx 523–537](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/index.tsx#L523-L537)

**Acceptance check** · Open setup after a successful launch, revoke the installation elsewhere and reload a saved URL. Expect the connection step, no automatic activation and no new repository operations.

**Related tests** · [content.test.ts 721–750](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/content.test.ts#L721-L750)

[Back to all stages](README.md)
