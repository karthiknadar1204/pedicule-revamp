# Stage 30 · Opportunity discovery and clustering

[All stages](README.md) · [Previous stage](29-keyword-research-and-rank-tracking.md) · [Next stage](31-content-queue-and-briefs.md) · [Magnify evidence](magnify.md)

Which subjects are considered, how overlapping intent is resolved and what changes an opportunity into an eligible action.

The comparison uses DispatchSEO `3926fea` and Pedicule `eb02110`. [Status definitions](README.md#status-definitions) describe the evidence required for each result. The checks below are acceptance scenarios.

| ID | Decision | Status |
| --- | --- | --- |
| [30.01](#3001-input-provenance-and-market-boundaries) | Input provenance and market boundaries | Different |
| [30.02](#3002-search-console-demand-threshold) | Search Console demand threshold | Partial |
| [30.03](#3003-search-console-topic-allocation) | Search Console topic allocation | Partial |
| [30.04](#3004-buyer-question-clustering-and-identifier-stability) | Buyer question clustering and identifier stability | Different |
| [30.05](#3005-search-clustering-versus-standalone-utility) | Search clustering versus standalone utility | Different |
| [30.06](#3006-existing-page-matching-and-evidence-selection) | Existing page matching and evidence selection | Different |
| [30.07](#3007-promotional-and-product-capability-claims) | Promotional and product capability claims | Partial |
| [30.08](#3008-article-versus-existing-page-recommendation) | Article versus existing-page recommendation | Different |
| [30.09](#3009-performance-driven-refresh-opportunities) | Performance-driven refresh opportunities | Partial |
| [30.10](#3010-competitor-and-omitted-brand-evidence) | Competitor and omitted-brand evidence | Different |
| [30.11](#3011-duplicate-prevention-across-drafts-pages-and-pending-work) | Duplicate prevention across drafts, pages and pending work | Partial |
| [30.12](#3012-owner-topic-exclusions) | Owner topic exclusions | Partial |
| [30.13](#3013-page-one-competition-score) | Page-one competition score | Aligned |
| [30.14](#3014-screening-priority-queue-order-and-dashboard-points) | Screening priority, queue order and dashboard points | Partial |
| [30.15](#3015-qualification-versus-evidence-readiness) | Qualification versus evidence readiness | Partial |
| [30.16](#3016-operational-recommendations-versus-editorial-work) | Operational recommendations versus editorial work | Different |
| [30.17](#3017-opportunity-explanation-and-source-navigation) | Opportunity explanation and source navigation | Different |
| [30.18](#3018-retired-weekly-discovery-route) | Retired weekly discovery route | Different |
| [30.19](#3019-trend-discovery-and-evidence) | Trend discovery and evidence | Missing |
| [30.20](#3020-trend-expansion-and-approval-policy) | Trend expansion and approval policy | Missing |
| [30.21](#3021-agent-research-instructions-for-alternate-product-descriptions) | Agent research instructions for alternate product descriptions | Partial |
| [30.22](#3022-agent-instructions-for-page-one-authority) | Agent instructions for page-one authority | Different |
| [30.23](#3023-separate-interactive-tool-queue) | Separate interactive tool queue | Partial |
| [30.24](#3024-agent-targeting-feedback-from-mature-pages) | Agent targeting feedback from mature pages | Missing |
| [30.25](#3025-referring-domain-trend-as-an-action-signal) | Referring-domain trend as an action signal | Missing |
| [30.26](#3026-suggested-backlink-work-and-completion-history) | Suggested backlink work and completion history | Missing |

### 30.01 Input provenance and market boundaries

**Different** · Monitoring answers can span multiple countries while keyword data is tied to the selected market. This is an additional Pedicule signal and must be labeled separately.

**DispatchSEO** · queueSearchConsoleDemand aggregates the project's search history. judgeCandidates receives a business profile and candidate searches with volume and difficulty. [research.ts 1540–1557](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L1540-L1557) · [research.ts 1831–1875](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L1831-L1875)

**Pedicule** · discoveryInputs combines saved market research and owned query-page observations with approved monitoring questions. opportunitySignals checks product, revision and company and deduplicates successful answer IDs. [opportunities.ts 132–167](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/opportunities.ts#L132-L167) · [opportunity-signals.ts 117–151](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/opportunity-signals.ts#L117-L151) · [opportunity-signals.ts 164–185](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/opportunity-signals.ts#L164-L185)

**Acceptance check** · Compare US and India views with one shared question, two current answer markets and one stale prompt revision. Only the search rows should switch markets. Exclude the stale answer.

**Related tests** · [opportunity-signals.test.ts 70–100](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-signals.test.ts#L70-L100) · [opportunities.spec.ts 313–391](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L313-L391)

### 30.02 Search Console demand threshold

**Partial** · The numeric cutoffs agree. Daily top queries and the top 250 owned query-page pairs can yield different candidates. The latter can split a query at the row limit.

**DispatchSEO** · Search Console discovery requires at least 25 available days, five observations, 30 impressions, a weighted position worse than 10 and a two-to-eight-word query. [research.ts 1528–1556](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L1528-L1556) · [research.ts 1567–1573](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L1567-L1573)

**Pedicule** · performance reads up to 250 country-specific query-page pairs for a complete 28-day window. searchDemand groups by normalized query with distinct days and impression-weighted position. Unmeasured terms keep null volume and difficulty. [opportunities.ts 70–92](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/opportunities.ts#L70-L92) · [search-opportunities.ts 11–65](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/search-opportunities.ts#L11-L65) · [opportunities.ts 140–166](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/opportunities.ts#L140-L166)

**Acceptance check** · Use two pages sharing a query, five unique days, 30 impressions and position 10.1. Include another page at row 251 and a truncated window. Compare counts and exclude incomplete results.

**Related tests** · [opportunity-planner.test.ts 285–311](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L285-L311) · [opportunity-planner.test.ts 853–876](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L853-L876) · [opportunities.test.ts 115–155](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunities.test.ts#L115-L155)

### 30.03 Search Console topic allocation

**Partial** · The populations differ. A rule-based improvement may follow another admission path. Current queue composition can produce a different allocation from all non-rejected guides.

**DispatchSEO** · The reference checks category, tag, name and domain words, exclusions and coverage. The allowance is floor((non-rejected guides + 6) / 2) minus existing Search Console guides, clamped between zero and six. [research.ts 1558–1586](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L1558-L1586) · [research.ts 1587–1604](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L1587-L1604)

**Pedicule** · chooseIdeas uses locally assembled site subjects, active Google-only work, saved ideas and queue history. Its Google allocation condition applies to assessed topics or new articles. [idea-queue.ts 22–32](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-queue.ts#L22-L32) · [idea-queue.ts 46–71](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-queue.ts#L46-L71) · [idea-inventory.ts 222–239](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-inventory.ts#L222-L239) · [idea-inventory.ts 268–299](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-inventory.ts#L268-L299)

**Acceptance check** · Start with zero, three and six search-derived guides and compare the next admitted count. Test a qualifying improvement with and without a model judgment.

**Related tests** · [opportunity-planner.test.ts 707–775](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L707-L775) · [opportunity-planner.test.ts 312–412](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L312-L412)

### 30.04 Buyer question clustering and identifier stability

**Different** · This creates one evidence bundle for multiple buyer questions. Adding an earlier-sorting member can change its identifier and invalidate a prior assessment or duplicate check.

**DispatchSEO** · filterCandidates compares normalized terms and coverage against prior topics and other surviving candidates. [math.ts 482–527](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/math.ts#L482-L527) · [math.ts 582–586](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/math.ts#L582-L586)

**Pedicule** · clusterTopics sorts questions, matches normalized unigrams and bigrams, and requires pairwise compatibility across a group. The first normalized question or keyword determines the ID. [topic-clustering.ts 18–40](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/topic-clustering.ts#L18-L40) · [topic-clustering.ts 59–92](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/topic-clustering.ts#L59-L92) · [topic-clustering.ts 130–148](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/topic-clustering.ts#L130-L148) · [topic-clustering.ts 165–195](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/topic-clustering.ts#L165-L195)

**Acceptance check** · Group two product-listing variants with a distinct batch-editing request. Reverse input order, then add a lexically earlier variant. Verify one active brief and stable evidence for the original need.

**Related tests** · [topic-clustering.test.ts 45–96](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/topic-clustering.test.ts#L45-L96) · [topic-clustering.test.ts 116–130](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/topic-clustering.test.ts#L116-L130)

### 30.05 Search clustering versus standalone utility

**Different** · The URL overlap rule is an extension. It can merge queries before the model judges them. The hosted research path uses a separate implementation from the public clustering utility.

**DispatchSEO** · Production research filters and deduplicates a candidate pool. The separate browser tool calls clusterKeywords on user-pasted lines. [math.ts 555–600](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/math.ts#L555-L600) · [keyword-clustering-tool.tsx 39–46](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/components/free-tools/keyword-clustering-tool.tsx#L39-L46) · [keyword-clustering.ts 110–139](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/keyword-clustering.ts#L110-L139)

**Pedicule** · sameSearch groups identical token sets or searches sharing at least three top-ten URLs, or two covering at least half the smaller result set. primary prefers measured terms, then relevance and demand. [topic-clustering.ts 42–68](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/topic-clustering.ts#L42-L68) · [topic-clustering.ts 149–187](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/topic-clustering.ts#L149-L187) · [opportunity-planner.ts 46–60](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/opportunity-planner.ts#L46-L60)

**Acceptance check** · Give two non-identical queries one, two and three shared top-ten URLs. Compare representatives, preserve separate intentions and keep each keyword exactly once.

**Related tests** · [topic-clustering.test.ts 97–130](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/topic-clustering.test.ts#L97-L130) · [topic-clustering.test.ts 131–142](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/topic-clustering.test.ts#L131-L142)

### 30.06 Existing page matching and evidence selection

**Different** · Pedicule also chooses an edit destination. The best lexical sentence need not describe the same feature or intent as the query.

**DispatchSEO** · existingTopics gathers suggestion titles, keyword text, pages, active drafts and up to 400 crawled link candidates to avoid duplicate coverage. [research.ts 1758–1786](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L1758-L1786) · [research.ts 1787–1813](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L1787-L1813)

**Pedicule** · matchingPages scores exact headings, Search Console page associations, prompt targets and text coverage. Unlinked non-exact candidates require 60% term overlap in both page and best sentence and at least two matching words. [opportunity-matching.ts 58–91](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/opportunity-matching.ts#L58-L91) · [opportunity-planner.ts 87–97](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/opportunity-planner.ts#L87-L97) · [opportunity-planner.ts 445–451](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/opportunity-planner.ts#L445-L451)

**Acceptance check** · Create two similarly titled pages, give one the query association and the other the prompt target, then inspect the winning URL, evidence sentence and rationale before permitting an edit.

**Related tests** · [opportunity-planner.test.ts 97–148](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L97-L148) · [opportunity-planner.test.ts 173–204](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L173-L204)

### 30.07 Promotional and product capability claims

**Partial** · English patterns are less effective for localized or implied limitations. Score agreement cannot establish that the page supports a proposed product claim.

**DispatchSEO** · judgeCandidates distinguishes buyer fit from how likely the answer is to pitch a vendor. passesJudge admits informational or commercial searches at fit ≥0.70, evergreen ≥0.50 and pitch below 0.50. [research.ts 1840–1866](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L1840-L1866) · [math.ts 648–661](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/math.ts#L648-L661)

**Pedicule** · The numeric predicate agrees. An initial rules pass uses English capability, action and negative-claim patterns. Model review additionally needs a current owned quote and an outline. [idea-rules.ts 220–227](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-rules.ts#L220-L227) · [opportunity-matching.ts 93–150](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/opportunity-matching.ts#L93-L150) · [opportunity-planner.ts 173–209](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/opportunity-planner.ts#L173-L209) · [discovery-intelligence.ts 275–307](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/discovery-intelligence.ts#L275-L307) · [discovery.ts 183–211](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/discovery.ts#L183-L211)

**Acceptance check** · Use a neutral buying guide, a competitor list and a localized page promising offline access only in the future. Check numerical gates and require current evidence before drafting.

**Related tests** · [opportunity-planner.test.ts 225–284](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L225-L284) · [opportunity-planner.test.ts 572–621](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L572-L621)

### 30.08 Article versus existing-page recommendation

**Different** · Pedicule chooses create, improve or refresh in the same discovery flow. Its conservative coverage rules can suppress a useful guide because a landing page already ranks.

**DispatchSEO** · Approved research writes guide suggestions. The separate refresh detector writes update suggestions targeting existing pages. [research.ts 1040–1063](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L1040-L1063) · [refresh-detect.ts 189–213](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/refresh-detect.ts#L189-L213)

**Pedicule** · decide uses verified feature coverage, explicit prompt targets, page text length and crawl completeness. assessed rejects new content on overlapping articles, a top-ten tracked term or a sufficiently similar Search Console query at position 20 or better. [opportunity-planner.ts 279–324](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/opportunity-planner.ts#L279-L324) · [discovery.ts 188–229](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/discovery.ts#L188-L229) · [idea-rules.ts 134–144](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-rules.ts#L134-L144)

**Acceptance check** · Compare an uncovered tutorial, a matching article, a landing page at rank 16 and an incomplete crawl. Inspect whether each release would duplicate an existing destination.

**Related tests** · [opportunity-planner.test.ts 97–148](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L97-L148) · [opportunity-planner.test.ts 312–412](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L312-L412) · [opportunity-planner.test.ts 1194–1207](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L1194-L1207)

### 30.09 Performance-driven refresh opportunities

**Partial** · An undated article with strong positions just outside the top results can miss the reference refresh path. The same query-family, age and cooldown rules are absent here.

**DispatchSEO** · detectRefreshCandidates considers guides at least 21 days old with 10 impressions, position 5–20 and a matching query family. It limits active updates to two and observes a 45-day cooldown. [route.ts 330–342](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/cron/daily-ranks/route.ts#L330-L342) · [refresh-detect.ts 26–39](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/refresh-detect.ts#L26-L39) · [refresh-detect.ts 130–144](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/refresh-detect.ts#L130-L144) · [refresh-detect.ts 157–212](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/refresh-detect.ts#L157-L212)

**Pedicule** · The rule-based refresh branch checks a date in the title or text older than the prior year. The model can suggest refreshing dated guidance. Query impressions also influence general improvement priority. [opportunity-planner.ts 223–236](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/opportunity-planner.ts#L223-L236) · [opportunity-planner.ts 293–313](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/opportunity-planner.ts#L293-L313) · [discovery-intelligence.ts 291–294](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/discovery-intelligence.ts#L291-L294)

**Acceptance check** · Give a 30-day-old undated guide 15 impressions at position 9 over the latest 14 data days. Compare selection with another guide updated 20 days ago and two updates already in progress.

**Related tests** · [opportunity-planner.test.ts 173–204](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L173-L204)

### 30.10 Competitor and omitted-brand evidence

**Different** · A verified omission is actionable evidence for outreach. It is separate from keyword competitiveness and should never by itself authorize an article or contact a publisher.

**DispatchSEO** · The reference scores page-one competition and assesses whether a proposed answer would pitch the site against competitors. [research.ts 207–215](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L207-L215) · [research.ts 1840–1866](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L1840-L1866)

**Pedicule** · Pedicule also identifies recommended competitors and independently inspected comparisons omitting the brand. It can label a task external and keeps a cited competitor only if its hostname occurs in the supplied results. [opportunity-signals.ts 25–55](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/opportunity-signals.ts#L25-L55) · [opportunity-signals.ts 64–113](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/opportunity-signals.ts#L64-L113) · [opportunity-planner.ts 63–78](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/opportunity-planner.ts#L63-L78) · [opportunity-planner.ts 192–216](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/opportunity-planner.ts#L192-L216) · [discovery-intelligence.ts 139–181](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/discovery-intelligence.ts#L139-L181)

**Acceptance check** · Use a verified omission, an unverified comparison and a stale market observation. Expect an external recommendation only for the matching verified comparison and no outbound message.

**Related tests** · [opportunity-signals.test.ts 101–126](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-signals.test.ts#L101-L126) · [opportunity-planner.test.ts 265–284](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L265-L284)

### 30.11 Duplicate prevention across drafts, pages and pending work

**Partial** · The two corpora have different coverage and lifecycle rules. A dismissed, blocked or unpublished brief and a reference rejected or parked suggestion can affect subsequent selection differently.

**DispatchSEO** · The reference checks existing titles and terms, non-discarded drafts and crawl candidates, then rejects exact and overlapping subjects. Active suggestions are separately checked before insertion. [research.ts 1758–1814](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L1758-L1814) · [math.ts 565–586](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/math.ts#L565-L586) · [suggestion-dedupe.ts 22–62](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/suggestion-dedupe.ts#L22-L62)

**Pedicule** · The inventory collects brief and revision titles, slugs, keywords, crawled page subjects, current targets and retained IDs. The model path separately checks known article and ranking overlap. [idea-queue.ts 41–54](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-queue.ts#L41-L54) · [idea-rules.ts 49–111](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-rules.ts#L49-L111) · [idea-inventory.ts 158–191](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-inventory.ts#L158-L191) · [discovery.ts 213–228](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/discovery.ts#L213-L228)

**Acceptance check** · Insert equivalent phrases as a draft title, URL slug, heading, held edit and dismissed idea. Compare which terms stay excluded and whether rejected edits release the same URL. The prior reservation test failed and needs a clean rerun.

**Related tests** · [opportunity-planner.test.ts 799–831](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L799-L831) · [opportunity-planner.test.ts 1044–1074](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L1044-L1074) · [opportunity-planner.test.ts 1075–1162](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L1075-L1162)

### 30.12 Owner topic exclusions

**Partial** · Automated onboarding intentionally avoids requiring a customer keyword blacklist. The optional owner override and retroactive removal available in the reference remain absent.

**DispatchSEO** · setBlockedTopics stores excluded subjects and rejects existing approved matches. filterCandidates applies these terms before paying to judge the remaining pool. [controls.ts 140–162](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/controls.ts#L140-L162) · [math.ts 530–537](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/math.ts#L530-L537) · [math.ts 579–582](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/math.ts#L579-L582)

**Pedicule** · The local policy uses page types, previous refusals, topic overlap and destination constraints. There is no matching owner topic exclusion list in that screen. [idea-rules.ts 20–47](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-rules.ts#L20-L47) · [idea-inventory.ts 243–259](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-inventory.ts#L243-L259) · [research-topics.ts 218–244](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/research-topics.ts#L218-L244)

**Acceptance check** · Distinguish two unrelated phrases, an automatically rejected equivalent and a topic explicitly removed by the owner. Check whether related pending work can reappear in the next cycle.

**Related tests** · [keyword-seeds.test.ts 640–696](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/keyword-seeds.test.ts#L640-L696)

### 30.13 Page-one competition score

**Aligned** · The arithmetic aligns for equivalent parsed rows and intent. Date parsing and differing upstream labels can still change the inputs.

**DispatchSEO** · weaknessOf counts community results and discussion blocks at two points each capped at four, adds up to three points for old results, and subtracts two for an informational query with an AI Overview. [research.ts 196–215](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L196-L215) · [research.ts 1001–1014](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L1001-L1014)

**Pedicule** · competition applies the same formula to positions up to 10. Model-reviewed evidence uses the assessed intent. The initial report can use the provider's intent. [opportunity-planner.ts 328–351](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/opportunity-planner.ts#L328-L351) · [discovery.ts 252–259](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/discovery.ts#L252-L259)

**Acceptance check** · Pass identical rows containing two forums, four pages older than two years, a position-11 result and an AI Overview. Expect five points for informational intent and seven for commercial intent.

**Related tests** · [opportunity-planner.test.ts 413–459](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L413-L459) · [opportunity-planner.test.ts 622–663](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L622-L663)

### 30.14 Screening priority, queue order and dashboard points

**Partial** · Some selections use rules other than the displayed points. A high-scoring topic can be skipped without a visible explanation of the specific queue rule.

**DispatchSEO** · Screening uses volume adjusted by difficulty. Post-SERP sorting prefers the open pillar and then page weakness plus 1.5 times log10 of volume floored at 10. ideaScore is a separate writer-order function. [math.ts 546–548](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/math.ts#L546-L548) · [math.ts 597–601](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/math.ts#L597-L601) · [research.ts 1015–1024](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L1015-L1024) · [idea-order.ts 45–76](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/idea-order.ts#L45-L76)

**Pedicule** · Research uses the same value and worth formulas. Displayed points also account for AI omissions, buying intent, Google visibility, site strength and effort. Search-only ideas can precede measured ideas. [idea-rules.ts 146–164](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-rules.ts#L146-L164) · [idea-inventory.ts 116–127](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-inventory.ts#L116-L127) · [idea-inventory.ts 268–279](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-inventory.ts#L268-L279) · [opportunity-planner.ts 354–421](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/opportunity-planner.ts#L354-L421) · [opportunity-evidence.tsx 145–175](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/opportunity-evidence.tsx#L145-L175)

**Acceptance check** · Compare candidates with equal displayed points, different clusters and a search-only lead. Reproduce the screen order, post-SERP order and actual queue pick independently.

**Related tests** · [opportunity-planner.test.ts 149–172](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L149-L172) · [opportunity-planner.test.ts 622–663](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L622-L663) · [opportunities.spec.ts 358–378](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L358-L378)

### 30.15 Qualification versus evidence readiness

**Partial** · A numerical pass can disappear from the search comparison for missing editorial material. This can trigger additional expansion and change which ranking snapshots are purchased.

**DispatchSEO** · judgePool adds numerical passes in judgment order. The active shortlist samples those passes before applying the later topic lock. [research.ts 732–751](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L732-L751) · [research.ts 1001–1014](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L1001-L1014) · [math.ts 659–661](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/math.ts#L659-L661)

**Pedicule** · The committed worker can repair missing page support once, but admittedCount and chooseIdeas still depend on editorial action, admissible destination, quote or outline before the ranking shortlist. [discovery-intelligence.ts 181–260](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/discovery-intelligence.ts#L181-L260) · [discovery.ts 152–198](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/discovery.ts#L152-L198) · [idea-inventory.ts 237–267](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-inventory.ts#L237-L267) · [research-topics.ts 262–288](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/research-topics.ts#L262-L288)

**Acceptance check** · Give a batch two numerical passes with missing outlines, an intentional defer and two complete approvals. Compare first-pass counts and ranking order separately from safe-to-write decisions. Never auto-release unsupported content.

**Related tests** · [discovery-intelligence.test.ts 677–715](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/discovery-intelligence.test.ts#L677-L715) · [opportunity-planner.test.ts 1015–1043](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L1015-L1043)

### 30.16 Operational recommendations versus editorial work

**Different** · These are advisory outcomes at this stage. Showing an external or interactive opportunity does not demonstrate that an agent can implement it.

**DispatchSEO** · Autonomous keyword research writes guide suggestions. Agent proposals can request other item types separately. [research.ts 1049–1062](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L1049-L1062) · [route.ts 449–489](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L449-L489)

**Pedicule** · The opportunity dashboard can recommend consolidation, internal links, interactive tools and external coverage. It checks multiple articles, orphan links and competing tool pages. Only create, improve and refresh qualify as editorial work. [opportunity-planner.ts 211–265](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/opportunity-planner.ts#L211-L265) · [discovery.ts 167–187](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/discovery.ts#L167-L187) · [idea-inventory.ts 101–105](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-inventory.ts#L101-L105) · [opportunities.tsx 145–181](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/opportunities.tsx#L145-L181)

**Acceptance check** · Use two articles answering one need, an orphan page and an interactive SERP with two tool domains. Each should show the corresponding action and stay out of the article writer.

**Related tests** · [opportunity-planner.test.ts 173–224](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L173-L224) · [opportunity-planner.test.ts 265–284](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L265-L284)

### 30.17 Opportunity explanation and source navigation

**Different** · This expands evidence navigation, but a displayed score alone does not identify which queue guard excluded a candidate or why a more expensive search was requested.

**DispatchSEO** · The reference persists a rationale with fit and demand, and available competition measurements. The queue presents the selected idea and schedule context. [research.ts 1055–1066](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L1055-L1066) · [queue.ts 115–160](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/queue.ts#L115-L160)

**Pedicule** · The evidence drawer exposes priority factors, observed buyer answers, search measurements, identified sources and page evidence tied to the topic. [opportunities.tsx 102–174](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/opportunities.tsx#L102-L174) · [opportunity-evidence.tsx 128–213](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/opportunity-evidence.tsx#L128-L213) · [opportunity-evidence.tsx 221–277](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/opportunity-evidence.tsx#L221-L277) · [opportunity-planner.ts 425–485](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/opportunity-planner.ts#L425-L485)

**Acceptance check** · Open a Magnify question cluster, follow the original answer and page source, recompute the sum of displayed factors and verify no other project's evidence appears.

**Related tests** · [opportunities.spec.ts 394–466](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L394-L466)

### 30.18 Retired weekly discovery route

**Different** · The old thresholds are irrelevant to hosted parity. Applying them globally would discard viable small-market opportunities.

**DispatchSEO** · The callable default-project route expands up to 20 seeds into 200 ideas, takes up to ten above 500 volume and below difficulty 10 and suggests up to five position 5–15 updates. The reference marks it retired. [route.ts 7–18](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/cron/weekly-opportunities/route.ts#L7-L18) · [route.ts 43–60](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/cron/weekly-opportunities/route.ts#L43-L60) · [route.ts 70–85](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/cron/weekly-opportunities/route.ts#L70-L85) · [route.ts 106–133](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/cron/weekly-opportunities/route.ts#L106-L133) · [route.ts 139–153](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/cron/weekly-opportunities/route.ts#L139-L153) · [cron-alerts.ts 119–127](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/cron-alerts.ts#L119-L127)

**Pedicule** · Pedicule qualifies ideas by project, market, demand source and site authority. It has no default-project opportunity job with those cutoffs. [keyword-planner.ts 48–74](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-planner.ts#L48-L74) · [idea-queue.ts 16–34](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-queue.ts#L16-L34) · [idea-inventory.ts 237–267](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-inventory.ts#L237-L267)

**Acceptance check** · Use a qualifying low-volume query below 500 on an eligible site. Confirm that no retired project-global rule excludes it.

**Related tests** · No direct test identified in this review.

### 30.19 Trend discovery and evidence

**Missing** · The repository-agent workflow can discover emerging subjects before volume is measurable. It is separate from recurring hosted keyword research.

**DispatchSEO** · requestTrendScan dispatches a repository workflow with a 30-minute cooldown. The instructions ask the agent to retire stale subjects and skip covered ones. MCP stores a reason, signals, sources and optional seed URL and statistics and deduplicates subject titles. [trends.ts 36–76](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/trends.ts#L36-L76) · [trend-scan.ts 29–42](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/instructions/trend-scan.ts#L29-L42) · [route.ts 4704–4747](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L4704-L4747)

**Pedicule** · Automated topic intake uses project evidence and prior searches. No trend collection, separate subject history or trend-scan MCP operation was found. [keyword-seeds.ts 289–311](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-seeds.ts#L289-L311) · [keyword-planner.ts 328–344](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-planner.ts#L328-L344) · [agent-operations.ts 414–435](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/agent-operations.ts#L414-L435)

**Acceptance check** · Submit the same sourced subject twice and request a second scan inside 30 minutes. Expect one saved subject, retained URLs, one dispatch and no duplicate after dismissal.

**Related tests** · No direct test identified in this review.

### 30.20 Trend expansion and approval policy

**Missing** · Source-to-angle lineage is absent. The reference owner gate would require a separate decision under the selected fully automated product policy.

**DispatchSEO** · Selected subjects enter expanding. The agent instructions allow up to five linked angles with evidence, including a no-viable-angles outcome. The agent approval path keeps trend ideas pending and owner approval can move them to the front. [trends.ts 82–115](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/trends.ts#L82-L115) · [trend-expand.ts 78–91](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/instructions/trend-expand.ts#L78-L91) · [route.ts 726–732](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L726-L732) · [route.ts 826–835](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L826-L835)

**Pedicule** · The queue has no trend subject identifier, connected angle set or trend-specific decision. Automated admission handles ordinary evidence-backed topics. [content-queue.ts 56–102](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/content-queue.ts#L56-L102) · [idea-inventory.ts 340–365](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-inventory.ts#L340-L365) · [agent-operations.ts 414–435](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/agent-operations.ts#L414-L435)

**Acceptance check** · Expand a subject into two viable angles and a second into none. Expect the first two to retain their subject and relevant seed evidence and the second to reach a terminal state without an article.

**Related tests** · No direct test identified in this review.

### 30.21 Agent research instructions for alternate product descriptions

**Partial** · A shared cluster preference can still select a different subject than this agent workflow. The scripted instructions are a separate comparison from hosted autopilot.

**DispatchSEO** · The agent is instructed to explore distinct descriptions of the business, price mid-tail seeds together, compare qualifying counts and median volumes, and prefer the active subject while it still has candidates. [research.ts 101–124](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/instructions/research.ts#L101-L124) · [research.ts 135–164](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/instructions/research.ts#L135-L164) · [research.ts 165–179](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/instructions/research.ts#L165-L179)

**Pedicule** · Pedicule orders eligible seed sources, avoids repeated concepts and uses the most frequent recent cluster while its count is below 12. It does not report a comparative count and median by business description. [keyword-planner.ts 328–378](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-planner.ts#L328-L378) · [idea-rules.ts 166–174](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-rules.ts#L166-L174) · [idea-inventory.ts 262–279](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-inventory.ts#L262-L279)

**Acceptance check** · Give two plausible business descriptions with equal qualifying counts and different medians. Inspect the selected description, commitment to the current subject and a reason to change it once exhausted.

**Related tests** · No direct test identified in this review.

### 30.22 Agent instructions for page-one authority

**Different** · This agent policy diverges from the hosted score comparison. Requiring both would create contradictory decisions for high-difficulty terms with weak competition.

**DispatchSEO** · The agent instructions cap search checks at 25 per run. For inspected terms, four established authorities disqualify the term. Zero to two can pass even without difficulty. Three requires direct buyer fit. Held suggestions reuse their recorded count. [core.ts 186–204](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/instructions/core.ts#L186-L204) · [core.ts 214–224](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/instructions/core.ts#L214-L224) · [research.ts 68–86](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/instructions/research.ts#L68-L86)

**Pedicule** · Pedicule scores page-one weakness. A measured keyword needs difficulty within the threshold. Snapshot purchases take up to twelve accepted terms subject to cached results and remaining spend. No per-result authority classification drives this decision. [opportunity-planner.ts 328–352](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/opportunity-planner.ts#L328-L352) · [idea-rules.ts 230–255](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-rules.ts#L230-L255) · [keyword-purchases.ts 195–223](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-purchases.ts#L195-L223)

**Acceptance check** · Compare low difficulty with four incumbent authorities and unknown difficulty with two. Record the agent instruction verdict separately from the hosted and Pedicule scores.

**Related tests** · No direct test identified in this review.

### 30.23 Separate interactive tool queue

**Partial** · A suggested calculator or generator is actionable for manual investigation, with no independently ordered tool queue or automatic tool build. This differs from the repository-agent workflow.

**DispatchSEO** · The agent workflow calls for a separate tool search and one to two queued tool ideas. MCP orders tools as a separate group and offers an immediate tool-build action. [research.ts 228–236](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/instructions/research.ts#L228-L236) · [research.ts 270–284](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/instructions/research.ts#L270-L284) · [route.ts 844–868](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L844-L868) · [route.ts 872–896](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L872-L896)

**Pedicule** · Pedicule can classify an interactive result and place it among other noneditorial actions. The writing task selects only create, improve and refresh. [opportunity-planner.ts 251–265](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/opportunity-planner.ts#L251-L265) · [idea-inventory.ts 101–103](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-inventory.ts#L101-L103) · [idea-inventory.ts 331–345](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-inventory.ts#L331-L345) · [writing.ts 83–90](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/writing.ts#L83-L90)

**Acceptance check** · Supply a verified capability whose results are dominated by calculators. Verify classification, queue grouping and whether it can reach a tool builder without entering article writing.

**Related tests** · No direct test identified in this review.

### 30.24 Agent targeting feedback from mature pages

**Missing** · The repository-agent workflow can explain which prior results changed its next search. A traffic pause or a recently used topic serves a separate purpose.

**DispatchSEO** · The research instructions ask agents to group shipped guides and tools by original keyword metrics and intent, then compare clicks and position. Steering starts at ten pages aged at least 21 days and requires three examples per trait. [research.ts 29–50](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/instructions/research.ts#L29-L50) · [research.ts 52–66](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/instructions/research.ts#L52-L66)

**Pedicule** · Pedicule uses search health, indexed pages, history, demand and recent topics. The reviewed selector does not derive a targeting rule from mature page outcomes grouped by their original keyword difficulty, volume and intent. [research-health.ts 143–168](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/research-health.ts#L143-L168) · [keyword-seeds.ts 289–311](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-seeds.ts#L289-L311) · [keyword-planner.ts 46–58](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-planner.ts#L46-L58) · [idea-queue.ts 108–126](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-queue.ts#L108-L126)

**Acceptance check** · Provide nine mature pages and one new page, then age the tenth past 21 days. Expect no targeting change before that threshold and only traits with at least three examples to influence the next report.

**Related tests** · No direct test identified in this review.

### 30.25 Referring-domain trend as an action signal

**Missing** · A stagnating link profile can look identical to a growing one. The threshold is a DispatchSEO heuristic. It is unrelated to keyword difficulty or confirmed ranking performance.

**DispatchSEO** · getAuthority compares the first and last known referring-domain counts over 35 days when the observations span at least 14 days. needsLinkMove flags fewer than five domains or nonpositive growth when a free task remains. The briefing can mute the recommendation. [authority.ts 22](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/authority.ts#L22) · [authority.ts 52–72](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/authority.ts#L52-L72) · [authority.ts 79–109](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/authority.ts#L79-L109) · [briefing.ts 429–454](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/briefing.ts#L429-L454)

**Pedicule** · Pedicule displays the available rating, backlinks and referring domains from research. The keyword report uses a single strength record and does not calculate a change or a next link action. [keywords.ts 45–51](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/keywords.ts#L45-L51) · [keyword-provider.ts 277–286](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/keyword-provider.ts#L277-L286) · [keyword-research.ts 227–232](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-research.ts#L227-L232) · [keyword-results.tsx 301–307](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/keyword-results.tsx#L301-L307)

**Acceptance check** · Compare six referring domains on two readings 13 and 14 days apart. Only the latter permits a flat-growth recommendation. Repeat below five, with missing counts, and with no remaining tasks.

**Related tests** · No direct test identified in this review.

### 30.26 Suggested backlink work and completion history

**Missing** · This optional recommendation is a separate workflow from GitHub publishing. It requires no automatic account creation or external submission.

**DispatchSEO** · The authority recommendation chooses the first free task outside done and skipped. The project playbook resolves profile fields into form values, provides a browser instruction that stops before submission and saves per-project status. [authority.ts 92–109](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/authority.ts#L92-L109) · [playbook.ts 39–49](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/playbook.ts#L39-L49) · [playbook.ts 58–68](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/playbook.ts#L58-L68) · [route.ts 4392–4405](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L4392-L4405) · [route.ts 4426–4451](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L4426-L4451)

**Pedicule** · An external opportunity can produce a correction brief and a tracked action. There is no equivalent ranked directory checklist, prefilled submission payload or dedicated agent status operation. [content-brief.ts 25–30](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-brief.ts#L25-L30) · [content-action.ts 96–123](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-action.ts#L96-L123) · [agent-operations.ts 414–435](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/agent-operations.ts#L414-L435)

**Acceptance check** · With a saved product profile, inspect a recommendation without submitting anything. Mark the first item skipped and the second done. Verify the next remaining item and that another project keeps its own state.

**Related tests** · No direct test identified in this review.

[Back to all stages](README.md)
