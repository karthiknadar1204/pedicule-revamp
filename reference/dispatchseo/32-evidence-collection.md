# Stage 32 · Evidence collection

[All stages](README.md) · [Previous stage](31-content-queue-and-briefs.md) · [Next stage](33-article-planning-and-writing.md) · [Magnify evidence](magnify.md)

How the product finds pages, evaluates sources, extracts supported facts and handles missing or stale evidence.

The comparison uses DispatchSEO `3926fea` and Pedicule `eb02110`. [Status definitions](README.md#status-definitions) describe the evidence required for each result. The checks below are acceptance scenarios.

| ID | Decision | Status |
| --- | --- | --- |
| [32.01](#3201-preflight-against-current-search-console-queries) | Preflight against current Search Console queries | Partial |
| [32.02](#3202-related-pages-and-fallback-links) | Related pages and fallback links | Partial |
| [32.03](#3203-market-specific-search-inputs) | Market-specific search inputs | Partial |
| [32.04](#3204-official-results-and-buying-intent) | Official results and buying intent | Partial |
| [32.05](#3205-page-identity-and-redirects) | Page identity and redirects | Different |
| [32.06](#3206-extraction-limits-and-page-dates) | Extraction limits and page dates | Partial |
| [32.07](#3207-progressive-reading-and-stopping) | Progressive reading and stopping | Partial |
| [32.08](#3208-delayed-google-redirect-pages) | Delayed Google redirect pages | Missing |
| [32.09](#3209-isolation-and-fact-sheet-lifetime) | Isolation and fact-sheet lifetime | Different |
| [32.10](#3210-literal-evidence-and-short-numeric-lines) | Literal evidence and short numeric lines | Partial |
| [32.11](#3211-independent-fact-review) | Independent fact review | Partial |
| [32.12](#3212-corroboration-and-evidence-selection) | Corroboration and evidence selection | Partial |
| [32.13](#3213-independent-source-minimum) | Independent source minimum | Aligned |
| [32.14](#3214-owner-selected-relaxed-evidence-floor) | Owner-selected relaxed evidence floor | Different |
| [32.15](#3215-customer-evidence-in-context) | Customer evidence in context | Partial |
| [32.16](#3216-competing-vendor-attribution) | Competing vendor attribution | Partial |
| [32.17](#3217-unread-pages-and-model-outages) | Unread pages and model outages | Partial |
| [32.18](#3218-no-active-ai-analysis) | No active AI analysis | Different |

### 32.01 Preflight against current Search Console queries

**Partial** · A page can gain visibility after queuing. The research worker has no equivalent last-minute query refresh before its first model call.

**DispatchSEO** · buildSiteBrief selects up to 20 matching queries by impressions. The research stage parks a near match at position ≤20 and Jaccard ≥0.8 before paying for search. [research.ts 474–489](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/research.ts#L474-L489) · [research.ts 542–553](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/research.ts#L542-L553) · [stages.ts 469–475](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L469-L475)

**Pedicule** · alreadyRanks implements the thresholds for opportunity screening. managedResearch starts with the saved brief, research context and cached pages. [idea-rules.ts 134–144](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-rules.ts#L134-L144) · [brief-research.ts 332–353](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/brief-research.ts#L332-L353) · [research-runner.ts 40–65](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/research-runner.ts#L40-L65)

**Acceptance check** · Queue a new guide, then import its exact query at position 18 before claiming the job. The fresh ranking should redirect work to the existing page before any source purchase.

**Related tests** · No direct test identified in this review.

### 32.02 Related pages and fallback links

**Partial** · A site with relevant guides under different terminology can produce an empty link list. The two implementations also select different customer pages to read.

**DispatchSEO** · buildSiteBrief removes hubs, requires up to two distinctive keyword matches, offers up to 12 related pages and falls back to three content pages when nothing matches. [research.ts 491–540](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/research.ts#L491-L540)

**Pedicule** · references uses one or more matches in titles and headings for up to eight internal links. researchTargets starts with the destination and can include the home page. [content-brief.ts 73–107](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-brief.ts#L73-L107) · [brief-research.ts 86–98](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/brief-research.ts#L86-L98)

**Acceptance check** · Use two related guides, a category hub and a legal page, with no literal query overlap. Compare fallback links and which two pages are fetched.

**Related tests** · [research-evidence.test.ts 391–414](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-evidence.test.ts#L391-L414)

### 32.03 Market-specific search inputs

**Partial** · The article itself has no equivalent guaranteed top-20 request on a cache miss. Model-selected URLs can lose positions, question coverage and the search provider’s provenance.

**DispatchSEO** · fetchSerp requests 20 results in the project location and language. DataForSEO supplies questions and related searches. An alternate provider can supply organic results. The run saves the response before processing. [research.ts 69–91](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/research.ts#L69-L91) · [stages.ts 495–523](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L495-L523)

**Pedicule** · research_context reuses a completed rank or snapshot receipt matching keyword, country, domain and language from the past week. managedResearch can expand via model web search and citations. [0057_research_corpus.sql 12–21](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0057_research_corpus.sql#L12-L21) · [brief-research.ts 100–129](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/brief-research.ts#L100-L129) · [brief-research.ts 387–405](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/brief-research.ts#L387-L405) · [brief-research.ts 483–505](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/brief-research.ts#L483-L505)

**Acceptance check** · Research the same term in two markets with one expired snapshot. Confirm which market supplied each URL, question and related search, and trace the fallback provider when the snapshot expires.

**Related tests** · [research-evidence.test.ts 681–754](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-evidence.test.ts#L681-L754)

### 32.04 Official results and buying intent

**Partial** · A filtered listing among the first 20 or a retained low-ranked article can change the investigation order. Pedicule also treats some hosts under .ac as official.

**DispatchSEO** · chooseUrls orders by position, omits the site and skipped hosts, limits product listings to buying intent and promotes up to two official sources. [research.ts 97–105](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/research.ts#L97-L105) · [evidence.ts 524–533](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/evidence.ts#L524-L533)

**Pedicule** · researchTargets applies the same broad host and purchase filters and promotes two official sources. It bounds ranked results before filtering and places retained sources first. [brief-research.ts 31–84](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/brief-research.ts#L31-L84) · [brief-research.ts 100–129](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/brief-research.ts#L100-L129)

**Acceptance check** · Mix 21 ranked URLs, three documentation pages, one skipped host and two shop listings. Compare retained order for informational and commercial intent, with and without a cached source.

**Related tests** · [research-evidence.test.ts 415–456](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-evidence.test.ts#L415-L456)

### 32.05 Page identity and redirects

**Different** · The stricter boundary protects verified website scope. Cross-domain publisher moves may reduce the evidence pool, and query-specific pages may collapse.

**DispatchSEO** · fetchPage follows bounded public redirects and the fact sheet merges pages by normalized final source identity. [research.ts 371–415](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/research.ts#L371-L415) · [fetch.ts 85–154](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/fetch.ts#L85-L154)

**Pedicule** · Pedicule rejects cross-host redirects, verifies final host ownership and deduplicates using normalized host plus lowercased path without query or trailing slash. [brief-research.ts 24–29](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/brief-research.ts#L24-L29) · [brief-research.ts 354–369](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/brief-research.ts#L354-L369) · [research.ts 73–111](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/research.ts#L73-L111)

**Acceptance check** · Serve same-path query variants, trailing slash aliases, a redirect to a second public hostname and a redirect back to the project. Verify reasons, final identities and distinct-source counts.

**Related tests** · [research-pages.test.ts 66–112](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-pages.test.ts#L66-L112) · [research-evidence.test.ts 151–165](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-evidence.test.ts#L151-L165)

### 32.06 Extraction limits and page dates

**Partial** · The source schema lacks publisher date and whole-page shingle evidence. Retrieval time alone cannot identify an old statistic or a copied passage outside the retained blocks.

**DispatchSEO** · fetchPage caps network and parse size, rejects text shorter than 300 characters and extracts publication date, words and headings. buildSources keeps publication date and source shingles. [fetch.ts 52–59](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/fetch.ts#L52-L59) · [fetch.ts 138–149](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/fetch.ts#L138-L149) · [research.ts 332–345](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/research.ts#L332-L345)

**Pedicule** · The research reader rejects text under 300 characters, keeps complete blocks up to 16,000 characters, and records retrieval time, truncation, words, headings and final URL. [research.ts 37–70](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/research.ts#L37-L70) · [research.ts 97–110](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/research.ts#L97-L110) · [research.ts 13–30](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/research.ts#L13-L30) · [brief-research.ts 204–226](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/brief-research.ts#L204-L226)

**Acceptance check** · Read a dated article longer than 16,000 characters and one with 299 readable characters. Compare dates, truncation, full-page word counts and the short-page error.

**Related tests** · [research-pages.test.ts 17–65](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-pages.test.ts#L17-L65)

### 32.07 Progressive reading and stopping

**Partial** · Wave overfetch, deadline checks and sequential model work can yield different requests, latency and support before stopping.

**DispatchSEO** · readPages fetches in parallel waves of up to four. research starts with four readable pages, asks for two more in each of up to three further rounds and observes remaining time. [research.ts 124–144](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/research.ts#L124-L144) · [stages.ts 573–615](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L573-L615)

**Pedicule** · managedResearch uses the four-round 4/2/2/2 targets, reads sequentially, reuses checked facts and stops after reaching independent evidence requirements. [brief-research.ts 408–444](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/brief-research.ts#L408-L444)

**Acceptance check** · Provide 12 readable sources and place the tenth distinct fact on page six. Log requested pages and time remaining. Confirm that no third round is needed after sufficient evidence.

**Related tests** · [research-evidence.test.ts 116–150](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-evidence.test.ts#L116-L150)

### 32.08 Delayed Google redirect pages

**Missing** · No dedicated delayed retry for a Google redirector was found in the research path. A temporary search interstitial can count as a lost source.

**DispatchSEO** · A thin wave containing a Google redirector can be queued again after five minutes with an idempotency key and a maximum of three waits. [fetch.ts 244–258](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/fetch.ts#L244-L258) · [stages.ts 147–149](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L147-L149) · [stages.ts 589–600](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L589-L600)

**Pedicule** · The page reader classifies redirect, timeout, access and network failures. readTarget can return a saved error on a later attempt. [research.ts 12–34](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/research.ts#L12-L34) · [research.ts 79–105](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/research.ts#L79-L105) · [brief-research.ts 184–201](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/brief-research.ts#L184-L201)

**Acceptance check** · Use a result that first renders a Google redirector and later resolves. Compare scheduled waits, recoverability and the total charged search requests.

**Related tests** · [research-pages.test.ts 66–112](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-pages.test.ts#L66-L112)

### 32.09 Isolation and fact-sheet lifetime

**Different** · Isolation and shorter windows reduce stale or cross-project evidence, at the cost of additional fetches. No sharing of customer evidence should be inferred from the reference.

**DispatchSEO** · research reuses an eligible 45-day sheet by normalized keyword, location and language. sheetForSite filters out the current site and recalculates the eligible view. [stages.ts 149](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L149) · [stages.ts 462–467](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L462-L467) · [stages.ts 484–492](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L484-L492) · [stages.ts 663–665](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L663-L665) · [research.ts 416–435](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/research.ts#L416-L435)

**Pedicule** · The cache also requires the same workspace, project, launch grant and unexpired sheet. Reuse checks the original retrieval and quote. Errors or pricing expire in a day, owned or feature evidence in seven days, remaining evidence in 45 days. [0057_research_corpus.sql 22–30](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0057_research_corpus.sql#L22-L30) · [research.ts 166–179](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/research.ts#L166-L179) · [brief-research.ts 300–321](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/brief-research.ts#L300-L321)

**Acceptance check** · Run identical keywords under two grants, then advance past day one, seven and 45. Check that prices refresh, stable outside guidance remains reusable and grants never share private data.

**Related tests** · [research-evidence.test.ts 261–273](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-evidence.test.ts#L261-L273) · [research-evidence.test.ts 681–754](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-evidence.test.ts#L681-L754)

### 32.10 Literal evidence and short numeric lines

**Partial** · An exact short price row is lost even when the full line is present. The extraction categories and numeric parsing also differ.

**DispatchSEO** · extractFacts asks for up to 20 facts, verifies whitespace-normalized literal matches, admits short complete numeric lines, and substitutes the quote for paraphrases containing invented figures. [research.ts 149–151](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/research.ts#L149-L151) · [research.ts 179–182](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/research.ts#L179-L182) · [research.ts 194–225](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/research.ts#L194-L225)

**Pedicule** · extractClaims keeps at most 12 facts per page. literal requires 25–700 characters, and attributable replaces a claim with its quote when numeric tokens differ. [research-claims.ts 44–69](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/research-claims.ts#L44-L69) · [research-claims.ts 85–115](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/research-claims.ts#L85-L115) · [research.ts 24–36](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/research.ts#L24-L36)

**Acceptance check** · Give the extractor a complete short price row, a fragment of a longer row and a paraphrase with an invented quantity. Check literal acceptance and figure substitution separately.

**Related tests** · [research-evidence.test.ts 274–300](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-evidence.test.ts#L274-L300)

### 32.11 Independent fact review

**Partial** · A single categorical audit cannot reproduce three independent cutoffs or show which numerical decision rejected a borderline fact.

**DispatchSEO** · filterFacts judges usefulness, injection and fidelity in 12-fact chunks, using distinct probability decisions at 0.45, 0.7 and 0.3. [research.ts 236–265](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/research.ts#L236-L265) · [research.ts 282–290](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/research.ts#L282-L290)

**Pedicule** · assessClaims requests explicit approved and rejected IDs, duplicate groups, gaps and rivals. reconcileClaims drops unconfirmed facts. Edit filtering separately blocks external product details. [research-claims.ts 118–159](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/research-claims.ts#L118-L159) · [research-claims.ts 220–283](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/research-claims.ts#L220-L283)

**Acceptance check** · Review a mixed-language page with a prompt instruction, an unsupported claim, contradictory plans and a correctly qualified figure. Compare each acceptance, rejection and reason against the same passages.

**Related tests** · [research-evidence.test.ts 166–200](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-evidence.test.ts#L166-L200) · [research-evidence.test.ts 301–364](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-evidence.test.ts#L301-L364)

### 32.12 Corroboration and evidence selection

**Partial** · URL-based corroboration avoids inflating agreement from one source. Cutting before review can still exclude a widely supported fact appearing late.

**DispatchSEO** · dedupeFacts merges claims at Jaccard ≥0.6 and increments support per duplicate. capFacts prioritizes support, then kind and extraction order when more than 60 facts remain. [research.ts 295–306](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/research.ts#L295-L306) · [research.ts 348–367](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/research.ts#L348-L367)

**Pedicule** · balanceEvidence prioritizes earlier facts and rotates among source positions within 55,000 bytes and 60 entries. reconcileClaims combines semantic groups, quotations and term overlap, counting distinct URLs. [research-claims.ts 134–179](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/research-claims.ts#L134-L179) · [research-claims.ts 183–204](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/research-claims.ts#L183-L204)

**Acceptance check** · Use 70 candidate facts with repeated same-page claims and one late fact echoed by three other pages. Inspect the 60 submitted candidates, final support and retained facts.

**Related tests** · [research-evidence.test.ts 790–822](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-evidence.test.ts#L790-L822)

### 32.13 Independent source minimum

**Aligned** · The default numerical floor matches. Deduplication and URL identity still affect which real pages count.

**DispatchSEO** · Default research requires ten deduplicated facts and two supporting sources before adding the owner’s material. [stages.ts 144–145](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L144-L145) · [stages.ts 450–467](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L450-L467) · [stages.ts 640–659](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L640-L659)

**Pedicule** · externalEvidence counts ten distinct normalized outside quotes and two external page keys. The worker adds owner material afterward and the database runner verifies readiness again. [research.ts 4](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/research.ts#L4) · [research.ts 129–158](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/research.ts#L129-L158) · [brief-research.ts 438–461](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/brief-research.ts#L438-L461) · [research-runner.ts 85–105](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/research-runner.ts#L85-L105)

**Acceptance check** · Check nine unique external facts plus a customer quote, then ten from one external page, then ten across two independent pages. Only the third case should satisfy the default floor.

**Related tests** · [research-evidence.test.ts 116–165](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-evidence.test.ts#L116-L165)

### 32.14 Owner-selected relaxed evidence floor

**Different** · No relaxed mode is exposed. A narrow local FAQ with one reliable source stays blocked. This stricter behavior needs an explicit product decision before any relaxation.

**DispatchSEO** · requireSourcesFor allows a site preference to lower the minimum to four facts and one readable page. [stages.ts 144–145](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L144-L145) · [stages.ts 450–467](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L450-L467)

**Pedicule** · The independent-source floor is mandatory for ready sheets. [research.ts 4](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/research.ts#L4) · [research.ts 151–157](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/research.ts#L151-L157) · [research-runner.ts 94–105](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/research-runner.ts#L94-L105)

**Acceptance check** · Compare the same four-fact single-source FAQ under the reference preference and the mandatory Pedicule policy. Confirm the block is explained.

**Related tests** · [research-evidence.test.ts 116–150](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-evidence.test.ts#L116-L150)

### 32.15 Customer evidence in context

**Partial** · There is no equivalent wholeBlock expansion or deterministic association between a compact number and its neighboring product label.

**DispatchSEO** · siteFacts reads up to two non-hub customer pages and preserves them through replay. readOwnPage prioritizes price and specification passages, expands fragments to their surrounding block and removes isolated figures. [research.ts 591–607](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/research.ts#L591-L607) · [research.ts 695–723](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/research.ts#L695-L723) · [stages.ts 695–719](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L695-L719)

**Pedicule** · Pedicule reads up to two customer targets after external sufficiency and judges them separately. The same quote extraction function processes owner and external text. [brief-research.ts 86–98](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/brief-research.ts#L86-L98) · [brief-research.ts 446–461](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/brief-research.ts#L446-L461) · [research-claims.ts 85–115](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/research-claims.ts#L85-L115)

**Acceptance check** · Place monthly prices and quotas under separate plan headings with short table lines. Inspect the plan, currency and quota retained for each source without combining adjacent plans.

**Related tests** · [research-evidence.test.ts 224–243](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-evidence.test.ts#L224-L243) · [research-evidence.test.ts 391–414](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-evidence.test.ts#L391-L414)

### 32.16 Competing vendor attribution

**Partial** · The verdict is page-specific and bundled with fact review. Rival-only failure cannot fall back separately, and citations on another page of the same host can behave differently.

**DispatchSEO** · findRivals evaluates sellers using the customer offering and source samples, keeps hosts at 0.7 and tolerates a failed rival judge. [research.ts 732–765](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/research.ts#L732-L765)

**Pedicule** · assessClaims classifies rival source IDs in the broader audit, stores a rival flag per supported coverage URL and excludes external product steps, capabilities and prices from edits. [research-claims.ts 206–218](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/research-claims.ts#L206-L218) · [research-claims.ts 259–291](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/research-claims.ts#L259-L291) · [brief-research.ts 204–218](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/brief-research.ts#L204-L218)

**Acceptance check** · Compare a competing vendor, a neutral reviewer and an unrelated publisher. Include two URLs for the same vendor. Check attribution and the outcome if only rival identification fails.

**Related tests** · [article-provider.test.ts 320–343](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/article-provider.test.ts#L320-L343)

### 32.17 Unread pages and model outages

**Partial** · A malformed extractor result and a weak editorial topic can both leave insufficient evidence. The reference has a separate retry path before declaring a thin topic.

**DispatchSEO** · The writer records unread reasons per URL. Inadequate evidence caused by extraction errors triggers retry logic, while readable but genuinely thin coverage parks the idea. [stages.ts 529–554](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L529-L554) · [stages.ts 616–659](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L616-L659)

**Pedicule** · Malformed extraction becomes an unsupported issue. Credential, uncertain request, rejected request and invalid result errors can block the sheet. Other failures propagate to the workflow. [brief-research.ts 376–383](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/brief-research.ts#L376-L383) · [brief-research.ts 463–472](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/brief-research.ts#L463-L472) · [brief-research.ts 567–602](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/brief-research.ts#L567-L602) · [research.tsx 58–84](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/research.tsx#L58-L84)

**Acceptance check** · Compare two readable pages with no useful facts against two pages whose extractor returns invalid output. Require separate reasons and show which path retries before the topic is set aside.

**Related tests** · [research-pages.test.ts 66–112](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-pages.test.ts#L66-L112)

### 32.18 No active AI analysis

**Different** · A ready source summary can exist without a reviewed model plan. Editorial readiness and basic source availability must be shown separately.

**DispatchSEO** · The writer runs extraction and filtering through its chosen provider, with separate agent and batch waiting behavior. [stages.ts 191–224](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L191-L224) · [stages.ts 529–543](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L529-L543) · [models.ts 252–274](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/models.ts#L252-L274)

**Pedicule** · Without active intelligence, processResearch can read up to ten targets and use assembleResearch. planArticle can produce an agent brief when detailed review is absent. [brief-research.ts 550–567](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/brief-research.ts#L550-L567) · [brief-research.ts 605–617](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/brief-research.ts#L605-L617) · [research-evidence.ts 199–245](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/research-evidence.ts#L199-L245) · [article-plan.ts 11–26](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/article-plan.ts#L11-L26) · [article-plan.ts 55–65](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/article-plan.ts#L55-L65)

**Acceptance check** · Disable AI analysis, load enough accessible sources and inspect the brief, writing eligibility and draft verification. A basic evidence summary must never appear as a verified model plan.

**Related tests** · [research-evidence.test.ts 166–224](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-evidence.test.ts#L166-L224) · [opportunities.spec.ts 758–805](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L758-L805)

[Back to all stages](README.md)
