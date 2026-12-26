# Stage 29 · Keyword research and rank tracking

[All stages](README.md) · [Previous stage](28-google-search-intelligence.md) · [Next stage](30-opportunity-discovery-and-clustering.md) · [Magnify evidence](magnify.md)

What the system buys, reuses, measures and reports. Scheduled rank tracking and one-time search result snapshots have different purposes.

The comparison uses DispatchSEO `3926fea` and Pedicule `eb02110`. [Status definitions](README.md#status-definitions) describe the evidence required for each result. The checks below are acceptance scenarios.

| ID | Decision | Status |
| --- | --- | --- |
| [29.01](#2901-credential-selection-and-project-scope) | Credential selection and project scope | Different |
| [29.02](#2902-first-paid-check-readiness) | First paid check readiness | Missing |
| [29.03](#2903-search-provider-selection) | Search provider selection | Different |
| [29.04](#2904-market-and-language-validation) | Market and language validation | Partial |
| [29.05](#2905-overview-and-bulk-difficulty-input-limits) | Overview and bulk difficulty input limits | Different |
| [29.06](#2906-expansion-endpoints-and-return-depth) | Expansion endpoints and return depth | Partial |
| [29.07](#2907-metric-shape-language-filtering-and-missing-values) | Metric shape, language filtering and missing values | Partial |
| [29.08](#2908-cache-scope-and-requested-result-size) | Cache scope and requested result size | Different |
| [29.09](#2909-domain-authority-when-a-successful-query-is-empty) | Domain authority when a successful query is empty | Partial |
| [29.10](#2910-domain-rating-history-and-scheduled-refresh) | Domain rating history and scheduled refresh | Partial |
| [29.11](#2911-quote-task-settlement-and-duplicate-charges) | Quote, task settlement and duplicate charges | Different |
| [29.12](#2912-retry-after-ambiguous-provider-delivery) | Retry after ambiguous provider delivery | Different |
| [29.13](#2913-tracked-keyword-lifecycle) | Tracked keyword lifecycle | Missing |
| [29.14](#2914-daily-ranks-and-weekly-sweeps) | Daily ranks and weekly sweeps | Partial |
| [29.15](#2915-shallow-misses-and-deep-confirmation) | Shallow misses and deep confirmation | Partial |
| [29.16](#2916-pending-tasks-and-expiry) | Pending tasks and expiry | Partial |
| [29.17](#2917-google-redirect-and-rank-matching) | Google redirect and rank matching | Aligned |
| [29.18](#2918-first-page-features-and-history-separation) | First-page features and history separation | Aligned |
| [29.19](#2919-ai-overview-attribution-in-rank-sweeps) | AI Overview attribution in rank sweeps | Partial |
| [29.20](#2920-agent-keyword-lookup-and-live-rank-tools) | Agent keyword lookup and live rank tools | Missing |
| [29.21](#2921-ranking-dashboard-and-comparisons) | Ranking dashboard and comparisons | Partial |
| [29.22](#2922-demand-across-written-and-upcoming-articles) | Demand across written and upcoming articles | Missing |
| [29.23](#2923-free-search-phrase-expansion-for-agents) | Free search phrase expansion for agents | Missing |
| [29.24](#2924-first-page-count-after-a-deep-rank-check) | First-page count after a deep rank check | Partial |
| [29.25](#2925-difficulty-boundaries-and-queue-labels) | Difficulty boundaries and queue labels | Partial |

### 29.01 Credential selection and project scope

**Different** · BYOK intentionally removes shared funding and default credentials. Preserve project isolation when changing providers.

**DispatchSEO** · credsForProject decrypts the project password, fails closed on decryption errors and can select deployment credentials or a funded platform account when a project has none. [dataforseo.ts 76–99](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo.ts#L76-L99) · [dataforseo.ts 108–148](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo.ts#L108-L148)

**Pedicule** · keywordResearchService pins a verified DataForSEO connection and version authorized for the project. The credential contains the account login and password. [keyword-research.ts 451–469](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-research.ts#L451-L469) · [keyword-research.ts 503–518](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-research.ts#L503-L518) · [provider-credentials.ts 34–47](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/provider-credentials.ts#L34-L47)

**Acceptance check** · Verify one project, leave a second unconnected, then revoke the first key. Both must refuse new paid submissions.

**Related tests** · [keyword-research.test.ts 80–104](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/keyword-research.test.ts#L80-L104) · [keywords.spec.ts 198–250](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/keywords.spec.ts#L198-L250)

### 29.02 First paid check readiness

**Missing** · A valid empty account can reach the paid task path without an explanation that it has no funds.

**DispatchSEO** · dataforseoCronReadiness checks user_data for money.balance on customer accounts without previous SERP tasks. A failed balance read or balance below $0.01 skips rank work. The fetch specifies a 10-second timeout and 300-second revalidation. [dataforseo-readiness.ts 50–90](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo-readiness.ts#L50-L90) · [dataforseo-balance.ts 17–39](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo-balance.ts#L17-L39)

**Pedicule** · dataForSeo checks the login and status from user_data. The quote uses verified connection state and the worker reacts to errors after submission. [verify-provider.ts 87–105](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/verify-provider.ts#L87-L105) · [keyword-research.ts 453–469](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-research.ts#L453-L469) · [keyword-processor.ts 26–33](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/keyword-processor.ts#L26-L33)

**Acceptance check** · On a newly connected account with no funds, expect a readiness message and zero paid tasks. Repeat with an unreadable balance and an account with prior tasks.

**Related tests** · No direct test identified in this review.

### 29.03 Search provider selection

**Different** · Stage 29 explicitly selected DataForSEO. SerpApi-only rank checks have no local equivalent and are outside that provider choice.

**DispatchSEO** · serpProviderForProject selects DataForSEO or the site's SerpApi key for organic results. It respects the configured source. [serp.ts 60–80](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/serp.ts#L60-L80) · [serp.ts 162–180](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/serp.ts#L162-L180)

**Pedicule** · Research looks up DataForSEO credentials and dispatches only to DataForSEO. [keyword-research.ts 453–469](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-research.ts#L453-L469) · [keyword-provider.ts 340–358](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/keyword-provider.ts#L340-L358)

**Acceptance check** · Select a project without DataForSEO and verify that the dashboard identifies the required provider and sends no searches to another service.

**Related tests** · [keywords.spec.ts 255–280](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/keywords.spec.ts#L255-L280)

### 29.04 Market and language validation

**Partial** · The fourteen countries match but language sets and selection behavior differ. Germany with English falls back to German in manual research. Israel offers Arabic instead of English.

**DispatchSEO** · MARKETS and validateMarket define the accepted language codes per project market, including English in Germany and Israel. [market.ts 17–124](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/market.ts#L17-L124) · [market.ts 141–154](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/market.ts#L141-L154)

**Pedicule** · keywordLanguage derives a supported language from the site profile with a fallback to the first supported code. Autonomous research rejects an incompatible site language. [keywords.ts 3–29](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/keywords.ts#L3-L29) · [keyword-seeds.ts 199–203](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-seeds.ts#L199-L203) · [research-cycle.ts 255–258](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/research-cycle.ts#L255-L258)

**Acceptance check** · Check Germany with English, Israel with English and Arabic, India with Hindi and Canada with French. Show the resolved country and language before any charge and explicitly identify unsupported pairs.

**Related tests** · [keyword-provider.test.ts 43–51](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/keyword-provider.test.ts#L43-L51) · [keywords.spec.ts 302–317](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/keywords.spec.ts#L302-L317)

### 29.05 Overview and bulk difficulty input limits

**Different** · The intended autonomous batches fit these caps. Provider adapters are narrower for independently supplied lists and invalid mixed inputs.

**DispatchSEO** · keywordOverview measures multiple proposals. bulkKeywordDifficulty normalizes unique terms, drops oversized entries, and accepts up to 1,000 valid inputs at the transport layer. [dataforseo.ts 695–717](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo.ts#L695-L717) · [dataforseo.ts 729–757](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo.ts#L729-L757) · [research.ts 775–788](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L775-L788)

**Pedicule** · keywordPlan limits one overview to 30 terms and a recovery task to 200. It rejects the whole request on an invalid input. Seed validation and the purchase planner narrow the batch upstream. [keyword-provider.ts 63–84](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/keyword-provider.ts#L63-L84) · [keyword-provider.ts 112–117](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/keyword-provider.ts#L112-L117) · [keyword-seeds.ts 18–47](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-seeds.ts#L18-L47) · [keyword-purchases.ts 132–150](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-purchases.ts#L132-L150)

**Acceptance check** · Pass a repeated term, a term longer than 80 characters and one valid term. Confirm the planner preserves usable unique terms and splits or refuses oversized work before payment.

**Related tests** · [keyword-provider.test.ts 97–121](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/keyword-provider.test.ts#L97-L121) · [keyword-provider.test.ts 348–387](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/keyword-provider.test.ts#L348-L387) · [keyword-seeds.test.ts 818–916](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/keyword-seeds.test.ts#L818-L916)

### 29.06 Expansion endpoints and return depth

**Partial** · A manual lookup can purchase an additional related-keyword task even when suggestions suffice. Its coverage and charge differ from the reference tool.

**DispatchSEO** · keywordSuggestions orders a seed's phrases by volume and filters language and zero demand at the provider. The current keyword_ideas tool uses suggestions alone. relatedKeywords remains a separate nested endpoint. [dataforseo.ts 623–649](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo.ts#L623-L649) · [dataforseo.ts 658–684](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo.ts#L658-L684) · [route.ts 3282–3308](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L3282-L3308)

**Pedicule** · The autonomous path buys up to 100 suggestions per seed. Manual research bundles 20 suggestions and 10 related results per selected phrase with the correct nested provider filters. [keyword-provider.ts 118–141](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/keyword-provider.ts#L118-L141) · [keyword-research.ts 91–106](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-research.ts#L91-L106) · [keyword-purchases.ts 152–190](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-purchases.ts#L152-L190)

**Acceptance check** · Compare the outgoing request list and receipt totals for a single seed with 100 suggestions. Separate the manual related search from the autonomous purchase count.

**Related tests** · [keyword-provider.test.ts 52–96](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/keyword-provider.test.ts#L52-L96) · [keyword-provider.test.ts 315–347](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/keyword-provider.test.ts#L315-L347) · [keyword-seeds.test.ts 917–993](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/keyword-seeds.test.ts#L917-L993)

### 29.07 Metric shape, language filtering and missing values

**Partial** · CPC and advertising competition are discarded. The report cannot show these signals even when a provider returns them. It adds provider intent.

**DispatchSEO** · mapLabsItems reads nested or flat Labs results including search volume, difficulty, CPC, advertising competition and detected language. The tool filters foreign results and merges repeated terms. [dataforseo.ts 544–581](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo.ts#L544-L581) · [route.ts 3314–3339](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L3314-L3339)

**Pedicule** · metrics normalizes the keyword and retains volume, difficulty and main search intent. It filters flagged or mismatched languages and uses null for unknown numeric fields. [keyword-provider.ts 155–187](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/keyword-provider.ts#L155-L187) · [keywords.ts 39–45](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/keywords.ts#L39-L45) · [keyword-research.ts 227–274](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-research.ts#L227-L274)

**Acceptance check** · Compare flat and nested rows containing CPC, competition, zero volume, unknown difficulty and an unrelated language. Verify the exact surviving fields and language.

**Related tests** · [keyword-provider.test.ts 97–121](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/keyword-provider.test.ts#L97-L121) · [keyword-provider.test.ts 315–347](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/keyword-provider.test.ts#L315-L347) · [keyword-seeds.test.ts 1299–1350](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/keyword-seeds.test.ts#L1299-L1350)

### 29.08 Cache scope and requested result size

**Different** · Project-level reuse protects isolation. The 90-run limit can evict entries before 30 days. Autonomous seed filtering can count a 20-result manual lookup or a related query as already expanded, skipping the wider 100-result request.

**DispatchSEO** · readCache keys by endpoint, normalized seed, location and language for 30 days. A larger request refetches when a smaller cached response exhausted its requested size. [keyword-research-cache.ts 25–58](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/keyword-research-cache.ts#L25-L58) · [keyword-research-cache.ts 96–126](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/keyword-research-cache.ts#L96-L126)

**Pedicule** · loadResearch selects up to 90 compatible runs in the same workspace, project and country. researchPlan shares previous automated suggestions with manual ideas and applies language and age checks. [keyword-research.ts 45–72](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-research.ts#L45-L72) · [keyword-research.ts 327–358](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-research.ts#L327-L358) · [keyword-planner.ts 94–151](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-planner.ts#L94-L151) · [keyword-planner.ts 353–378](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-planner.ts#L353-L378)

**Acceptance check** · Repeat the same search immediately, switch language, switch project, and repeat after 91 intervening runs. Inspect charged task counts including a 20-result lookup followed by a 100-result request.

**Related tests** · [keyword-research.test.ts 155–185](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/keyword-research.test.ts#L155-L185) · [keyword-seeds.test.ts 561–639](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/keyword-seeds.test.ts#L561-L639) · [keyword-seeds.test.ts 1188–1226](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/keyword-seeds.test.ts#L1188-L1226)

### 29.09 Domain authority when a successful query is empty

**Partial** · A new site with a confirmed empty backlink profile looks indistinguishable from missing metrics. Spam score and referring root domains are omitted.

**DispatchSEO** · backlinksSummary returns zero rank and link counts for a successful request with no indexed profile. It also returns referring root domains and spam score when available. [dataforseo.ts 774–820](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo.ts#L774-L820) · [domain-rating.ts 49–82](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/domain-rating.ts#L49-L82)

**Pedicule** · The worker uses a live summary with subdomains and converts rank from 0–1000 to 0–100. A successful empty response leaves individual metrics null. [keyword-provider.ts 51–62](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/keyword-provider.ts#L51-L62) · [keyword-provider.ts 272–287](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/keyword-provider.ts#L272-L287) · [keyword-results.tsx 300–307](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/keyword-results.tsx#L300-L307)

**Acceptance check** · Compare an empty successful response, explicit rank zero, an unavailable endpoint and populated backlink counts. Verify zero and unknown remain distinguishable.

**Related tests** · [keyword-provider.test.ts 122–142](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/keyword-provider.test.ts#L122-L142)

### 29.10 Domain rating history and scheduled refresh

**Partial** · No equivalent independent refresh or first-referring-domain history is exposed. A market change can repurchase domain-level information.

**DispatchSEO** · refreshDomainRatingIfStale refreshes before the 30-day expiry at 27.5 days. getDomainRatingHistory and firstReferringDomainsAt expose historical signals. [domain-rating.ts 22–27](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/domain-rating.ts#L22-L27) · [domain-rating.ts 84–148](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/domain-rating.ts#L84-L148) · [domain-rating.ts 159–198](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/domain-rating.ts#L159-L198)

**Pedicule** · Domain measurements are bundled with qualifying research and exposed as one strength summary filtered through the market's runs. [keyword-research.ts 48–72](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-research.ts#L48-L72) · [keyword-research.ts 91–106](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-research.ts#L91-L106) · [keyword-purchases.ts 97–114](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-purchases.ts#L97-L114) · [keyword-results.tsx 300–307](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/keyword-results.tsx#L300-L307)

**Acceptance check** · Run research in two countries for the same domain and compare summary purchases. Check an idle domain at 28 days and retrieve its first nonzero referring-domain date.

**Related tests** · [keyword-research.test.ts 155–182](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/keyword-research.test.ts#L155-L182)

### 29.11 Quote, task settlement and duplicate charges

**Different** · The BYOK workflow adds explicit quote consistency and receipt accounting without reference subscription gates. Live parity needs reconciliation against the provider statement.

**DispatchSEO** · postSerpTasks stores accepted provider task identifiers and meters the response cost for metered accounts. Failed postings remain separate from accepted tasks. [dataforseo-tasks.ts 156–193](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo-tasks.ts#L156-L193) · [dataforseo-usage.ts 100–127](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo-usage.ts#L100-L127)

**Pedicule** · The service fingerprints the quote, reserves expected units, matches task receipts, and reports actual per-task costs. Scheduled confirmations are included in the quote. [keyword-research.ts 469–524](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-research.ts#L469-L524) · [keyword-provider.ts 297–338](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/keyword-provider.ts#L297-L338) · [keyword-runner.ts 20–59](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-runner.ts#L20-L59) · [keyword-results.tsx 68–110](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/keyword-results.tsx#L68-L110)

**Acceptance check** · Submit the same quote twice and collect a response echoing the posting charge. Compare fresh provider task IDs, the dashboard ledger and the provider account total. A stale changed quote must be rejected.

**Related tests** · [keyword-research.test.ts 123–176](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/keyword-research.test.ts#L123-L176) · [keyword-provider.test.ts 199–253](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/keyword-provider.test.ts#L199-L253) · [keyword-provider.test.ts 298–314](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/keyword-provider.test.ts#L298-L314)

### 29.12 Retry after ambiguous provider delivery

**Different** · The local path prioritizes avoiding duplicate purchases when the original charge is unknown. A stalled run needs reconciliation before the owner can resume.

**DispatchSEO** · The synchronous DataForSEO wrapper retries transient failures after one and three seconds. Asynchronous submissions persist accepted provider IDs separately. [dataforseo.ts 166–206](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo.ts#L166-L206) · [dataforseo-tasks.ts 166–191](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo-tasks.ts#L166-L191)

**Pedicule** · A submission exception leaves the run uncertain. Quoting recognizes that status and prevents another automatic submission. Overspend and selected provider errors stop the remaining work. [keyword-processor.ts 11–34](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/keyword-processor.ts#L11-L34) · [keyword-runner.ts 20–58](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-runner.ts#L20-L58) · [keyword-research.ts 480–509](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-research.ts#L480-L509)

**Acceptance check** · Terminate delivery between acceptance and receipt storage. Verify no duplicate paid POST after restart, expose the unresolved task and demonstrate how to restore eligibility.

**Related tests** · [keyword-research.test.ts 238–255](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/keyword-research.test.ts#L238-L255)

### 29.13 Tracked keyword lifecycle

**Missing** · There is no independent tracking portfolio that persists through changes in seed selection or accepts newly published keywords automatically.

**DispatchSEO** · track_keywords maintains a project tracking set. trackPublishedKeyword adds a published term and suggestion metrics without overwriting an existing entry. [route.ts 2296–2326](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L2296-L2326) · [route.ts 2348–2402](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L2348-L2402) · [tracking.ts 16–51](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/tracking.ts#L16-L51)

**Pedicule** · collectSeeds derives a transient tracking flag, with at most three tracked phrases in a manual request. rankSchedule uses the current seeds. [keyword-seeds.ts 255–280](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-seeds.ts#L255-L280) · [rank-tracking.ts 44–55](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/rank-tracking.ts#L44-L55) · [keyword-research.ts 91–117](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-research.ts#L91-L117)

**Acceptance check** · Track four distinct terms, publish a fifth, then change the home page. All five should remain tracked once with their original measurement history.

**Related tests** · [keyword-research.test.ts 117–125](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/keyword-research.test.ts#L117-L125) · [keyword-seeds.test.ts 24–91](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/keyword-seeds.test.ts#L24-L91)

### 29.14 Daily ranks and weekly sweeps

**Partial** · Time-based eligibility does not independently schedule repeat rank checks. Mixing new and top-30 terms can raise all due tasks to depth 100.

**DispatchSEO** · queueDailyRankTasks excludes in-flight entries, checks active top-30 terms daily, schedules Monday top-100 sweeps and rotates dormant checks across four weekly slots. [dataforseo-tasks.ts 198–224](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo-tasks.ts#L198-L224) · [dataforseo-tasks.ts 278–316](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo-tasks.ts#L278-L316) · [dataforseo-tasks.ts 344–391](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo-tasks.ts#L344-L391)

**Pedicule** · rankSchedule looks back 35 days. Manual runs use rolling day, week and 28-day windows and share the deepest required depth across the due set. Autonomous shortlist work buys snapshots. [rank-tracking.ts 50–105](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/rank-tracking.ts#L50-L105) · [keyword-research.ts 107–118](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-research.ts#L107-L118) · [keywords.tsx 178–195](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/keywords.tsx#L178-L195) · [keyword-purchases.ts 192–220](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-purchases.ts#L192-L220)

**Acceptance check** · Keep a top-10, position-50, unseen and dormant term for five weeks. Compare daily postings, Monday sweeps and dormant rotation without manual intervention.

**Related tests** · [keyword-research.test.ts 177–231](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/keyword-research.test.ts#L177-L231)

### 29.15 Shallow misses and deep confirmation

**Partial** · The successful deep recovery is covered. A missing, delayed or failed second receipt must also avoid exposing a false shallow drop. The schedule has no separate daily confirmation ledger.

**DispatchSEO** · collectSerpResults withholds a shallow miss and requests a deeper confirmation once per keyword per day before writing a missing rank. [dataforseo-tasks.ts 496–562](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo-tasks.ts#L496-L562)

**Pedicule** · confirmDrops appends a depth-100 task for missing previously ranked terms after the depth-30 batch completes. Evidence reads rank receipts in reverse step order and deduplicates dates. [rank-tracking.ts 14–40](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/rank-tracking.ts#L14-L40) · [rank-tracking.ts 77–103](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/rank-tracking.ts#L77-L103) · [keyword-research.ts 279–297](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-research.ts#L279-L297)

**Acceptance check** · Start at rank 4, miss at 30 and recover at 32. Sample the dashboard before confirmation, after a failed deep task and after completion. Only confirmed results should change the trend.

**Related tests** · [keyword-research.test.ts 183–233](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/keyword-research.test.ts#L183-L233)

### 29.16 Pending tasks and expiry

**Partial** · The expiry clock starts with the run. Individual task submissions can occur later. Polling volume grows with the number of pending tasks.

**DispatchSEO** · abandonStalePending closes tasks older than 24 hours. collectSerpResults first queries ready IDs, then fetches individual results. [dataforseo-tasks.ts 421–435](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo-tasks.ts#L421-L435) · [dataforseo-tasks.ts 458–486](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo-tasks.ts#L458-L486) · [dataforseo-tasks.ts 509–536](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo-tasks.ts#L509-L536)

**Pedicule** · The worker polls individual pending IDs through task_get/advanced, delays the next poll by 30 seconds and expires pending requests 24 hours after run creation. [keyword-provider.ts 144–153](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/keyword-provider.ts#L144-L153) · [keyword-provider.ts 257–273](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/keyword-provider.ts#L257-L273) · [keyword-processor.ts 35–56](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/keyword-processor.ts#L35-L56) · [keyword-runner.ts 45–59](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-runner.ts#L45-L59)

**Acceptance check** · Delay POST until hour 23, return pending at hour 25 and then complete. Compare expiry against posting time and confirm that a pending task never causes another POST.

**Related tests** · [keyword-provider.test.ts 199–253](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/keyword-provider.test.ts#L199-L253) · [keyword-research.test.ts 137–154](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/keyword-research.test.ts#L137-L154)

### 29.17 Google redirect and rank matching

**Aligned** · The domain matching rule agrees for valid organic rows. Missing breadcrumb and invalid URL cases still require comparison on a real provider response.

**DispatchSEO** · mapOrganicItems recovers a destination domain from a Google redirect breadcrumb. bestPositionForDomain treats domain and subdomain matches as owned. [dataforseo.ts 432–478](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo.ts#L432-L478)

**Pedicule** · organicResults uses absolute positions, validates URLs, extracts a breadcrumb host on Google redirects, removes www and sorts by position. rankPosition accepts the target and subdomains. [keyword-provider.ts 189–225](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/keyword-provider.ts#L189-L225) · [rank-tracking.ts 4–10](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/rank-tracking.ts#L4-L10)

**Acceptance check** · Supply a sibling host, a matching subdomain and a Google redirect with a valid breadcrumb. Verify the best owned absolute position and that lookalike suffixes are excluded.

**Related tests** · [keyword-provider.test.ts 199–253](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/keyword-provider.test.ts#L199-L253)

### 29.18 First-page features and history separation

**Aligned** · The scoring inputs are present. Pedicule combines features from the two reference calls. Their freshness and completeness need comparison against the same market response.

**DispatchSEO** · serpResearch returns organic links, questions and related searches. serpSnapshot requests depth 10 with asynchronous AI Overviews and counts forum blocks for scoring. [dataforseo.ts 848–889](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo.ts#L848-L889) · [dataforseo.ts 902–929](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo.ts#L902-L929)

**Pedicule** · A live first-page snapshot carries questions, related searches, result timestamps, overview presence and forum count. It updates the current sample without appending to rank history. [keyword-provider.ts 85–98](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/keyword-provider.ts#L85-L98) · [keyword-provider.ts 227–245](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/keyword-provider.ts#L227-L245) · [keyword-research.ts 299–324](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-research.ts#L299-L324)

**Acceptance check** · Read a first page with an AI Overview, dated results, questions, related searches and two forum blocks. Match scores and verify that the snapshot does not append a tracked rank.

**Related tests** · [keyword-provider.test.ts 388–410](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/keyword-provider.test.ts#L388-L410) · [keyword-seeds.test.ts 994–1043](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/keyword-seeds.test.ts#L994-L1043)

### 29.19 AI Overview attribution in rank sweeps

**Partial** · The rank series lacks weekly cited-domain and URL attribution. Separate AI answer tracking does not bind citations to those rank tasks.

**DispatchSEO** · parseAiOverview deduplicates top-level and nested references. Weekly sweep collection stores overview snapshots alongside rank checks. [dataforseo.ts 321–338](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo.ts#L321-L338) · [dataforseo-tasks.ts 304–312](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo-tasks.ts#L304-L312) · [dataforseo-tasks.ts 563–579](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo-tasks.ts#L563-L579)

**Pedicule** · The keyword path stores a presence flag. Only the separate first-page snapshot explicitly requests asynchronous overviews. [keyword-provider.ts 99–110](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/keyword-provider.ts#L99-L110) · [keyword-provider.ts 227–245](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/keyword-provider.ts#L227-L245) · [keywords.ts 71–89](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/keywords.ts#L71-L89)

**Acceptance check** · Use a weekly sweep where the same URL appears twice across nested references. Expect one attributed reference and a separate absent-overview observation on the next sweep.

**Related tests** · [keyword-provider.test.ts 388–410](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/keyword-provider.test.ts#L388-L410)

### 29.20 Agent keyword lookup and live rank tools

**Missing** · No equivalent standalone MCP keyword expansion or live organic check is exposed. Reading an existing brief cannot replace an arbitrary market query.

**DispatchSEO** · check_serp runs live organic checks. suggest_keywords and keyword_ideas expose keyword discovery to agents. Live transient failures can fall back to shallower depths. [route.ts 2918–2960](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L2918-L2960) · [route.ts 3173–3210](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L3173-L3210) · [route.ts 3282–3339](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L3282-L3339) · [dataforseo.ts 376–415](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/dataforseo.ts#L376-L415)

**Pedicule** · Workspace routes expose keyword reports and quoted research. The agent content interface exposes saved queue items and drafting operations. [workspace-routes.ts 386–408](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/workspace-routes.ts#L386-L408) · [agent-operations.ts 413–444](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/agent-operations.ts#L413-L444)

**Acceptance check** · Enumerate agent tools and request a fresh market-specific search plus a repeated cached expansion. Confirm scoped credentials and receipt totals through the agent interface.

**Related tests** · [keywords.spec.ts 255–280](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/keywords.spec.ts#L255-L280)

### 29.21 Ranking dashboard and comparisons

**Partial** · No equivalent persistent portfolio with aggregate weekly gains and losses is exposed. A current page sample and historical rank have different depths.

**DispatchSEO** · KeywordsPage computes tracked counts, top-ten positions and seven-day movement. get_rankings exposes the tracking data to clients. [page.tsx 56–114](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/%28dashboard%29/keywords/page.tsx#L56-L114) · [page.tsx 116–187](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/%28dashboard%29/keywords/page.tsx#L116-L187) · [route.ts 2405–2445](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L2405-L2445)

**Pedicule** · The keyword detail drawer shows dated positions and competitor matches. The report sorts by volume and difficulty and overlays the latest page sample. [keyword-results.tsx 128–207](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/keyword-results.tsx#L128-L207) · [keyword-research.ts 279–324](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-research.ts#L279-L324)

**Acceptance check** · Load two movers, an unranked term, an unchecked term and a competitor subdomain. Compare aggregate weekly gains, losses and row-level rank provenance.

**Related tests** · [keyword-research.test.ts 227–232](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/keyword-research.test.ts#L227-L232) · [keywords.spec.ts 302–317](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/keywords.spec.ts#L302-L317)

### 29.22 Demand across written and upcoming articles

**Missing** · The dashboard has no comparable cross-state demand total or per-field tracked-to-suggestion fallback. Search volume measures query demand, so it must be labeled separately from visits.

**DispatchSEO** · keywordStatsBulk reads tracked and suggestion measurements in bulk. Each field prefers the tracking row and falls back to a measured suggestion. TopicDemand totals positive volumes across nonfailed articles and queued ideas. [article-keyword-stats.ts 41–62](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-keyword-stats.ts#L41-L62) · [article-keyword-stats.ts 65–88](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-keyword-stats.ts#L65-L88) · [topic-demand.tsx 53–88](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/%28dashboard%29/dashboard/topic-demand.tsx#L53-L88)

**Pedicule** · The keyword report groups terms and the queue exposes topic-level priority and progress. Neither response combines measured demand with upcoming, in-progress and live article states. [keyword-research.ts 173–202](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-research.ts#L173-L202) · [keyword-research.ts 319–325](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-research.ts#L319-L325) · [content-queue.ts 56–94](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/content-queue.ts#L56-L94) · [brief.tsx 372–397](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/brief.tsx#L372-L397)

**Acceptance check** · Use live and queued topics at 500 and 200 monthly searches, a failed article at 800 and a volume-unknown topic. Expect a displayed total of 700 with the unknown explicitly identified.

**Related tests** · No direct test identified in this review.

### 29.23 Free search phrase expansion for agents

**Missing** · An agent starting from one unseen term cannot obtain these variants before paid measurement. This is an MCP capability independent of standalone web utilities.

**DispatchSEO** · suggest_keywords passes project language to Google Autocomplete. expandKeyword combines the seed with up to eight modifiers, appends vs and for, runs each query independently and deduplicates successful phrases without volume estimates. [suggest.ts 7–23](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/suggest.ts#L7-L23) · [suggest.ts 30–53](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/suggest.ts#L30-L53) · [route.ts 3173–3198](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L3173-L3198)

**Pedicule** · Pedicule creates seeds from local evidence and extracts related questions from recent provider receipts. Its agent interface has no equivalent unmetered live expansion. [keyword-seeds.ts 253–272](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-seeds.ts#L253-L272) · [keyword-planner.ts 122–145](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-planner.ts#L122-L145) · [agent-operations.ts 414–428](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/agent-operations.ts#L414-L428)

**Acceptance check** · Use product photography with how, for and vs. Check the three modifier positions, removal of duplicate phrases and the seed, partial results on one failed lookup and zero paid keyword requests.

**Related tests** · No direct test identified in this review.

### 29.24 First-page count after a deep rank check

**Partial** · This overstates first-page visibility after a successful deep check. The database test explicitly recovers position 32 while the dashboard predicate would count it as first page.

**DispatchSEO** · The keywords dashboard counts non-null current positions at or below 10 as top-ten results. [page.tsx 102–112](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/%28dashboard%29/keywords/page.tsx#L102-L112)

**Pedicule** · rankPosition preserves deep organic results. The On the first page total counts every checked keyword with a non-null position, including positions 11 through 100. [rank-tracking.ts 4–9](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/rank-tracking.ts#L4-L9) · [keyword-research.ts 277–295](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-research.ts#L277-L295) · [keyword-results.tsx 258–286](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/keyword-results.tsx#L258-L286)

**Acceptance check** · Load current positions 4, 10, 11, 32 and missing. Expect two first-page terms out of five checked. The existing display counts four.

**Related tests** · [keyword-research.test.ts 208–231](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/keyword-research.test.ts#L208-L231)

### 29.25 Difficulty boundaries and queue labels

**Partial** · The first-pass eligibility arithmetic agrees. The queue lacks the second visual band and accessible difficulty labels. The reference stretch label should not be used as a rejection rule.

**DispatchSEO** · Domain ratings below 10, from 10, from 20 and from 35 set ordinary difficulty ceilings of 10, 15, 25 and 35. The hosted filter accepts equality. The queue uses strict less-than for its easy and stretch bands, with second boundaries 20, 25, 35 and 45. [kd-zones.ts 25–31](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/kd-zones.ts#L25-L31) · [research.ts 646–650](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L646-L650) · [math.ts 575–580](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/math.ts#L575-L580) · [page.tsx 47–55](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/%28dashboard%29/queue/page.tsx#L47-L55) · [queue-board.tsx 374–388](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/%28dashboard%29/queue/queue-board.tsx#L374-L388)

**Pedicule** · authority uses the same four ceilings, treating unknown rating as zero. Pedicule shows raw difficulty and the current research maximum. The wider search threshold adds five points. [keyword-authority.ts 1–7](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-authority.ts#L1-L7) · [keyword-planner.ts 36–57](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-planner.ts#L36-L57) · [idea-rules.ts 239–246](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-rules.ts#L239-L246) · [keyword-cycle.tsx 284–294](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/keyword-cycle.tsx#L284-L294) · [keyword-results.tsx 353–365](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/keyword-results.tsx#L353-L365)

**Acceptance check** · At ratings unknown, 9, 10, 20 and 35, test a keyword exactly at each ordinary ceiling. Verify eligibility and separately compare the label for an equal value and a missing difficulty.

**Related tests** · [keyword-seeds.test.ts 311–338](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/keyword-seeds.test.ts#L311-L338)

[Back to all stages](README.md)
