# Stage 33 · Article planning and writing

[All stages](README.md) · [Previous stage](32-evidence-collection.md) · [Next stage](34-editorial-verification-and-review.md) · [Magnify evidence](magnify.md)

How a reviewed outline, source material and the site's own content become a draft, including asynchronous and delegated work.

The comparison uses DispatchSEO `3926fea` and Pedicule `eb02110`. [Status definitions](README.md#status-definitions) describe the evidence required for each result. The checks below are acceptance scenarios.

| ID | Decision | Status |
| --- | --- | --- |
| [33.01](#3301-writer-selection-and-last-eligibility-check) | Writer selection and last eligibility check | Partial |
| [33.02](#3302-independent-article-and-existing-page-formats) | Independent article and existing-page formats | Partial |
| [33.03](#3303-search-coverage-and-measured-depth) | Search coverage and measured depth | Aligned |
| [33.04](#3304-evidence-for-each-section-and-original-contribution) | Evidence for each section and original contribution | Partial |
| [33.05](#3305-planner-retries-and-independent-refusal) | Planner retries and independent refusal | Partial |
| [33.06](#3306-metadata-repair-and-international-urls) | Metadata repair and international URLs | Partial |
| [33.07](#3307-local-and-cross-site-outline-originality) | Local and cross-site outline originality | Partial |
| [33.08](#3308-faq-selection-and-visible-answers) | FAQ selection and visible answers | Partial |
| [33.09](#3309-article-specific-layout-and-prompt-contracts) | Article-specific layout and prompt contracts | Partial |
| [33.10](#3310-prompt-grounding-and-deterministic-replay) | Prompt grounding and deterministic replay | Partial |
| [33.11](#3311-stage-specific-models-and-fallbacks) | Stage-specific models and fallbacks | Different |
| [33.12](#3312-whole-article-agent-submission) | Whole-article agent submission | Partial |
| [33.13](#3313-agent-participation-in-individual-writer-stages) | Agent participation in individual writer stages | Missing |
| [33.14](#3314-discounted-batch-execution) | Discounted batch execution | Partial |
| [33.15](#3315-run-accounting-and-interruption) | Run accounting and interruption | Partial |
| [33.16](#3316-visible-citations-and-internal-links) | Visible citations and internal links | Partial |
| [33.17](#3317-closing-product-link) | Closing product link | Different |
| [33.18](#3318-article-cover-generation-and-fallback) | Article cover generation and fallback | Missing |
| [33.19](#3319-in-article-figures-and-data-labels) | In-article figures and data labels | Missing |

### 33.01 Writer selection and last eligibility check

**Partial** · Pedicule uses saved discovery decisions and current filters. There is no equivalent writer-time semantic classification of each picked suggestion with the same skip-and-repick behavior.

**DispatchSEO** · pick accepts a specific idea or keyword, otherwise spaces approved suggestions and excludes concurrent runs. classifyKeyword reviews fit, intent and overlap with existing pages. An automatic pick may try three replacements after a refusal. [stages.ts 290–344](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L290-L344) · [stages.ts 360–407](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L360-L407) · [research.ts 771–829](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/research.ts#L771-L829)

**Pedicule** · selectTask chooses accepted create, refresh or improve briefs with live research, excludes running and uncertain jobs and applies currentBriefFilter plus prioritization in managed mode. Agents can address a brief by ID. [writing.ts 62–116](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/writing.ts#L62-L116) · [writing.ts 213–242](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/writing.ts#L213-L242)

**Acceptance check** · Add a newly published near-duplicate for the leading candidate, then race two writers. Verify one owner per candidate, an explicit reason for the skipped one and selection of the next eligible topic.

**Related tests** · [content.test.ts 267–321](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/content.test.ts#L267-L321) · [opportunities.spec.ts 809–856](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L809-L856)

### 33.02 Independent article and existing-page formats

**Partial** · The five choices are represented. No equivalent project-level exclusion list flows into format selection, and historical plans are rejected without automatic conversion.

**DispatchSEO** · plan selects from tutorial, comparison, reference, data study and opinion, respecting disabled archetypes. archetypeContract gives each a distinct output shape. [stages.ts 765–771](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L765-L771) · [stages.ts 891–900](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L891-L900) · [stages.ts 1279–1294](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1279-L1294)

**Pedicule** · planProposal separates five article formats from Page improvement. An edit must target a unique literal passage, and a new article cannot select a passage. planArticle rejects a saved creation labeled as a page improvement. [research-plan.ts 20–58](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/research-plan.ts#L20-L58) · [research-plan.ts 93–127](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/research-plan.ts#L93-L127) · [research-plan.ts 305–323](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/research-plan.ts#L305-L323) · [article-plan.ts 19–28](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/article-plan.ts#L19-L28)

**Acceptance check** · Feed both actions the same page text, then replay an older create plan labeled Page improvement. Verify a fresh new-article plan, or a clear explanation that replanning is required.

**Related tests** · [research-evidence.test.ts 457–512](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-evidence.test.ts#L457-L512) · [research-evidence.test.ts 610–657](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-evidence.test.ts#L610-L657)

### 33.03 Search coverage and measured depth

**Aligned** · This matches the formulas for identical inputs. Search source selection and language segmentation can change the input set.

**DispatchSEO** · coverageMap counts distinct URLs. pageOneCovers needs two mentions from three or more sources and one otherwise. targetWords uses the upper middle above 150 words, multiplied by 1.1 and clamped to 700–1,800, default 1,200. [research.ts 314–329](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/research.ts#L314-L329) · [evidence.ts 545–549](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/evidence.ts#L545-L549) · [stages.ts 739–746](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L739-L746)

**Pedicule** · sharedTopics applies the same page-count floor and competitiveDepth implements the same word calculation on supported coverage. The plan input also stores a descriptive median. [research-comparison.ts 42–68](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/research-comparison.ts#L42-L68) · [research-plan.ts 217–226](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/research-plan.ts#L217-L226) · [research-plan.ts 291–296](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/research-plan.ts#L291-L296)

**Acceptance check** · Replay identical supported headings and word counts with zero, two and three sources, including one at 150 words. Compare common subjects, upper middle selection, bounds and default independently.

**Related tests** · [research-evidence.test.ts 365–390](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-evidence.test.ts#L365-L390) · [research-evidence.test.ts 755–789](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-evidence.test.ts#L755-L789) · [research-evidence.test.ts 824–882](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-evidence.test.ts#L824-L882)

### 33.04 Evidence for each section and original contribution

**Partial** · Pedicule requires fact IDs for supporting pages and applies additional source diversity rules. A reference plan citing a site page by ID alone can fail, and a planned contribution can still be lost during writing.

**DispatchSEO** · plan validates contribution type and backing by fact or site page IDs. Every section needs a valid reference. A separate judgment tests real added value where coverage exists. [stages.ts 749–758](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L749-L758) · [stages.ts 891–900](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L891-L900) · [stages.ts 906–934](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L906-L934)

**Pedicule** · planIssues requires citations in the assigned contribution section, two pages, first-party site data for applicable claims and a customer measurement for original studies. review_plan evaluates the supplied evidence. [research-plan.ts 155–214](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/research-plan.ts#L155-L214) · [research-plan.ts 366–393](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/research-plan.ts#L366-L393) · [article-plan.ts 29–47](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/article-plan.ts#L29-L47)

**Acceptance check** · Use a two-page comparison, then remove the contribution section’s supporting IDs. Separately propose an original study backed only by competitors. Confirm both unsupported variants are rejected with actionable feedback.

**Related tests** · [research-evidence.test.ts 467–525](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-evidence.test.ts#L467-L525) · [article-provider.test.ts 344–391](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/article-provider.test.ts#L344-L391)

### 33.05 Planner retries and independent refusal

**Partial** · Boolean checks replace the reference’s 0.4 intent and gain and 0.6 template thresholds. A repeated non-gain issue also blocks writing here, even when DispatchSEO would carry it into verification.

**DispatchSEO** · plan checkpoints paid answers, obtains an independent judgment, retries once with feedback and parks unsupported gain. After the second attempt other issues can travel into the write step. The skip path uses 0.7 confidence. [stages.ts 826–862](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L826-L862) · [stages.ts 906–935](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L906-L935) · [stages.ts 993–1008](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L993-L1008)

**Pedicule** · developPlan makes up to two attempts with independent Boolean judgments and a 0.7 cannotImprove cutoff. Any remaining problem blocks the plan. resumePlan can retry against still-valid evidence. [research-plan.ts 320–355](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/research-plan.ts#L320-L355) · [research-plan.ts 363–408](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/research-plan.ts#L363-L408) · [brief-research.ts 229–272](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/brief-research.ts#L229-L272) · [brief-research.ts 279–297](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/brief-research.ts#L279-L297)

**Acceptance check** · Run an inadequate first plan followed by a useful one with a residual heading warning. Check the second decision, retained feedback, paid-call reuse and whether writing starts.

**Related tests** · [research-evidence.test.ts 467–524](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-evidence.test.ts#L467-L524)

### 33.06 Metadata repair and international URLs

**Partial** · Localized slugs can become empty or lose meaningful characters. An older route outside the recent comparison set can survive until a later collision check.

**DispatchSEO** · The planner reruns the outline validator after repairing keyword placement, title, description and slug. It checks up to 1,000 site pages and 1,000 drafts for collisions. slugify supports Unicode. [stages.ts 945–972](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L945-L972) · [stages.ts 1012–1038](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1012-L1038) · [stages.ts 2665–2681](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2665-L2681) · [evidence.ts 552–570](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/evidence.ts#L552-L570)

**Pedicule** · repairMetadata trims to 62 and 158 characters and adds the year on collision. The URL is ASCII-only. Candidate slugs come from recent project revisions and saved guide examples. [research-comparison.ts 117–175](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/research-comparison.ts#L117-L175) · [0057_research_corpus.sql 31–37](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0057_research_corpus.sql#L31-L37) · [writing.ts 42–52](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/writing.ts#L42-L52)

**Acceptance check** · Plan a wholly Japanese title and a second title whose normalized slug exists only on an older page. Compare URL, title, description and collision result before writing.

**Related tests** · [research-evidence.test.ts 467–521](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-evidence.test.ts#L467-L521)

### 33.07 Local and cross-site outline originality

**Partial** · The comparison set, candidate statuses and order of filtering differ. Hashed evidence protects neighboring projects, but similarity outside the eight-row window is missed.

**DispatchSEO** · The planner compares outlines with recent project drafts and other sites for the same keyword and market over 183 days. crossSiteCorpus fetches up to 20 before market filtering. [stages.ts 976–990](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L976-L990) · [stages.ts 2696–2734](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2696-L2734)

**Pedicule** · The lease-bound research context supplies up to 20 current-project guide revisions and eight matching other-project comparisons. distinctOutline checks hashed titles and headings using the current lease. [0057_research_corpus.sql 31–68](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0057_research_corpus.sql#L31-L68) · [research-comparison.ts 178–233](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/research-comparison.ts#L178-L233)

**Acceptance check** · Prepare nine same-market guides with the matching outline only in the oldest entry. Check duplicate detection separately from the requirement that no other project’s raw text reaches the model.

**Related tests** · [research-evidence.test.ts 824–882](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/research-evidence.test.ts#L824-L882)

### 33.08 FAQ selection and visible answers

**Partial** · A paraphrased search question is lost. No structured FAQ answers flow into visible article content for the native template or its schema generator.

**DispatchSEO** · Planning admits up to five similar People Also Ask questions at Jaccard ≥0.5, or three sufficiently long questions without that input. The finisher derives FAQPage answer text from visible answers. GitHub receives Markdown questions and uses the site’s schema generator. [stages.ts 884–888](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L884-L888) · [evidence.ts 645–683](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/evidence.ts#L645-L683) · [stages.ts 2546–2567](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2546-L2567) · [repo-publish.ts 413–418](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/repo-publish.ts#L413-L418) · [article-render.ts 1060–1082](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-render.ts#L1060-L1082)

**Pedicule** · Planning requires exact question text if present and otherwise takes three. The final article data has a title, description, slug, introduction and ordinary sections. [research-plan.ts 354–362](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/research-plan.ts#L354-L362) · [article-request.ts 45–70](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/article-request.ts#L45-L70) · [writing.ts 42–68](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/writing.ts#L42-L68)

**Acceptance check** · Supply a paraphrase sharing over half its terms with a known question and write an answer with a citation. Inspect retained questions, rendered answer, link and schema for consistency.

**Related tests** · No direct test identified in this review.

### 33.09 Article-specific layout and prompt contracts

**Partial** · A format label does not enable native table rows, numbered instructions or a separate summary. Identical instructions can conflict with the planned comparison or tutorial.

**DispatchSEO** · layoutFor selects the short summary and FAQ reproducibly from the run ID, respects disabled blocks and asks for tables in comparisons, references and data studies. The tutorial contract requires prerequisites, numbered steps and expected results. [stages.ts 260–277](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L260-L277) · [stages.ts 1081–1118](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1081-L1118) · [stages.ts 1279–1295](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1279-L1295)

**Pedicule** · prepareArticle instructs all formats to use plain sections, unnumbered steps and the reviewed headings. The structured output allows up to eight sections with one to five paragraphs each. [article-request.ts 15–25](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/article-request.ts#L15-L25) · [article-request.ts 45–70](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/article-request.ts#L45-L70) · [writing.ts 42–69](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/writing.ts#L42-L69)

**Acceptance check** · Write a tutorial and a comparison from the same evidence. Inspect actual numbered steps and expected outcomes, table cells and user-specific verdicts, then repeat a run to test layout stability.

**Related tests** · [article-provider.test.ts 344–390](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/article-provider.test.ts#L344-L390)

### 33.10 Prompt grounding and deterministic replay

**Partial** · Compact requests preserve assigned evidence. They lack equivalent shared prompt sections and the same raw draft replay path if model output is received immediately before a worker interruption.

**DispatchSEO** · Research and customer context form a reusable prefix. The planner and writer retain raw model answers for retries and send format, length, angle, voice and evidence instructions. [evidence.ts 439–485](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/evidence.ts#L439-L485) · [stages.ts 772–786](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L772-L786) · [stages.ts 1081–1118](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1081-L1118) · [models.ts 471–508](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/models.ts#L471-L508)

**Pedicule** · prepareArticle checks the current plan against the saved brief, rejects absent assigned facts, includes recent guide examples and reduces input to selected facts under the writing limit. [article-request.ts 72–100](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/article-request.ts#L72-L100) · [article-request.ts 103–156](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/article-request.ts#L103-L156) · [article-request.ts 157–199](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/article-request.ts#L157-L199)

**Acceptance check** · Use large multilingual quotations with assigned facts near the end, interrupt after receipt and inspect the resumed request, remaining fact IDs, provider usage and number of regenerated drafts.

**Related tests** · [article-provider.test.ts 171–264](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/article-provider.test.ts#L171-L264)

### 33.11 Stage-specific models and fallbacks

**Different** · User-supplied keys and independent routes are intentional. Equivalent scores, cost and fallback behavior across different models are unverified.

**DispatchSEO** · slotSpecs uses Jev then Haiku for judging, defaults extraction to Haiku and planning, writing and patching to Sonnet, with Opus as a writing fallback. Illustration has a separate slot. [models.ts 141–165](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/models.ts#L141-L165) · [models.ts 252–287](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/models.ts#L252-L287) · [models.ts 796–829](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/models.ts#L796-L829)

**Pedicule** · The project selects role-specific provider routes. The worker verifies connection ID, version, supplier and model before unlocking a fallback. Writing has no separate illustration role. [automation.ts 1–29](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/automation.ts#L1-L29) · [automation.ts 76–98](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/automation.ts#L76-L98) · [writing-runner.ts 66–82](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/writing-runner.ts#L66-L82) · [article-provider.ts 145–175](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/article-provider.ts#L145-L175)

**Acceptance check** · Assign separate extraction, judgment, writing and repair routes. Revoke the writing fallback, reject the primary call and verify that only an authorized route can run and that the failed attempt is visible.

**Related tests** · [content.test.ts 404–424](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/content.test.ts#L404-L424)

### 33.12 Whole-article agent submission

**Partial** · The client receives a saved revision before editorial verification. The response does not provide the same synchronous fix-and-resubmit report.

**DispatchSEO** · submit_article accepts a complete document, validates it and returns blocking fixes or the accepted draft outcome. [route.ts 1094–1134](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L1094-L1134) · [route.ts 1472–1524](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L1472-L1524)

**Pedicule** · get_writing_task and submit_article_draft use an owner-enabled writing grant, current research timestamp and base revision. Resubmitting identical content is idempotent. Review follows asynchronously. [agent-operations.ts 425–450](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/agent-operations.ts#L425-L450) · [writing.ts 382–438](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/writing.ts#L382-L438) · [writing.ts 71–76](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/writing.ts#L71-L76)

**Acceptance check** · Submit the same agent request twice, alter its body without advancing the base revision and then submit an unsupported claim. Expect one saved original, a stale-revision rejection and a traceable editorial outcome.

**Related tests** · [opportunities.spec.ts 809–871](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L809-L871)

### 33.13 Agent participation in individual writer stages

**Missing** · There is no equivalent queue for a connected client to complete individual extraction, planning, writing and patch tasks, or resume the same writer run when those tasks settle.

**DispatchSEO** · get_writer_tasks and submit_writer_task expose pending generation tasks. The writer can park, validate answers, reject malformed JSON and resume by a deterministic task key. [route.ts 5440–5493](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L5440-L5493) · [models.ts 361–387](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/models.ts#L361-L387) · [models.ts 424–461](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/models.ts#L424-L461) · [agent-tasks.ts 83–126](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/agent-tasks.ts#L83-L126) · [agent-tasks.ts 212–260](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/agent-tasks.ts#L212-L260)

**Pedicule** · The agent receives an assembled brief and submits a whole article revision. Managed writing calls a provider directly or starts a batch. [agent-operations.ts 425–450](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/agent-operations.ts#L425-L450) · [writing.ts 382–438](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/writing.ts#L382-L438) · [writing.ts 14–46](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/writing.ts#L14-L46)

**Acceptance check** · Use a client with drafting permission to request only the next extraction task, submit invalid JSON twice, reconnect and inspect the pending task and resumed stage. Whole-draft submission alone does not exercise this case.

**Related tests** · [opportunities.spec.ts 809–871](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L809-L871)

### 33.14 Discounted batch execution

**Partial** · The provider choice is deliberate. Deferred execution is limited to draft generation, without the same per-stage batch task and expiry behavior.

**DispatchSEO** · Anthropic batch generation can suspend individual model calls in a run. Settled tasks resume the writer, with distinct stale windows for agent and batch work. [models.ts 261–266](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/models.ts#L261-L266) · [models.ts 550–595](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/models.ts#L550-L595) · [models.ts 677–737](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/models.ts#L677-L737) · [agent-tasks.ts 297–332](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/agent-tasks.ts#L297-L332)

**Pedicule** · Pedicule uploads an OpenAI Responses batch for drafting, durably registers its ID, polls for a matching line and records the final result. [article-provider.ts 176–211](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/article-provider.ts#L176-L211) · [article-provider.ts 240–283](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/article-provider.ts#L240-L283) · [writing.ts 14–24](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/writing.ts#L14-L24) · [writing.ts 58–74](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/writing.ts#L58-L74) · [writing-runner.ts 83–105](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/writing-runner.ts#L83-L105)

**Acceptance check** · Submit a batch, restart after registration and check one provider batch and one revision. Repeat after cancellation or expiration and inspect cost, retry eligibility and stuck work.

**Related tests** · [content.test.ts 331–397](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/content.test.ts#L331-L397) · [article-provider.test.ts 265–319](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/article-provider.test.ts#L265-L319)

### 33.15 Run accounting and interruption

**Partial** · The isolated receipts do not expose a single writer run with the same cumulative spend and retry accounting. Account plan limits are excluded from the BYOK requirement.

**DispatchSEO** · Writer runs retain stage outputs and draft identity. Failed generation candidates contribute to run cost. Separate bounds limit starts, paid patch attempts and per-run spend. [runs.ts 21–54](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/runs.ts#L21-L54) · [runs.ts 297–373](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/runs.ts#L297-L373) · [models.ts 269–312](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/models.ts#L269-L312) · [stages.ts 124–151](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L124-L151)

**Pedicule** · Research, writing and editorial work have separate jobs. Writing records receipts, preserves confirmed charges on malformed content and distinguishes rejected from uncertain requests. [content-workflows.ts 43–100](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/content-workflows.ts#L43-L100) · [writing.ts 37–74](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/writing.ts#L37-L74) · [writing-runner.ts 83–105](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/writing-runner.ts#L83-L105) · [article-provider.ts 43–113](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/article-provider.ts#L43-L113)

**Acceptance check** · Terminate the worker between a paid generation and its database commit. Trace research, writing and editorial receipts to one brief, verify no duplicate provider request and identify any unresolved cost.

**Related tests** · [content-workflows.test.ts 52–101](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/content-workflows.test.ts#L52-L101) · [article-provider.test.ts 265–319](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/article-provider.test.ts#L265-L319)

### 33.16 Visible citations and internal links

**Partial** · The new-section object drops the per-section IDs and quoted sources. A correct dashboard reference can disappear from the public article or lose its location.

**DispatchSEO** · postProcessDraft restricts destinations to known evidence and site pages. handoff converts source and site markers into visible links, including FAQ answers. [evidence.ts 587–635](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/evidence.ts#L587-L635) · [evidence.ts 966–992](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/evidence.ts#L966-L992) · [stages.ts 1312–1324](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1312-L1324) · [stages.ts 2546–2567](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2546-L2567)

**Pedicule** · Sections carry factIds and linkIds, the dashboard displays references and internal links beneath each section, and the new-section publication object passes text and a links array. [writing.ts 42–69](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/writing.ts#L42-L69) · [article-plan.ts 148–193](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/article-plan.ts#L148-L193) · [draft.tsx 217–262](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/draft.tsx#L217-L262) · [design.ts 565–596](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/publication/design.ts#L565-L596)

**Acceptance check** · Create two sections with different external and internal references. Follow each link from the built article, verify the source and section association, and search for raw markers in visible text.

**Related tests** · [opportunities.spec.ts 875–905](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L875-L905)

### 33.17 Closing product link

**Different** · A sidebar placement follows native design but cannot guarantee a visible end-of-article action on mobile or deduplication with existing prose.

**DispatchSEO** · closingCta suppresses a closing link when disabled, excluded by site style or already linked. Otherwise it adds a linked brand and short site description. [stages.ts 2520–2543](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2520-L2543) · [stages.ts 2561–2568](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L2561-L2568)

**Pedicule** · The native template prompt requests a product link in the sidebar. Desktop validation checks its destination and mobile layout separately. [design.ts 601–626](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/publication/design.ts#L601-L626) · [validate.ts 301–330](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/publication/validate.ts#L301-L330)

**Acceptance check** · Compare an article with a homepage link against one without it on desktop and mobile. Inspect duplicate links, destination and reader-visible placement.

**Related tests** · No direct test identified in this review.

### 33.18 Article cover generation and fallback

**Missing** · Existing repository imagery or a desktop preview does not supply a new article-specific cover with a reproducible fallback.

**DispatchSEO** · write starts an illustration alongside writing. pickHue avoids recent colors when possible. sanitizeCoverSvg rebuilds the subject and normalizes its 1,600 × 900 canvas. renderCoverPng applies the site palette and renders a title card when the subject fails. [stages.ts 1092–1130](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1092-L1130) · [stages.ts 1166–1219](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1166-L1219) · [stages.ts 1255–1276](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1255-L1276) · [cover-art.ts 68–73](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/cover-art.ts#L68-L73) · [cover-art.ts 164–176](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/cover-art.ts#L164-L176) · [cover-art.ts 428–456](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/cover-art.ts#L428-L456)

**Pedicule** · The writer and native collection payload store text, sections and links. Neither defines a generated article cover, style choice or fallback image. [writing.ts 42–69](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/writing.ts#L42-L69) · [writing.ts 153–167](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/writing.ts#L153-L167) · [design.ts 565–596](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/publication/design.ts#L565-L596)

**Acceptance check** · Write two articles for the same site. Inspect cover selection, asset storage and fallback after an unavailable illustrator. Record where the selected cover is visible.

**Related tests** · No direct test identified in this review.

### 33.19 In-article figures and data labels

**Missing** · Articles with a diagram or comparison chart cannot preserve this part of a configured reference style.

**DispatchSEO** · For sites configured for illustrations, drawFigures generates section-specific visuals. parseFigures and keptFigures check SVG safety, headings and numeric content before retention. [stages.ts 1228–1247](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L1228-L1247) · [article-figures.ts 80–130](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-figures.ts#L80-L130) · [article-figures.ts 140–177](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/article-figures.ts#L140-L177)

**Pedicule** · There is no figure response, alt text, per-section placement or evidence-to-label validation in the writing schema. [writing.ts 42–69](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/writing.ts#L42-L69) · [article-request.ts 45–70](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/article-request.ts#L45-L70)

**Acceptance check** · Use a configured figure style, one valid heading, an invented numeric label and a removed heading. Only the supported illustration mapped to a surviving section should remain.

**Related tests** · No direct test identified in this review.

[Back to all stages](README.md)
