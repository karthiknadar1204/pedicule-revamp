# Stage 34 · Editorial verification and review

[All stages](README.md) · [Previous stage](33-article-planning-and-writing.md) · [Next stage](34.5-site-identity-and-native-page-preparation.md) · [Magnify evidence](magnify.md)

Which checks actually run before approval, how problems are repaired and how the owner sees revisions and unresolved concerns.

The comparison uses DispatchSEO `3926fea` and Pedicule `eb02110`. [Status definitions](README.md#status-definitions) describe the evidence required for each result. The checks below are acceptance scenarios.

| ID | Decision | Status |
| --- | --- | --- |
| [34.01](#3401-live-source-verification-before-review) | Live source verification before review | Different |
| [34.02](#3402-numeric-evidence-before-model-review) | Numeric evidence before model review | Partial |
| [34.03](#3403-claim-selection-and-completeness) | Claim selection and completeness | Different |
| [34.04](#3404-evidence-selected-per-claim) | Evidence selected per claim | Partial |
| [34.05](#3405-contradictions-uncertainty-and-unavailable-judgments) | Contradictions, uncertainty and unavailable judgments | Different |
| [34.06](#3406-correction-of-inaccurate-citations) | Correction of inaccurate citations | Partial |
| [34.07](#3407-incorrect-first-party-offers-after-repair) | Incorrect first-party offers after repair | Partial |
| [34.08](#3408-article-length-headings-and-section-substance) | Article length, headings and section substance | Partial |
| [34.09](#3409-search-term-placement-and-repetition) | Search term placement and repetition | Missing |
| [34.10](#3410-metadata-slug-and-title-collision) | Metadata, slug and title collision | Partial |
| [34.11](#3411-placeholder-and-prohibited-claim-checks) | Placeholder and prohibited claim checks | Missing |
| [34.12](#3412-markup-and-link-safety) | Markup and link safety | Different |
| [34.13](#3413-layout-lists-and-faq-recovery) | Layout, lists and FAQ recovery | Missing |
| [34.14](#3414-required-internal-links-and-fallback) | Required internal links and fallback | Partial |
| [34.15](#3415-copying-from-sources) | Copying from sources | Partial |
| [34.16](#3416-originality-within-a-project) | Originality within a project | Partial |
| [34.17](#3417-cross-project-final-originality) | Cross-project final originality | Missing |
| [34.18](#3418-first-hand-product-evidence) | First-hand product evidence | Partial |
| [34.19](#3419-independent-quality-rubric) | Independent quality rubric | Partial |
| [34.20](#3420-rival-recommendations-and-internal-notes) | Rival recommendations and internal notes | Missing |
| [34.21](#3421-automated-repair-scope-and-limits) | Automated repair scope and limits | Partial |
| [34.22](#3422-resuming-after-a-failed-worker) | Resuming after a failed worker | Partial |
| [34.23](#3423-review-evidence-and-visible-quality-score) | Review evidence and visible quality score | Partial |
| [34.24](#3424-review-screen-and-draft-preview) | Review screen and draft preview | Partial |
| [34.25](#3425-in-place-editing-and-supported-blocks) | In-place editing and supported blocks | Partial |
| [34.26](#3426-revision-history-and-stale-edits) | Revision history and stale edits | Different |
| [34.27](#3427-waiting-reviews-and-policy-changes) | Waiting reviews and policy changes | Partial |
| [34.28](#3428-approval-rejection-and-release) | Approval, rejection and release | Partial |
| [34.29](#3429-agent-review-controls) | Agent review controls | Missing |
| [34.30](#3430-editing-an-already-published-article) | Editing an already published article | Later |
| [34.31](#3431-review-notification) | Review notification | Missing |
| [34.32](#3432-duplicate-delivery-after-successful-verification) | Duplicate delivery after successful verification | Different |
| [34.33](#3433-evidence-for-the-live-verification-path) | Evidence for the live verification path | Unverified |
| [34.34](#3434-optional-writing-preferences-across-interfaces) | Optional writing preferences across interfaces | Missing |
| [34.35](#3435-repeated-phrases-across-several-prior-articles) | Repeated phrases across several prior articles | Missing |
| [34.36](#3436-automatic-link-placement-in-the-review-render) | Automatic link placement in the review render | Partial |
| [34.37](#3437-excerpt-publication-date-and-reading-time) | Excerpt, publication date and reading time | Partial |
| [34.38](#3438-authorship-and-structured-article-evidence) | Authorship and structured article evidence | Partial |
| [34.39](#3439-attributing-a-deployed-article-to-its-draft) | Attributing a deployed article to its draft | Later |
| [34.40](#3440-repair-of-existing-repository-articles) | Repair of existing repository articles | Later |

### 34.01 Live source verification before review

**Different** · Pedicule adds a fresh dependency on page availability. A changed redirect or missing quotation can invalidate a previously supported draft.

**DispatchSEO** · postProcessDraft restricts URLs to known pages and sources. The claim judge reads passages from the saved sheet and site brief. [stages.ts 1312–1337](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1312-L1337) · [stages.ts 1750–1761](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1750-L1761) · [evidence.ts 966–992](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/evidence.ts#L966-L992)

**Pedicule** · verifySources reads linked pages in groups of three, retries transient failures, compares final URLs and literal quotes, and requires one occurrence of the selected edit passage. Expired research blocks review. [editorial.ts 73–91](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial.ts#L73-L91) · [editorial.ts 94–144](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial.ts#L94-L144) · [editorial-checks.ts 162–171](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/editorial-checks.ts#L162-L171)

**Acceptance check** · Use a cited page that still returns 200 but now omits the price. Verify that the stale citation cannot clear the review and the error identifies the affected source.

**Related tests** · [editorial.test.ts 186–213](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/tests/editorial.test.ts#L186-L213)

### 34.02 Numeric evidence before model review

**Partial** · The pattern handles a limited set of currencies and ASCII digits. Scale, localized numbers and dedicated removal need equivalent coverage. No separate figure repair pass exists.

**DispatchSEO** · unsupportedFigures checks numeric statements against normalized evidence before the judge runs. The writer gets one separate correction attempt, then code removes unsupported material where possible. [evidence.ts 249–268](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/evidence.ts#L249-L268) · [evidence.ts 293–309](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/evidence.ts#L293-L309) · [evidence.ts 1042–1086](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/evidence.ts#L1042-L1086) · [stages.ts 1446–1492](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1446-L1492)

**Pedicule** · articleChecks compares digit patterns against section quotes and checks the opening against all cited facts. A numeric issue shares the regular repair budget and judge calls. [article-plan.ts 67–73](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/article-plan.ts#L67-L73) · [article-plan.ts 102–106](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/article-plan.ts#L102-L106) · [article-plan.ts 126–139](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/article-plan.ts#L126-L139) · [editorial.ts 197–225](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial.ts#L197-L225)

**Acceptance check** · Compare a source giving 2 million units with text reporting 2 billion, then repeat with Arabic digits. Confirm both mismatches are caught before spending either general repair.

**Related tests** · [editorial.test.ts 161–184](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/tests/editorial.test.ts#L161-L184)

### 34.03 Claim selection and completeness

**Different** · Pedicule examines uncited claims and rejects incomplete coverage. It can cost more on long articles. A high-confidence nonfactual classification bypasses the second model pass.

**DispatchSEO** · runChecks prioritizes statements with both markers and numbers, then cited or numeric units. It audits at most 60 and records overflow as a warning. [stages.ts 1691–1696](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1691-L1696) · [stages.ts 1962–1969](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1962-L1969) · [stages.ts 2133](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2133)

**Pedicule** · editorialStatements segments every field in the project locale. The model may classify nonnumeric nonfactual lines with confidence at least 0.9. Remaining lines are checked in batches of 20 and every row needs a verdict. [writing.ts 229–254](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/writing.ts#L229-L254) · [editorial-judge.ts 167–202](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial-judge.ts#L167-L202) · [editorial-runner.ts 65–84](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/editorial-runner.ts#L65-L84)

**Acceptance check** · Supply 61 factual statements plus an uncited product promise and a question. Check every statement in the saved verdicts and verify refusal when one verdict is missing.

**Related tests** · [editorial.ts 126–186](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/editorial.ts#L126-L186)

### 34.04 Evidence selected per claim

**Partial** · There is no independent per-claim passage ranking or owner price selection. The current judge sees shared context across unrelated statements and may overlook conflicting evidence.

**DispatchSEO** · The Jev judge receives individual claim states with cited passages, high-priority owner evidence and matching prices, capped at 250 passages and 24,000 characters. Up to eight requests run together. [stages.ts 1704–1714](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1704-L1714) · [stages.ts 1744–1788](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1744-L1788) · [stages.ts 1923–1926](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1923-L1926)

**Pedicule** · judgeArticle sends the article, company, facts and batches of statements through the project model. It accepts source IDs only from the relevant section or the opening’s combined facts. [editorial-judge.ts 85–115](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial-judge.ts#L85-L115) · [editorial-judge.ts 188–213](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial-judge.ts#L188-L213) · [writing.ts 243–251](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/writing.ts#L243-L251)

**Acceptance check** · Give two plans the same currency and different quantities, cite the cheaper plan in a sentence about the larger one, and check that the verdict cites the correct plan detail or blocks the claim.

**Related tests** · [editorial.ts 126–186](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/editorial.ts#L126-L186)

### 34.05 Contradictions, uncertainty and unavailable judgments

**Different** · Pedicule uses stricter fail-closed rules. The same mixed-confidence evidence can produce a blocked article where DispatchSEO records a warning.

**DispatchSEO** · runChecks blocks contradictions involving numbers, missing citations or confidence of at least 0.9. Weak support below 0.5 can block. Individual unjudged claims are recorded, with a separate all-failed guard. [stages.ts 2073–2084](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2073-L2084) · [stages.ts 2121–2132](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2121-L2132) · [stages.ts 1918–1933](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1918-L1933)

**Pedicule** · Any invalid, contradicted or uncertain judgment creates a finding. Approval requires supported claims or advice, confidence from 0.75 through 1 and exact source bindings. An incomplete judgment aborts evaluation. [editorial-judge.ts 206–238](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial-judge.ts#L206-L238) · [editorial-runner.ts 65–99](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/editorial-runner.ts#L65-L99) · [editorial.ts 249–273](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial.ts#L249-L273)

**Acceptance check** · Use a partially inaccessible source set and compare supported verdicts at 0.74 and 0.75. Require complete evidence before release and record the stricter outcome.

**Related tests** · [editorial.ts 126–186](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/editorial.ts#L126-L186)

### 34.06 Correction of inaccurate citations

**Partial** · A single wrong attribution can consume a full repair and a correct section reference can still be too broad for readers to locate the exact sentence.

**DispatchSEO** · runChecks can replace a mistaken marker with the supporting passage’s source, strip an unsupported marker from reasoning and record each correction. Numeric references get an additional check. [stages.ts 2050–2065](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2050-L2065) · [stages.ts 2093–2120](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2093-L2120) · [stages.ts 2187–2235](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2187-L2235)

**Pedicule** · alignSources remaps unchanged URL and quote pairs after research updates. Incorrect citations require a model patch to section fact IDs. The authoring schema has no sentence markers. [editorial.ts 37–57](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial.ts#L37-L57) · [editorial-judge.ts 203–229](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial-judge.ts#L203-L229) · [editorial-judge.ts 270–285](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial-judge.ts#L270-L285)

**Acceptance check** · Swap two source numbers in one paragraph, then add a citation to generic advice. Verify a correction record for the factual sentence and removal of the unnecessary marker without changing surrounding prose.

**Related tests** · [opportunities.spec.ts 877–905](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L877-L905)

### 34.07 Incorrect first-party offers after repair

**Partial** · The recovery path for a residual incorrect price is absent. The entire draft stays blocked even when deleting a single sentence would resolve the problem.

**DispatchSEO** · A detected owner mismatch of 0.7 or higher blocks. After two unsuccessful patches, isolated bad offer sentences, dependent lists or rows can be removed and the draft rechecked. [stages.ts 1704–1706](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1704-L1706) · [stages.ts 2076–2083](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2076-L2083) · [stages.ts 1570–1595](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1570-L1595)

**Pedicule** · First-party claims require an owned source. If repair fails the worker returns the original article and original evidence with all pass findings. [editorial-judge.ts 194–213](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial-judge.ts#L194-L213) · [editorial.ts 222–242](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial.ts#L222-L242)

**Acceptance check** · Leave a wrong monthly price as the only defect after two attempts. Verify deletion of that statement and dependent material, then check the shortened article before release.

**Related tests** · [editorial.test.ts 215–245](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/tests/editorial.test.ts#L215-L245) · [editorial.ts 413–438](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/editorial.ts#L413-L438)

### 34.08 Article length, headings and section substance

**Partial** · A 150-word new guide or a section with only a few words can satisfy the structural checks. A short existing-page change needs a separate policy from a full article.

**DispatchSEO** · The writer passes 700 as the minimum and the larger of 2,200 or 1.4 times target words rounded as the maximum. validateArticle checks H1 count, heading levels and thin sections using a 25-word floor. [stages.ts 2141–2153](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2141-L2153) · [article-validate.ts 685–689](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-validate.ts#L685-L689) · [article-validate.ts 707–728](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-validate.ts#L707-L728) · [article-validate.ts 742–766](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-validate.ts#L742-L766) · [stages.ts 2168–2176](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2168-L2176)

**Pedicule** · articleBody requires at least 120 whitespace-separated words, two to eight titled sections and one to five paragraphs per section. Duplicate headings and raw heading markup are checked. [writing.ts 42–70](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/writing.ts#L42-L70) · [article-plan.ts 123–129](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/article-plan.ts#L123-L129) · [editorial-checks.ts 53–71](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/editorial-checks.ts#L53-L71)

**Acceptance check** · Use 699 and 700 word new guides with identical evidence and a 24-word section. Verify each failure identifies its exact location. Repeat with a short targeted page edit and distinguish its scope.

**Related tests** · No direct test identified in this review.

### 34.09 Search term placement and repetition

**Missing** · A useful answer can pass without the selected search phrase in the title or introduction. Repeated exact keywords lack an explicit threshold.

**DispatchSEO** · validateArticle checks the primary term in the title and opening 120 words. H2 use is advisory. Four or more occurrences above 3 percent density trigger the stuffing check. [article-validate.ts 785–821](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-validate.ts#L785-L821) · [article-validate.ts 832–844](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-validate.ts#L832-L844) · [article-validate.ts 868–879](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-validate.ts#L868-L879) · [article-validate.ts 690–691](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-validate.ts#L690-L691)

**Pedicule** · The live semantic path skips the literal topic checks. The review prompt asks whether the opening answers the question. It supplies no term-density report. [editorial-checks.ts 81–105](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/editorial-checks.ts#L81-L105) · [editorial.ts 197–205](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial.ts#L197-L205) · [editorial-judge.ts 127–139](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial-judge.ts#L127-L139)

**Acceptance check** · Place the phrase only after word 120, then repeat it five times in 130 words. Inspect the distinct placement and repetition findings.

**Related tests** · No direct test identified in this review.

### 34.10 Metadata, slug and title collision

**Partial** · The metadata warning bands and slug quality warning are missing. Moderately overlapping titles can pass and long metadata can block in different places.

**DispatchSEO** · The validator advises 45–62 title characters and 110–158 description characters, checks slug shape and collisions and flags near-duplicate titles at 0.6 token overlap with sufficient significant tokens. [article-validate.ts 681–684](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-validate.ts#L681-L684) · [article-validate.ts 890–913](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-validate.ts#L890-L913) · [article-validate.ts 926–944](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-validate.ts#L926-L944) · [article-validate.ts 962–1004](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-validate.ts#L962-L1004) · [article-validate.ts 692–693](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-validate.ts#L692-L693)

**Pedicule** · Pedicule enforces an ASCII slug, exact route collisions, title and description caps of 90 and 180 in review and a 0.8 title similarity threshold. [writing.ts 44–48](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/writing.ts#L44-L48) · [editorial-checks.ts 72–80](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/editorial-checks.ts#L72-L80) · [editorial-checks.ts 106–140](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/editorial-checks.ts#L106-L140) · [editorial-similarity.ts 54–62](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/editorial-similarity.ts#L54-L62)

**Acceptance check** · Compare titles sharing seven of ten significant terms, a 70-character title and a 100-character description. Match each result to its warning or blocking level.

**Related tests** · [editorial.test.ts 299–313](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/tests/editorial.test.ts#L299-L313)

### 34.11 Placeholder and prohibited claim checks

**Missing** · Rejected evidence has a guard. Placeholders, owner-specific prohibited claims and repeated stock phrases lack the corresponding deterministic checks.

**DispatchSEO** · validateArticle checks placeholders and project-prohibited claims. runChecks locates generic phrases in sections and FAQs and blocks at two distinct listed phrases. [article-validate.ts 1013–1056](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-validate.ts#L1013-L1056) · [stages.ts 2154–2157](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2154-L2157) · [stages.ts 2331–2353](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2331-L2353)

**Pedicule** · contentChecks rejects normalized quotations from non-irrelevant research issues. The quality judge considers natural voice and material defects. [editorial-checks.ts 146–155](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/editorial-checks.ts#L146-L155) · [editorial-judge.ts 127–159](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial-judge.ts#L127-L159)

**Acceptance check** · Add a placeholder and two entries from BANNED_PHRASES to separate sections. Verify locations and blocking status. Repeat with just one stock phrase to check the advisory path.

**Related tests** · [editorial.test.ts 247–267](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/tests/editorial.test.ts#L247-L267)

### 34.12 Markup and link safety

**Different** · Structured plain text prevents many markup failures early and excludes legitimate code examples and rich blocks from draft editing. Native repository output needs separate build validation.

**DispatchSEO** · The validator checks link syntax, code fences and raw HTML. Repository-bound owner edits also undergo MDX safety checks. [article-validate.ts 1117–1137](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-validate.ts#L1117-L1137) · [article-validate.ts 1158–1189](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-validate.ts#L1158-L1189) · [mdx-safety.ts 44–104](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/mdx-safety.ts#L44-L104) · [article-owner.ts 519–525](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-owner.ts#L519-L525)

**Pedicule** · The article contract restricts links to IDs. contentChecks rejects markup, code-like constructs, inline links, unsafe schemes and malformed emphasis. The semantic path also verifies link destinations. [editorial-checks.ts 53–71](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/editorial-checks.ts#L53-L71) · [editorial-checks.ts 222–237](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/editorial-checks.ts#L222-L237) · [writing.ts 52–60](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/writing.ts#L52-L60)

**Acceptance check** · Try a fenced code example, an unknown link ID, unbalanced bold and a valid emphasis pair. Confirm unsafe content cannot advance and valid emphasis survives.

**Related tests** · [editorial.test.ts 315–343](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/tests/editorial.test.ts#L315-L343)

### 34.13 Layout, lists and FAQ recovery

**Missing** · There is no typed list, table, callout or FAQ in the reviewed copy. A later renderer cannot recover the missing authoring and item-level verification.

**DispatchSEO** · runChecks enforces assigned opening callouts and comparison tables before the first H2. Validation distinguishes mandatory list structure and names invalid FAQ entries, which can be dropped and rechecked automatically. [stages.ts 2283–2290](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2283-L2290) · [article-validate.ts 1191–1225](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-validate.ts#L1191-L1225) · [stages.ts 2160–2167](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2160-L2167) · [stages.ts 1548–1562](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1548-L1562)

**Pedicule** · The article and repair schemas support an introduction, headings and paragraphs with associated fact and link IDs. [writing.ts 42–62](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/writing.ts#L42-L62) · [editorial-judge.ts 66–83](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial-judge.ts#L66-L83)

**Acceptance check** · Assign a comparison layout and add one unsupported FAQ among three good ones. Require the callout and table before H2 and keep the three good answers after a recheck.

**Related tests** · No direct test identified in this review.

### 34.14 Required internal links and fallback

**Partial** · The review can pass with no internal links. The repair function cannot insert a newly selected relevant link.

**DispatchSEO** · runChecks normalizes URLs and checks for at least one related non-hub page when available. After patch exhaustion an isolated missing link gets a closing link to the best candidate. [stages.ts 2298–2327](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2298-L2327) · [stages.ts 1596–1605](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1596-L1605)

**Pedicule** · Sections permit zero links. The worker checks included URLs for errors and self-links. repairArticle rejects new link IDs absent from the original section. [writing.ts 57–59](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/writing.ts#L57-L59) · [editorial-checks.ts 222–237](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/editorial-checks.ts#L222-L237) · [editorial-judge.ts 272–282](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial-judge.ts#L272-L282)

**Acceptance check** · Provide a homepage, an index and one related product guide. Omit all links and check for the related guide after recovery. A homepage-only input should create no requirement.

**Related tests** · [editorial.test.ts 186–203](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/tests/editorial.test.ts#L186-L203)

### 34.15 Copying from sources

**Partial** · Traversal direction, duplicate handling, quotation exemptions and attribution to specific sections differ. Short cited quotations and repeated passages can receive different outcomes.

**DispatchSEO** · The writer scans unquoted draft tokens against source hashes, blocking when more than 8 percent of eight-word runs match or a run reaches 25 words. It identifies up to three affected sections. [evidence.ts 105–140](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/evidence.ts#L105-L140) · [stages.ts 155–158](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L155-L158) · [stages.ts 2241–2252](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2241-L2252)

**Pedicule** · compareDraft scans source and crawl text against a set of unique prose phrases, with the same nominal limits. articleChecks separately flags long verbatim fact quotes. [editorial-similarity.ts 32–51](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/editorial-similarity.ts#L32-L51) · [editorial-checks.ts 141–145](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/editorial-checks.ts#L141-L145) · [article-plan.ts 96–101](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/article-plan.ts#L96-L101) · [0042_content_intelligence.sql 188–203](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0042_content_intelligence.sql#L188-L203)

**Acceptance check** · Use a 25-word source passage once in quotation marks, once as prose and once split between sections. Compare detected section, run length and threshold outcome for all three.

**Related tests** · [editorial.test.ts 269–297](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/tests/editorial.test.ts#L269-L297)

### 34.16 Originality within a project

**Partial** · Returned or closed briefs drop out of the active comparison. The source of a similarity warning is usually absent from the message, limiting targeted repair.

**DispatchSEO** · compareToCorpus flags a shared opening run of six words and heading-set overlap above 60 percent after removing keyword tokens. It names the comparison article and shared text. [stages.ts 2255–2259](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2255-L2259) · [article-validate.ts 978–1004](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-validate.ts#L978-L1004) · [similarity.ts 48–52](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/similarity.ts#L48-L52) · [similarity.ts 66–71](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/similarity.ts#L66-L71) · [similarity.ts 223–254](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/similarity.ts#L223-L254)

**Pedicule** · Pedicule checks latest drafts from other active briefs on the same grant, recent guides and current site pages. It tests shared six-word opening phrases and heading similarity above 0.6. [editorial-similarity.ts 54–63](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/editorial-similarity.ts#L54-L63) · [editorial-checks.ts 106–140](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/editorial-checks.ts#L106-L140) · [0042_content_intelligence.sql 183–193](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0042_content_intelligence.sql#L183-L193)

**Acceptance check** · Repeat an opening from an unrelated earlier guide and compare the warning before and after closing the prior action. Verify the exact location and affected earlier page are available.

**Related tests** · [editorial.test.ts 269–297](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/tests/editorial.test.ts#L269-L297)

### 34.17 Cross-project final originality

**Missing** · Two customers targeting the same query can receive nearly identical copy with no final cross-project similarity check. Any comparison must preserve tenant isolation.

**DispatchSEO** · crossSiteCorpus checks up to 20 recent other-project candidates from 183 days for the same keyword and market. Opening, heading and phrase overlap above the configured limits produce anonymized issues. The phrase limit is 15 percent. [stages.ts 2265–2277](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2265-L2277) · [stages.ts 2687–2714](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2687-L2714)

**Pedicule** · The editorial job includes grant-scoped drafts and the current project’s website and research pages. [0042_content_intelligence.sql 183–202](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0042_content_intelligence.sql#L183-L202) · [editorial-checks.ts 106–145](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/editorial-checks.ts#L106-L145)

**Acceptance check** · Use two controlled projects with the same market and keyword and more than 15 percent shared phrasing. Expect an anonymous similarity issue. Change the market and verify no cross-project warning.

**Related tests** · No direct test identified in this review.

### 34.18 First-hand product evidence

**Partial** · A new guide may omit all known first-hand details. Automatically gathered product evidence needs a relevance check before applying such a rule.

**DispatchSEO** · If the owner supplied facts, runChecks requires at least one to appear in the article. [stages.ts 2259–2264](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2259-L2264)

**Pedicule** · Page edits require an owned reference. An article claiming a product capability requires owned support, while general articles can use external evidence alone. [article-plan.ts 131–145](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/article-plan.ts#L131-L145) · [editorial-judge.ts 194–213](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial-judge.ts#L194-L213)

**Acceptance check** · Use a brief with a relevant verified product capability and two external facts. Omit the unique detail and inspect the contribution check without asking the customer for facts.

**Related tests** · [editorial.test.ts 204–245](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/tests/editorial.test.ts#L204-L245)

### 34.19 Independent quality rubric

**Partial** · An omitted promised contribution, generic section or language switch can escape a review that returns no material problems. There is no required judgment per criterion or section.

**DispatchSEO** · The rubric checks whether the answer comes first, specificity, originality against search coverage, delivery of the plan’s contribution, generic voice, language and usefulness per section. Opening and specificity scores below 1.2 and 1.0 block respectively. [stages.ts 1987–2025](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1987-L2025) · [stages.ts 2356–2369](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2356-L2369)

**Pedicule** · The quality call assesses material problems, requests precise excerpts and accepts a summary with an empty problems array. Only material problems become findings. The rubric input lacks an explicit promised contribution. [editorial-judge.ts 29–65](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial-judge.ts#L29-L65) · [editorial-judge.ts 97–114](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial-judge.ts#L97-L114) · [editorial-judge.ts 127–159](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial-judge.ts#L127-L159)

**Acceptance check** · Give the reviewer an otherwise accurate comparison that omits its promised decision rule and switches languages in one section. Require separately recorded contribution and section verdicts.

**Related tests** · No direct test identified in this review.

### 34.20 Rival recommendations and internal notes

**Missing** · A neutral source attribution and a recommendation to buy from a rival have no distinct editorial treatment.

**DispatchSEO** · dropRivalAsides strips leaked notes about citing competitors. A rival recommendation with a positive judgment at 0.8 triggers a section fix while patches remain and becomes advisory afterward. [stages.ts 1301–1320](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1301-L1320) · [stages.ts 2370–2383](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2370-L2383)

**Pedicule** · The writer receives rival labels with coverage. The quality reviewer receives coverage titles and headings and no dedicated rival verdict or cleanup step. [article-request.ts 88–98](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/article-request.ts#L88-L98) · [editorial-judge.ts 97–114](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial-judge.ts#L97-L114) · [editorial-judge.ts 127–139](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial-judge.ts#L127-L139)

**Acceptance check** · Compare a neutral rival citation with a directive to purchase its plan. Verify only the directive gets a targeted correction, the internal note disappears, and persistent promotion alone cannot exhaust the entire article.

**Related tests** · No direct test identified in this review.

### 34.21 Automated repair scope and limits

**Partial** · The patcher can alter unaffected sections, cannot add a section or a new internal link and stops on a rejected or unchanged response. There is no separate pass budget for deterministic recovery.

**DispatchSEO** · The writer allows two normal patches and up to eight verification passes. Only targeted sections are requested unless length requires the entire article. The worker parses replacement blocks and rejoins the draft. [stages.ts 124–132](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L124-L132) · [stages.ts 1497–1519](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1497-L1519) · [stages.ts 2421–2458](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2421-L2458) · [stages.ts 2459–2490](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2459-L2490)

**Pedicule** · The worker permits three checks and up to two patches. It sends the entire draft and issues, accepting metadata changes or unique section replacements after checking IDs and shape. Unsuccessful repairs retain the original revision. [editorial.ts 186–242](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial.ts#L186-L242) · [editorial-judge.ts 247–289](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial-judge.ts#L247-L289) · [editorial-runner.ts 103–123](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/editorial-runner.ts#L103-L123)

**Acceptance check** · Inject one false claim into section two of four. Compare untouched sections before and after a correction. Test two failed attempts and verify the original text and failure history remain available.

**Related tests** · [editorial.ts 413–443](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/editorial.ts#L413-L443)

### 34.22 Resuming after a failed worker

**Partial** · The database protects final ownership. A restart during a paid pass can repeat earlier quality and claim requests. The review stores no durable per-claim cache or pending patch.

**DispatchSEO** · DispatchSEO saves pending correction state and up to 240 verdicts keyed by claim text and markers. Retries can reuse unaffected judgments and avoid counting the same patch twice. [stages.ts 1446–1456](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1446-L1456) · [stages.ts 1497–1532](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1497-L1532) · [stages.ts 1691–1709](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1691-L1709) · [stages.ts 1843–1853](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1843-L1853) · [stages.ts 1918–1921](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1918-L1921)

**Pedicule** · Inngest executes the whole editorial review as one step. The worker caches fetched text in memory and writes the result at completion. The database leases the job for 12 minutes. [content-workflows.ts 71–78](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/content-workflows.ts#L71-L78) · [editorial.ts 181–216](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial.ts#L181-L216) · [editorial.ts 244–273](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial.ts#L244-L273) · [0042_content_intelligence.sql 180–181](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0042_content_intelligence.sql#L180-L181)

**Acceptance check** · Terminate after one completed claim batch, expire the lease and resume. Compare provider request IDs and pass counts. Require one accepted result and reuse unchanged judgments.

**Related tests** · [editorial.ts 473–493](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/editorial.ts#L473-L493) · [content-workflows.test.ts 99–111](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/content-workflows.test.ts#L99-L111)

### 34.23 Review evidence and visible quality score

**Partial** · Users can inspect supporting quotes but lack the weighted score and complete separation between warnings and blockers. Blocked results aggregate findings across attempts.

**DispatchSEO** · computeScore weights blocking checks three times as heavily as advisories. FactCheck shows the rounded score, claims, matched source links and source list. [article-validate.ts 602–615](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-validate.ts#L602-L615) · [article-validate.ts 1240–1246](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-validate.ts#L1240-L1246) · [page.tsx 591–649](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/%28dashboard%29/articles/%5Bid%5D/page.tsx#L591-L649)

**Pedicule** · The UI shows current status, findings, pass history, model, per-statement reasoning and quoted source links. finish verifies a complete row-by-row evidence binding before accepting a passing result. [draft.tsx 325–359](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/draft.tsx#L325-L359) · [draft.tsx 374–400](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/draft.tsx#L374-L400) · [editorial-runner.ts 65–100](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/editorial-runner.ts#L65-L100)

**Acceptance check** · Open a draft with one advisory and one blocker. Verify every finding has a severity and location and the score can be recalculated from the underlying checks.

**Related tests** · [editorial.ts 126–186](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/editorial.ts#L126-L186) · [opportunities.spec.ts 877–905](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L877-L905)

### 34.24 Review screen and draft preview

**Partial** · The review surface lacks a matching search result preview and planned cover in the article preview. Structured copy and the website build are separate views.

**DispatchSEO** · ReviewScreen displays word count, ready date, search snippet, cover and styled review preview with a persistent action bar and evidence below. [page.tsx 367–398](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/%28dashboard%29/articles/%5Bid%5D/page.tsx#L367-L398) · [page.tsx 410–434](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/%28dashboard%29/articles/%5Bid%5D/page.tsx#L410-L434) · [review-panel.tsx 75–85](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/%28dashboard%29/articles/%5Bid%5D/review-panel.tsx#L75-L85)

**Pedicule** · The draft view shows structured copy, per-section references, canonical or slug, writing plan and receipt. The latest active revision also exposes the separate native page component. [draft.tsx 217–282](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/draft.tsx#L217-L282) · [draft.tsx 285–304](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/draft.tsx#L285-L304) · [draft.tsx 579–630](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/draft.tsx#L579-L630)

**Acceptance check** · Review a new article and an existing-page change on desktop and mobile. Compare search title, description, canonical, cover, evidence access and the revision represented by the native preview.

**Related tests** · [opportunities.spec.ts 877–905](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L877-L905)

### 34.25 In-place editing and supported blocks

**Partial** · Table cells, images, richer blocks and rendered in-place editing are unavailable at this layer. Users can change evidence directly, which should survive any editor expansion.

**DispatchSEO** · The editor splits Markdown into editable blocks, supports tables, code, images, section deletion and HTML editing. Repository review saves enforce title and description ceilings of 200 and 320 characters, a body range of 100–200,000 characters, MDX safety and a fresh render. [inplace-editor.tsx 124–161](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/%28dashboard%29/articles/%5Bid%5D/edit/inplace-editor.tsx#L124-L161) · [inplace-editor.tsx 174–192](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/%28dashboard%29/articles/%5Bid%5D/edit/inplace-editor.tsx#L174-L192) · [article-owner.ts 509–533](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-owner.ts#L509-L533) · [article-owner-shared.ts 6–8](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-owner-shared.ts#L6-L8) · [article-render.ts 722–744](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-render.ts#L722-L744)

**Pedicule** · The editor uses text fields, emphasis controls and per-section source and link selection. It validates structured article revisions. [article-editor.tsx 31–109](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/article-editor.tsx#L31-L109) · [article-editor.tsx 131–168](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/article-editor.tsx#L131-L168) · [article-editor.tsx 299–355](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/article-editor.tsx#L299-L355) · [article-editor.tsx 380–397](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/article-editor.tsx#L380-L397)

**Acceptance check** · Edit the title, a table cell and a paragraph, then change one supporting source. Reopen the saved revision and check the preview, unchanged blocks and source attribution.

**Related tests** · [opportunities.spec.ts 918–945](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L918-L945)

### 34.26 Revision history and stale edits

**Different** · Pedicule preserves additional history and rechecks the edited text. Previously accepted evidence must remain tied to its original revision.

**DispatchSEO** · Review saves rerender the draft and compare its update timestamp and status. Approval refuses an outdated open copy. [article-owner.ts 516–539](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-owner.ts#L516-L539) · [article-review.ts 178–201](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-review.ts#L178-L201)

**Pedicule** · Manual edits require the latest revision and matching research timestamp. Restore creates another revision. Each revision can be compared, and research changes invalidate pending approvals. [writing.ts 289–312](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/writing.ts#L289-L312) · [0041_editorial.sql 32–47](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0041_editorial.sql#L32-L47) · [article-comparison.tsx 182–202](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/article-comparison.tsx#L182-L202) · [draft.tsx 545–578](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/draft.tsx#L545-L578)

**Acceptance check** · Open two tabs, save in one and submit an old revision from the other. Require a stale result. Restore the first text as a new revision and verify fresh checks before approval.

**Related tests** · [editorial.ts 413–443](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/editorial.ts#L413-L443) · [opportunities.spec.ts 918–945](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L918-L945) · [opportunities.spec.ts 1044–1058](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L1044-L1058)

### 34.27 Waiting reviews and policy changes

**Partial** · Turning approval off can make waiting drafts eligible without a decision. The dashboard fetches 40 newest revisions across briefs. Pending drafts can disappear from that view while still contributing to the review count.

**DispatchSEO** · Review mode limits the queue to three waiting articles, offers oldest-first retrieval and leaves already waiting drafts pending when switching to automatic mode. [article-review.ts 31–54](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-review.ts#L31-L54) · [article-review.ts 102–112](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-review.ts#L102-L112) · [route.ts 2085–2100](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L2085-L2100)

**Pedicule** · Waiting and approved states are projected from current connection policy, ready reviews and approver IDs. Publication eligibility consults the current policy. Monthly pacing counts pending reviews. [writing.ts 154–166](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/writing.ts#L154-L166) · [writing.ts 280–289](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/writing.ts#L280-L289) · [writing-cadence.ts 134–143](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/writing-cadence.ts#L134-L143) · [publication.ts 93–102](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/publication.ts#L93-L102) · [writing.tsx 165–175](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/writing.tsx#L165-L175) · [writing.tsx 292–297](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/writing.tsx#L292-L297) · [writing-cadence.ts 96–98](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/writing-cadence.ts#L96-L98) · [0047_publication_scope.sql 23–32](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0047_publication_scope.sql#L23-L32)

**Acceptance check** · Start with three ready, unapproved drafts and toggle automatic mode. Verify new work follows the new setting while previously held items still require a decision.

**Related tests** · [editorial.ts 325–339](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/editorial.ts#L325-L339)

### 34.28 Approval, rejection and release

**Partial** · No revision-level discard action exists. Approval with publication automation off does not trigger a build by itself.

**DispatchSEO** · Approval checks destination availability, claims the unchanged draft and calls publishDraftNow. Discard marks the waiting article discarded and frees the review slot. [article-review.ts 184–205](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-review.ts#L184-L205) · [article-review.ts 219–232](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-review.ts#L219-L232) · [review-panel.tsx 75–85](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/%28dashboard%29/articles/%5Bid%5D/review-panel.tsx#L75-L85)

**Pedicule** · Approval marks a revision eligible for a separate scheduled preview or pull request when publication automation is enabled. An owner can also request a build manually. [0041_editorial.sql 59–76](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0041_editorial.sql#L59-L76) · [writing.ts 313–319](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/writing.ts#L313-L319) · [publication.ts 93–102](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/publication.ts#L93-L102) · [draft.tsx 592–628](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/draft.tsx#L592-L628) · [0047_publication_scope.sql 23–32](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0047_publication_scope.sql#L23-L32)

**Acceptance check** · Approve one waiting revision twice and decline a second. Require a single release for the first, no release for the second and a freed queue slot. Recheck with the repository disconnected.

**Related tests** · [editorial.ts 325–348](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/editorial.ts#L325-L348) · [editorial.ts 452–464](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/editorial.ts#L452-L464)

### 34.29 Agent review controls

**Missing** · An agent cannot complete the same inspection or decision sequence. Adding equivalent controls would need permissions separate from the current draft-only grant.

**DispatchSEO** · The MCP surface lists drafts, reads articles, edits, approves, discards and selects publishing mode, subject to tool permissions. [route.ts 1545–1565](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L1545-L1565) · [route.ts 1643–1667](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L1643-L1667) · [route.ts 1714–1734](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L1714-L1734) · [route.ts 1765–1804](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L1765-L1804) · [route.ts 2085–2100](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L2085-L2100)

**Pedicule** · The agent surface exposes content queue, brief, writing task and draft submission. The separate dashboard manages revision review. [agent-operations.ts 414–442](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/agent-operations.ts#L414-L442) · [agent-api.ts 13–26](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/agent-api.ts#L13-L26)

**Acceptance check** · List tools for read-only and draft-only credentials. Confirm neither can publish. Compare available draft history, evidence and policy operations with an explicitly authorized reviewer.

**Related tests** · [agents.test.ts 206–207](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/tests/agents.test.ts#L206-L207) · [agents.test.ts 302–310](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/tests/agents.test.ts#L302-L310)

### 34.30 Editing an already published article

**Later** · Tracking edits, removals and existing pull requests against deployed files belongs to the later publication lifecycle. A successful draft test leaves those cases open.

**DispatchSEO** · The article detail screen exposes live edits, a pending-edit pull request, removal and removal status. Further edits may join the same open request. [page.tsx 171–187](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/%28dashboard%29/articles/%5Bid%5D/page.tsx#L171-L187) · [page.tsx 268–307](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/%28dashboard%29/articles/%5Bid%5D/page.tsx#L268-L307) · [article-owner.ts 356–384](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-owner.ts#L356-L384) · [article-owner.ts 590–622](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-owner.ts#L590-L622)

**Pedicule** · Draft revisions and native preview controls operate on the content brief. A revision is distinct from the live file and its pending change. [draft.tsx 545–630](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/draft.tsx#L545-L630) · [writing.ts 289–312](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/writing.ts#L289-L312)

**Acceptance check** · Use a controlled deployed page with one pending edit. Save again, compare the pending request count, then close a removal request without merging and confirm the page remains live.

**Related tests** · No direct test identified in this review.

### 34.31 Review notification

**Missing** · A project owner who enables review can miss a pending article while away from the dashboard. External email delivery was previously deferred.

**DispatchSEO** · Articles entering review at finish or after resolving setup can notify the owner with a direct link. Delivery is skipped when mail is unavailable. [finish.ts 235–244](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/job-handlers/finish.ts#L235-L244) · [article-review.ts 254–263](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-review.ts#L254-L263) · [review-email.ts 27–33](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/review-email.ts#L27-L33) · [review-email.ts 45–60](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/review-email.ts#L45-L60)

**Pedicule** · Completion saves the review and the dashboard displays pending work. No corresponding article-ready notification is dispatched by the editorial worker. [editorial.ts 244–273](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial.ts#L244-L273) · [editorial-runner.ts 117–127](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/editorial-runner.ts#L117-L127) · [writing.tsx 292–297](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/writing.tsx#L292-L297)

**Acceptance check** · Use a controlled notification sink with review enabled and replay the completion. Require one message for the waiting article and none for an automatic release.

**Related tests** · No direct test identified in this review.

### 34.32 Duplicate delivery after successful verification

**Different** · The transaction replaces the need to adopt a separately inserted verified draft. Concurrent delivery still needs a test at the point immediately after database commit.

**DispatchSEO** · handoff adopts a matching orphan after interrupted insertion, rejects a competing live draft and deletes a duplicate when another worker records the winning draft first. [stages.ts 2589–2608](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2589-L2608)

**Pedicule** · The original revision already exists. finish_editorial locks the workspace, validates the current lease and research timestamp, and atomically writes the successful repair and original review. [editorial-runner.ts 103–127](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/editorial-runner.ts#L103-L127) · [0044_bind_editorial_evidence.sql 5–25](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0044_bind_editorial_evidence.sql#L5-L25)

**Acceptance check** · Replay a successful repair receipt after simulating loss of the completion acknowledgment. Require one repaired revision, one original and no duplicate downstream work.

**Related tests** · [editorial.ts 413–443](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/editorial.ts#L413-L443) · [editorial.ts 473–493](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/editorial.ts#L473-L493)

### 34.33 Evidence for the live verification path

**Unverified** · Existing tests cover persistence and deterministic checks. They leave successful semantic verification, low-confidence claims, model-directed repair and recovery after a paid request unverified together.

**DispatchSEO** · runChecks evaluates the actual written article through the claim judge and rubric before release. [stages.ts 1938–1974](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1938-L1974) · [stages.ts 2356–2369](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2356-L2369)

**Pedicule** · The worker calls verifyArticle with semantic enabled and invokes judgeArticle and repairArticle. The database scenario supplies constructed evidence, the contract tests exercise the default verifier and the browser scenario checks a blocked draft. [editorial.ts 197–225](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial.ts#L197-L225) · [editorial-checks.ts 222–239](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/editorial-checks.ts#L222-L239) · [editorial-judge.ts 116–139](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial-judge.ts#L116-L139) · [editorial-judge.ts 188–213](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial-judge.ts#L188-L213)

**Acceptance check** · Run a fully supported article and another with one wrong price through the actual worker. Save the model receipt, exact verdicts, corrected revision and browser state. Repeat after a worker interruption and compare charges.

**Related tests** · [editorial.ts 107–140](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/editorial.ts#L107-L140) · [editorial.test.ts 161–184](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/tests/editorial.test.ts#L161-L184) · [opportunities.spec.ts 965–979](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L965-L979) · [opportunities.spec.ts 1062–1072](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L1062-L1072)

### 34.34 Optional writing preferences across interfaces

**Missing** · Users who opt to disable a layout or supply house rules cannot apply the same project preference through both interfaces. These preferences are optional and require no onboarding questionnaire.

**DispatchSEO** · saveContentPrefs normalizes house rules, disabled archetypes and disabled blocks for dashboard and MCP. At least two article formats must remain. A merge preserves unrelated project preferences. [content-prefs-store.ts 13–27](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/content-prefs-store.ts#L13-L27) · [content-prefs-store.ts 37–46](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/content-prefs-store.ts#L37-L46) · [content-prefs.ts 96–110](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/content-prefs.ts#L96-L110) · [route.ts 5211–5228](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L5211-L5228)

**Pedicule** · Writing settings allow approval policy, delivery and agent control. The writer contract has no matching partial update for format or block exclusions. [writing.ts 77–96](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/writing.ts#L77-L96) · [writing.ts 276–289](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/writing.ts#L276-L289) · [agent-operations.ts 414–442](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/agent-operations.ts#L414-L442)

**Acceptance check** · Start with default automatic writing. Disable a table block and save an unrelated preference concurrently. Verify both persist, then try to disable all but one format and expect rejection.

**Related tests** · No direct test identified in this review.

### 34.35 Repeated phrases across several prior articles

**Missing** · Repeated five-word fragments distributed across many articles can pass every pairwise check even when they form a repeated template.

**DispatchSEO** · In final mode compareToCorpus counts five-word phrases shared by the draft and at least half the comparison set, with a minimum of two earlier articles. More than three recurring phrases trigger a finding. [similarity.ts 48–52](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/similarity.ts#L48-L52) · [similarity.ts 258–282](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/similarity.ts#L258-L282) · [stages.ts 2255–2259](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2255-L2259)

**Pedicule** · compareDraft tests pairwise eight-word overlap, opening phrases, title and heading similarity. The semantic reviewer also receives a repetition category. [editorial-similarity.ts 32–51](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/editorial-similarity.ts#L32-L51) · [editorial-checks.ts 106–129](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/editorial-checks.ts#L106-L129)

**Acceptance check** · Use eight unrelated articles. Put four separated five-word phrases in four prior articles and the draft, outside the opening. Verify the aggregate finding disappears when one phrase is removed.

**Related tests** · [editorial.test.ts 269–297](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/tests/editorial.test.ts#L269-L297)

### 34.36 Automatic link placement in the review render

**Partial** · The review lacks a deterministic placement pass and a list of inserted anchor texts. DispatchSEO applies this to finished HTML. GitHub’s Markdown route needs its own verification of actual placement.

**DispatchSEO** · finishArticle reads the site’s link candidates. addInternalLinks defaults to five, chooses the longest eligible whole phrase for each target, skips self-links, headings, existing links and code, and records inserted anchors. [finish.ts 53–64](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/job-handlers/finish.ts#L53-L64) · [article-render.ts 831–832](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-render.ts#L831-L832) · [article-render.ts 896–916](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-render.ts#L896-L916) · [article-render.ts 941–962](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-render.ts#L941-L962) · [article-render.ts 972–986](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-render.ts#L972-L986) · [article-render.ts 1217–1228](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-render.ts#L1217-L1228)

**Pedicule** · The preview lists assigned references and internal links after each section. The new site template receives a separate link list. [writing.ts 52–59](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/writing.ts#L52-L59) · [draft.tsx 245–258](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/draft.tsx#L245-L258) · [design.ts 573–596](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/publication/design.ts#L573-L596)

**Acceptance check** · Use a candidate with both a short keyword and a longer title present in prose, an existing anchor and a heading. Verify one linked phrase in eligible prose and compare reviewed HTML with the built page.

**Related tests** · [opportunities.spec.ts 877–905](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L877-L905)

### 34.37 Excerpt, publication date and reading time

**Partial** · A draft held for review can display a creation date days before release. Snippet length and reading time also diverge between review and the destination.

**DispatchSEO** · buildExcerpt uses the description or first prose sentence with word-boundary trimming at 155 characters. finishArticle rounds rendered words divided by 200 with a one-minute floor. The initial finish uses its own timestamp. [article-render.ts 1138–1155](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-render.ts#L1138-L1155) · [article-render.ts 1202–1205](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-render.ts#L1202-L1205) · [article-render.ts 1230–1243](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-render.ts#L1230-L1243) · [article-render.ts 1251–1258](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-render.ts#L1251-L1258) · [finish.ts 148–152](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/job-handlers/finish.ts#L148-L152)

**Pedicule** · The description is required and passed as supplied. The new section uses draft creation date and rounds introduction and paragraph words upward at 220 words per minute. [writing.ts 42–49](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/writing.ts#L42-L49) · [draft.tsx 262–284](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/draft.tsx#L262-L284) · [design.ts 573–595](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/publication/design.ts#L573-L595)

**Acceptance check** · Supply 690 prose words, a 175-character description and a draft created a week before review. Check the displayed date, reading time and truncation independently in both outputs.

**Related tests** · No direct test identified in this review.

### 34.38 Authorship and structured article evidence

**Partial** · Authorship type, date modified, publisher and FAQ consistency are absent from this review and validation contract. A repository may provide its own structured data without an explicit comparison.

**DispatchSEO** · renderDraftForRoute uses a named person when available and otherwise the site organization. buildSchema includes publisher, dates, page identity and optional FAQ text. The review HTML carries structured data. GitHub relies on the native site generator. [finish.ts 95–103](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/job-handlers/finish.ts#L95-L103) · [finish.ts 195–200](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/job-handlers/finish.ts#L195-L200) · [article-render.ts 1034–1074](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-render.ts#L1034-L1074) · [article-render.ts 1080–1082](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-render.ts#L1080-L1082) · [repo-publish.ts 413–418](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/repo-publish.ts#L413-L418)

**Pedicule** · The new article data supplies a creation date and description. The draft metadata view shows the canonical or slug. The page check validates canonical, title and description. [design.ts 573–596](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/publication/design.ts#L573-L596) · [validate.ts 199–231](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/publication/validate.ts#L199-L231) · [draft.tsx 262–285](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/draft.tsx#L262-L285)

**Acceptance check** · Review once with a named author and once with only the organization. Parse the built page’s structured data and compare identity, canonical, dates and answer text with visible content. Avoid adding duplicate schema to an existing template.

**Related tests** · No direct test identified in this review.

### 34.39 Attributing a deployed article to its draft

**Later** · A matching URL alone cannot distinguish an older deployed revision from the reviewed revision. An equivalent identity check can avoid adding third-party credit or modifying plain-body formats.

**DispatchSEO** · articleSignature adds a hidden sanitized draft identifier to rendered output and compatible repository bodies. Plain-body styles can omit it. marksIn distinguishes identifiers from visible credit and markState distinguishes an unchecked page. [article-signature.ts 24–32](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-signature.ts#L24-L32) · [article-signature.ts 57–69](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-signature.ts#L57-L69) · [article-render.ts 1251–1257](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-render.ts#L1251-L1257) · [repo-publish.ts 574–586](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/repo-publish.ts#L574-L586) · [page-marks.ts 57–75](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/page-marks.ts#L57-L75)

**Pedicule** · The new article schema uses slug and positional section IDs. Build checks verify page metadata, listing and sitemap, without tracing a deployed body back to its revision. [design.ts 573–596](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/publication/design.ts#L573-L596) · [validate.ts 226–251](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/publication/validate.ts#L226-L251)

**Acceptance check** · Serve an older revision at the correct canonical URL. Match the deployed revision against the reviewed artifact and distinguish stale, missing and unchecked states.

**Related tests** · No direct test identified in this review.

### 34.40 Repair of existing repository articles

**Later** · Those repairs do not reconcile a missing cover in an already deployed article or track a separate repair request. Future GitHub lifecycle work needs an independent idempotency check for this operation.

**DispatchSEO** · repairRepoArticle checks an already published Markdown file against neighboring cover conventions. repairedFile adds missing metadata or body images without replacing existing ones. The job follows the repair pull request, refreshes screenshots after merge and stops on closure. [article-repair.ts 41–70](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-repair.ts#L41-L70) · [article-repair.ts 73–80](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-repair.ts#L73-L80) · [article-repair.ts 91–109](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-repair.ts#L91-L109) · [article-repair.ts 27–47](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/job-handlers/article-repair.ts#L27-L47) · [article-repair.ts 79–101](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/job-handlers/article-repair.ts#L79-L101)

**Pedicule** · Pedicule repairs text before review completes and corrects proposed files during the build. The publication path opens setup and content pull requests. [run.ts 72–105](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/publication/run.ts#L72-L105) · [design.ts 445–454](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/publication/design.ts#L445-L454) · [editorial-judge.ts 247–267](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/editorial-judge.ts#L247-L267)

**Acceptance check** · Use one published Markdown post missing its normal cover and a second already complete. Expect one minimal repair request, no duplicate on retry, no recreation after removal and a refreshed preview only after merge.

**Related tests** · No direct test identified in this review.

[Back to all stages](README.md)
