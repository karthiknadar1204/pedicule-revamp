# Stage 31 · Content queue and briefs

[All stages](README.md) · [Previous stage](30-opportunity-discovery-and-clustering.md) · [Next stage](32-evidence-collection.md) · [Magnify evidence](magnify.md)

How an idea is retained, ordered, paused, restored and handed to a writer or an external agent.

The comparison uses DispatchSEO `3926fea` and Pedicule `eb02110`. [Status definitions](README.md#status-definitions) describe the evidence required for each result. The checks below are acceptance scenarios.

| ID | Decision | Status |
| --- | --- | --- |
| [31.01](#3101-automatic-selection-and-tracked-work) | Automatic selection and tracked work | Different |
| [31.02](#3102-optional-owner-topic-submission) | Optional owner topic submission | Missing |
| [31.03](#3103-unmeasured-owner-suggestions) | Unmeasured owner suggestions | Missing |
| [31.04](#3104-agent-created-suggestions-and-approval-rights) | Agent-created suggestions and approval rights | Missing |
| [31.05](#3105-reserve-promotion-and-replenishment) | Reserve promotion and replenishment | Different |
| [31.06](#3106-demand-score-on-ordinary-queued-terms) | Demand score on ordinary queued terms | Aligned |
| [31.07](#3107-reorder-and-front-placement) | Reorder and front placement | Partial |
| [31.08](#3108-displayed-order-and-the-next-eligible-assignment) | Displayed order and the next eligible assignment | Partial |
| [31.09](#3109-last-check-before-taking-an-idea) | Last check before taking an idea | Partial |
| [31.10](#3110-park-restore-and-dismiss) | Park, restore and dismiss | Partial |
| [31.11](#3111-stop-automation-and-retain-access) | Stop automation and retain access | Different |
| [31.12](#3112-projected-publishing-dates-and-demand-on-cards) | Projected publishing dates and demand on cards | Missing |
| [31.13](#3113-current-build-context-versus-archived-brief) | Current build context versus archived brief | Partial |
| [31.14](#3114-brief-outline-versus-reviewed-writing-plan) | Brief outline versus reviewed writing plan | Different |
| [31.15](#3115-prompt-evidence-and-citation-completeness) | Prompt evidence and citation completeness | Partial |
| [31.16](#3116-accountability-and-outcome-measurement) | Accountability and outcome measurement | Different |
| [31.17](#3117-recent-guide-selection-and-structure) | Recent guide selection and structure | Partial |
| [31.18](#3118-internal-link-candidates-and-user-preference) | Internal link candidates and user preference | Partial |
| [31.19](#3119-site-level-search-console-statistics) | Site-level Search Console statistics | Missing |
| [31.20](#3120-empty-degraded-and-expired-inputs) | Empty, degraded and expired inputs | Partial |
| [31.21](#3121-brief-export-and-scoped-access) | Brief export and scoped access | Different |
| [31.22](#3122-suggestion-completion-and-pull-request-trace) | Suggestion completion and pull request trace | Later |
| [31.23](#3123-recovery-when-a-repository-agent-queue-is-empty) | Recovery when a repository agent queue is empty | Different |
| [31.24](#3124-quiet-weekdays-in-queue-scheduling) | Quiet weekdays in queue scheduling | Missing |
| [31.25](#3125-agent-build-pacing-from-prior-publications) | Agent build pacing from prior publications | Partial |
| [31.26](#3126-next-article-across-projects) | Next article across projects | Missing |

### 31.01 Automatic selection and tracked work

**Different** · A saved visibility insight and a content action can describe the same issue under distinct IDs. The content action keeps supporting data but carries no direct pointer to the original insight.

**DispatchSEO** · Autopilot writes a guide suggestion with a keyword, rationale, source, metrics or Google evidence and rank. Visible ideas are approved. Overflow stays pending. [research.ts 1040–1073](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L1040-L1073) · [research.ts 1585–1609](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L1585-L1609)

**Pedicule** · fill creates a new proposal keyed to the brief, an automatically accepted action and the brief. It saves overflow in the connection backlog. [replenish-content.ts 166–205](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/replenish-content.ts#L166-L205) · [replenish-content.ts 224–243](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/replenish-content.ts#L224-L243) · [content-action.ts 96–123](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-action.ts#L96-L123) · [content-action.ts 136–155](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-action.ts#L136-L155) · [idea-inventory.ts 340–364](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-inventory.ts#L340-L364)

**Acceptance check** · Start with a missed buyer question and a matching page. Run two concurrent refills and verify one new brief, one linked action and retrievable answer IDs. Compare the original insight ID with the proposal ID.

**Related tests** · [content.test.ts 827–836](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/content.test.ts#L827-L836) · [content.test.ts 905–952](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/content.test.ts#L905-L952) · [opportunities.spec.ts 565–573](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L565-L573)

### 31.02 Optional owner topic submission

**Missing** · Optional steering is absent. Automatic selection can remain the default without requiring owners to supply keywords.

**DispatchSEO** · suggestTopic checks owner input against blocked, parked, existing and similar topics before paying for a fit judgment. It records off-topic rejections. Dashboard and MCP share the check. [controls.ts 197–216](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/controls.ts#L197-L216) · [controls.ts 222–246](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/controls.ts#L222-L246) · [controls.ts 258–283](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/controls.ts#L258-L283) · [route.ts 5764–5779](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L5764-L5779) · [autopilot-actions.ts 174–183](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/autopilot-actions.ts#L174-L183)

**Pedicule** · The queue accepts existing IDs and automation changes. The agent can read briefs and request a writing task. Neither route accepts a free-form topic. [content-queue.ts 95–102](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/content-queue.ts#L95-L102) · [workspace-routes.ts 311–330](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/workspace-routes.ts#L311-L330) · [agent-operations.ts 415–435](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/agent-operations.ts#L415-L435)

**Acceptance check** · Submit a duplicate, an unrelated phrase and a relevant new phrase through the optional dashboard and agent paths. Expect a free duplicate explanation, a recorded rejection and one approved suggestion respectively.

**Related tests** · No direct test identified in this review.

### 31.03 Unmeasured owner suggestions

**Missing** · A customer cannot explicitly request a credible low-data subject independently of the automated thresholds.

**DispatchSEO** · After fit approval, measureTopic tries overview and fills missing difficulty when volume exists. An unmeasurable owner topic stays approved with unknown metrics and precedes unpositioned research ideas. [controls.ts 286–313](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/controls.ts#L286-L313) · [controls.ts 320–336](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/controls.ts#L320-L336) · [idea-order.ts 61–73](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/idea-order.ts#L61-L73)

**Pedicule** · No owner-origin queue lane or measure-on-request action exists. Automatic selection uses a demand check and manual ordering can move existing work. [replenish-content.ts 102–109](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/replenish-content.ts#L102-L109) · [idea-queue.ts 85–93](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-queue.ts#L85-L93) · [content-queue.ts 95–102](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/content-queue.ts#L95-L102)

**Acceptance check** · Use a relevant owner suggestion absent from keyword data. Verify that volume stays unknown and the item follows pinned items but precedes higher-volume research.

**Related tests** · No direct test identified in this review.

### 31.04 Agent-created suggestions and approval rights

**Missing** · An external agent cannot propose a new item with a specified rationale or read back an existing duplicate through this interface. Hosted automatic intake remains separate.

**DispatchSEO** · propose_suggestion deduplicates active ideas, enforces a pending limit and accepts type, rationale, metrics and source. Only manual origin plus approved can bypass pending in this route. [route.ts 473–499](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L473-L499) · [route.ts 541–578](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L541-L578) · [route.ts 593–619](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L593-L619)

**Pedicule** · Agent reads and draft submissions target existing briefs. Queue mutations require workspace access and cannot insert a suggestion or edit its rationale. [agent-operations.ts 414–442](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/agent-operations.ts#L414-L442) · [content-queue.ts 95–102](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/content-queue.ts#L95-L102)

**Acceptance check** · Submit a research-origin suggestion with approved true twice. Expect pending once and an existing-item reference on replay. Verify a read-only token cannot submit it.

**Related tests** · [brief-export.ts 104–120](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/brief-export.ts#L104-L120)

### 31.05 Reserve promotion and replenishment

**Different** · Pending ideas have no durable brief ID until admitted. A stale or newly covered reserve entry may be dropped at promotion.

**DispatchSEO** · promoteBacklog fills a shortage from pending autopilot guides, oldest first with within-run rank as tie breaker. The same suggestion ID is promoted. [research.ts 222–248](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L222-L248)

**Pedicule** · Capacity counts queued through planned work. Saved ideas are filtered by launch and country and checked against current coverage before generating a new brief. A separate refill pass skips active research phases and advances its due time by 20 hours. [idea-inventory.ts 43–76](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-inventory.ts#L43-L76) · [idea-inventory.ts 193–215](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-inventory.ts#L193-L215) · [idea-queue.ts 34–43](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-queue.ts#L34-L43) · [replenish-content.ts 190–205](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/replenish-content.ts#L190-L205) · [replenish-content.ts 257–274](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/replenish-content.ts#L257-L274)

**Acceptance check** · Start at one article per week with eight qualifying ideas. Expect six visible and two saved. Pause one and block another before drafting. Refill twice and check six queued plus the paused and blocked records with eight unique IDs.

**Related tests** · [content.test.ts 836–849](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/content.test.ts#L836-L849) · [content.test.ts 858–889](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/content.test.ts#L858-L889)

### 31.06 Demand score on ordinary queued terms

**Aligned** · Check ordering end to end with validated metrics. The displayed opportunity points are a separate number.

**DispatchSEO** · ideaScore ranks positive volume divided by one plus difficulty divided by 20. Unknown difficulty counts as 50. Missing volume scores zero. [idea-order.ts 18–24](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/idea-order.ts#L18-L24) · [idea-order.ts 45–49](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/idea-order.ts#L45-L49) · [idea-order.ts 71–73](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/idea-order.ts#L71-L73)

**Pedicule** · demandScore and compareIdeas use the same formula for valid values. Managed list priority uses the primary keyword after explicit positions. [idea-rules.ts 158–160](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-rules.ts#L158-L160) · [idea-queue.ts 85–93](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-queue.ts#L85-L93) · [content-queue.ts 54–61](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-queue.ts#L54-L61)

**Acceptance check** · Use unpinned topics with volume and difficulty of 590 and 0, 720 and 9, 350 and unknown, then unknown volume. Expect that order by demand.

**Related tests** · [opportunity-planner.test.ts 777–784](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L777-L784) · [opportunity-planner.test.ts 914–927](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L914-L927) · [opportunity-planner.test.ts 882–887](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L882-L887)

### 31.07 Reorder and front placement

**Partial** · No direct front placement, separate group order or batch agent reorder exists. One swap also fixes the positions of untouched selected rows ahead of later high-demand ideas.

**DispatchSEO** · placeAtFront sets an earlier position. writeQueueOrder validates a group of approved IDs, rejects repeats and appends omitted items in prior order. MCP exposes the batch operation. [queue.ts 13–33](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/queue.ts#L13-L33) · [queue.ts 41–74](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/queue.ts#L41-L74) · [route.ts 844–868](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L844-L868)

**Pedicule** · Up and down swap adjacent selected rows, mark every selected row manually ordered and increment both affected action revisions. A stale initiating revision fails. [content-queue.ts 80–114](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-queue.ts#L80-L114) · [content-queue.ts 182–195](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-queue.ts#L182-L195) · [content-queue.ts 95–102](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/content-queue.ts#L95-L102) · [queue.tsx 44–104](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/queue.tsx#L44-L104)

**Acceptance check** · Move the fourth of six ideas to the front. Refresh and inspect order, then submit an obsolete revision and enqueue a high-demand seventh idea. Record which untouched positions are fixed.

**Related tests** · [content.test.ts 848–857](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/content.test.ts#L848-L857) · [opportunities.spec.ts 606–612](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L606-L612)

### 31.08 Displayed order and the next eligible assignment

**Partial** · Recent runs outside that brief sample or a prior launch do not count. A selected row with priority one may be ineligible. Show the next runnable item and its reason separately.

**DispatchSEO** · Hosted queue hides in-flight guide IDs. Writer pick skips busy or excluded IDs, then spacedPick checks up to 50 recent runs over 21 days against up to 80 guide suggestions. It falls back to the first candidate. [queue.ts 130–159](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/queue.ts#L130-L159) · [stages.ts 290–302](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L290-L302) · [stages.ts 325–344](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L325-L344) · [math.ts 994–1018](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/math.ts#L994-L1018)

**Pedicule** · Selected items retain priority while writing or blocked. Managed selection excludes busy work and tests recent writing among up to 80 briefs in the launch. Agent selection uses stored positions without the spacing step. [content-queue.ts 41–61](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-queue.ts#L41-L61) · [idea-queue.ts 102–136](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-queue.ts#L102-L136) · [idea-rules.ts 189–214](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-rules.ts#L189-L214) · [writing.ts 79–108](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/writing.ts#L79-L108)

**Acceptance check** · Use a busy first item, a narrow repeat from yesterday and a distinct third topic. Compare the list, managed task and agent task. Then leave only repetitions and confirm fallback to eligible work.

**Related tests** · [opportunity-planner.test.ts 778–799](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L778-L799) · [content.test.ts 884–888](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/content.test.ts#L884-L888)

### 31.09 Last check before taking an idea

**Partial** · An already approved stale idea may be excluded silently or remain selectable by an agent. A new semantically equivalent title with little word overlap needs a regression case.

**DispatchSEO** · pick rechecks blocked topics and calls classifyKeyword against the current site profile and similar titles. An automatic pick can park and skip up to three refusals before the last attempt. [stages.ts 360–386](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L360-L386)

**Pedicule** · Managed tasks revalidate market, demand, assessment, equivalent page, rank and coverage. The agent task skips currentBriefFilter. There is no separate live classifyKeyword verdict or comparable parking reason here. [replenish-content.ts 90–130](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/replenish-content.ts#L90-L130) · [replenish-content.ts 148–163](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/replenish-content.ts#L148-L163) · [writing.ts 84–108](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/writing.ts#L84-L108)

**Acceptance check** · After briefing, add a differently phrased page serving the same intent and change the market. Compare managed selection and get_writing_task by ID. Expect an explicit exclusion reason and the next viable topic where available.

**Related tests** · No direct test identified in this review.

### 31.10 Park, restore and dismiss

**Partial** · Pause is reversible. Dismiss has no queue undo, and blocked work lacks an equivalent restore-to-score action. A prior manual position can survive a pause.

**DispatchSEO** · Set aside records the reason, clears explicit position and keeps the guide restorable. Restore removes the parking reason and returns it to scoring. [queue.ts 298–322](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/queue.ts#L298-L322) · [queue.ts 329–360](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/queue.ts#L329-L360) · [route.ts 683–689](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L683-L689) · [route.ts 715–724](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L715-L724)

**Pedicule** · Pause and resume modify an action, retaining brief position. Dismiss returns the action and dismisses the proposal. Insufficient research appears as blocked. [content-action.ts 158–202](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-action.ts#L158-L202) · [content-queue.ts 182–196](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-queue.ts#L182-L196) · [content-queue.ts 95–102](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/content-queue.ts#L95-L102) · [queue-progress.ts 3–13](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/queue-progress.ts#L3-L13)

**Acceptance check** · Pause and resume a manually reordered idea, then dismiss a second. Inspect retained positions, reason visibility and available restore operations. Verify deployed actions refuse queue changes.

**Related tests** · [opportunities.spec.ts 614–629](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L614-L629) · [content.test.ts 1069–1105](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/content.test.ts#L1069-L1105)

### 31.11 Stop automation and retain access

**Different** · Queue permission and writer pause have separate meanings in Pedicule. The queue change records the operation and grant without a free-form pause reason.

**DispatchSEO** · pauseWriter records the first pause time and reason on the project. Hosted queue removes projected starts while paused. [pause.ts 167–180](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/pause.ts#L167-L180) · [queue.ts 158–175](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/queue.ts#L158-L175)

**Pedicule** · The queue grant can be revoked or re-enabled by a connections manager. The service checks the launch, schedules a refresh, audits the change and retains brief reads. [content-authorization.ts 6–23](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-authorization.ts#L6-L23) · [content-queue.ts 64–78](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-queue.ts#L64-L78) · [content-queue.ts 153–181](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-queue.ts#L153-L181) · [content-queue.ts 198–210](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-queue.ts#L198-L210)

**Acceptance check** · Revoke during research. Confirm the old worker cannot finish, the saved brief is readable and a stale grant cannot re-enable another launch.

**Related tests** · [content.test.ts 1073–1093](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/content.test.ts#L1073-L1093) · [opportunities.spec.ts 630–658](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L630-L658)

### 31.12 Projected publishing dates and demand on cards

**Missing** · The queue cannot answer when a specific eligible topic will start or show its demand beside its position. Billing quotas are outside scope.

**DispatchSEO** · getHostedQueue projects starts using cadence and the next allowed date, exposes open slots and gives each card volume, difficulty and an estimated start. [queue.ts 161–191](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/queue.ts#L161-L191) · [queue.ts 203–227](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/queue.ts#L203-L227) · [queue-board.tsx 343–369](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/%28dashboard%29/queue/queue-board.tsx#L343-L369)

**Pedicule** · Queue rows carry country, action, points and progress. The writing panel can show a single next available draft slot in UTC. The queue contract has no per-item date, open slots, keyword volume or difficulty. [content-queue.ts 56–94](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/content-queue.ts#L56-L94) · [brief.tsx 372–397](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/brief.tsx#L372-L397) · [queue.tsx 140–171](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/queue.tsx#L140-L171) · [writing.tsx 286–313](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/writing.tsx#L286-L313)

**Acceptance check** · Provide three ready briefs, a future start floor and one pause. Compare expected dates and unfilled slots with the scheduler. Confirm paused items and unmeasured metrics are labeled.

**Related tests** · [opportunities.spec.ts 540–558](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L540-L558)

### 31.13 Current build context versus archived brief

**Partial** · The saved brief cannot answer current queue depth, pacing verdict or next eligible work in a single read. The saved policy grants brief preparation only.

**DispatchSEO** · The MCP get_build_brief call returns the sorted approved guide or update at the head, depth, live pacing and supporting sections. A keyword parameter changes link ranking. [build-brief.ts 80–91](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/build-brief.ts#L80-L91) · [build-brief.ts 118–150](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/build-brief.ts#L118-L150) · [build-brief.ts 162–170](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/build-brief.ts#L162-L170) · [route.ts 945–971](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L945-L971)

**Pedicule** · The project saves a per-ID topic, date window, launch policy, repository SHA and zero preparation cost. Reads join a mutable research sheet. Queue and task are separate operations. [content-queue.ts 23–55](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/content-queue.ts#L23-L55) · [replenish-content.ts 213–241](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/replenish-content.ts#L213-L241) · [content-queue.ts 130–150](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-queue.ts#L130-L150) · [agent-operations.ts 415–435](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/agent-operations.ts#L415-L435)

**Acceptance check** · Open a brief, reorder, pause and reread by ID. Expect unchanged saved topic and SHA, while a live build-context query should reflect the new head and pause.

**Related tests** · [content.test.ts 905–943](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/content.test.ts#L905-L943) · [opportunities.spec.ts 509–528](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L509-L528)

### 31.14 Brief outline versus reviewed writing plan

**Different** · The initial proposed outline may be generic or in the wrong language. Inspect the reviewed plan separately from the original outline when evaluating quality.

**DispatchSEO** · The suggestion stores intent, reasons and metrics. Hosted pick obtains a fresh classification before moving to research. [research.ts 1053–1065](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L1053-L1065) · [stages.ts 370–395](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/writer/stages.ts#L370-L395)

**Pedicule** · The saved brief uses assessment outline when available and otherwise fixed action-specific English instructions. A ready research plan overrides the display. Managed writing requires a plan object and a strategy. [content-brief.ts 10–54](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-brief.ts#L10-L54) · [content-brief.ts 124–160](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-brief.ts#L124-L160) · [brief.tsx 52–70](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/brief.tsx#L52-L70) · [brief.tsx 108–144](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/brief.tsx#L108-L144) · [writing.ts 84–108](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/writing.ts#L84-L108)

**Acceptance check** · Open an unassessed non-English topic before and after research. Compare the proposed and reviewed sections and verify managed work waits for strategy.

**Related tests** · [content.test.ts 918–934](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/content.test.ts#L918-L934) · [opportunities.spec.ts 552–559](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L552-L559)

### 31.15 Prompt evidence and citation completeness

**Partial** · The original Pedicule acceptance goal includes reopening every supporting citation. More than five observations can contribute to a question total without individually accessible links from the exported brief. This requirement comes from Pedicule.

**DispatchSEO** · DispatchSEO saves research rationale and metrics on the suggestion. Its BuildBrief shape has no separate buyer observation or question history. [research.ts 1055–1064](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L1055-L1064) · [build-brief.ts 80–91](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/build-brief.ts#L80-L91)

**Pedicule** · Pedicule enriches the tracked action with question revisions, answer IDs, page evidence and measured search data. Each question carries at most five supporting observation IDs. The evidence tab links those IDs. [opportunity-signals.ts 95–113](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/opportunity-signals.ts#L95-L113) · [content-action.ts 21–45](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-action.ts#L21-L45) · [content-action.ts 63–95](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-action.ts#L63-L95) · [opportunity-evidence.tsx 89–110](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/opportunity-evidence.tsx#L89-L110) · [opportunity-evidence.tsx 268–287](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/opportunity-evidence.tsx#L268-L287)

**Acceptance check** · Use one question with nine eligible answers and distinct citation URLs. Compare all nine contributing IDs with web and MCP links, then reopen after a prompt edit. Check each saved source separately.

**Related tests** · [opportunities.spec.ts 581–601](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L581-L601) · [brief-export.ts 104–113](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/brief-export.ts#L104-L113)

### 31.16 Accountability and outcome measurement

**Different** · Assignment belongs to the related action. A separate reviewer role or mandatory sign-off would be an additional product decision outside the automatic reference flow.

**DispatchSEO** · Suggestion decisions distinguish owner and agent. Neither this update schema nor BuildBrief assigns a separate reviewer. [route.ts 653–670](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L653-L670) · [build-brief.ts 80–91](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/build-brief.ts#L80-L91)

**Pedicule** · Automation assigns the launch owner and saves prompt IDs, destination and 28-day measurement criteria on the tracked action. Its assignee can change. The brief still names the original authorizer. [content-action.ts 136–152](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-action.ts#L136-L152) · [actions.ts 314–337](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/actions.ts#L314-L337) · [content-brief.ts 58–70](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-brief.ts#L58-L70) · [brief.tsx 143–145](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/brief.tsx#L143-L145)

**Acceptance check** · Reassign an action to a second workspace member. Verify the action owner changes, original authorizer stays unchanged and the same before-and-after criteria remain visible.

**Related tests** · [content.test.ts 944–953](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/content.test.ts#L944-L953) · [opportunities.spec.ts 565–578](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L565-L578)

### 31.17 Recent guide selection and structure

**Partial** · Crawl order need not match publication recency. The snapshot can miss newer guides and repeated boilerplate when an article moved, appeared after crawling or shares topic-dependent headings.

**DispatchSEO** · buildBrief fetches the four most recent guide rows in creation order, checks project URLs with an eight-second timeout and extracts an opening and up to eight normalized headings. The response omits cover hue despite the tool description. [build-brief.ts 52–58](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/build-brief.ts#L52-L58) · [build-brief.ts 132–138](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/build-brief.ts#L132-L138) · [build-brief.ts 203–235](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/build-brief.ts#L203-L235) · [build-brief.ts 93–101](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/build-brief.ts#L93-L101)

**Pedicule** · The first four eligible article entries from the supplied crawl provide raw six-word openings and up to eight headings. The draft context takes three guides and three headings each. Planning receives titles. [content-brief.ts 83–107](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-brief.ts#L83-L107) · [article-request.ts 157–160](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/article-request.ts#L157-L160) · [research-plan.ts 248–257](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/research-plan.ts#L248-L257)

**Acceptance check** · Supply six posts in reverse publication order with a shared opening and topic-varying H2 text. Compare selected URLs and normalized structures. Check the outcome if all four fetches fail.

**Related tests** · No direct test identified in this review.

### 31.18 Internal link candidates and user preference

**Partial** · Neither the opt-in flag nor primary keyword and overlap counts survive in the brief. Eligible pages also include non-guides. These candidates do not establish that existing articles receive reciprocal links.

**DispatchSEO** · When project internal linking is enabled, buildBrief ranks up to eight guide records by keyword overlap with title and primary keyword. Zero-overlap records can remain. [build-brief.ts 114–115](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/build-brief.ts#L114-L115) · [build-brief.ts 180–201](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/build-brief.ts#L180-L201)

**Pedicule** · Pedicule ranks non-other crawl pages by topic overlap with headings and title, excludes the destination and zero matches, and gives the writer up to eight link IDs. The brief has no internal-linking preference. [content-brief.ts 73–97](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-brief.ts#L73-L97) · [content-queue.ts 43–52](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/content-queue.ts#L43-L52) · [article-request.ts 137–140](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/article-request.ts#L137-L140) · [brief.tsx 146–155](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/brief.tsx#L146-L155)

**Acceptance check** · Use ten guides and two product pages, including the target page. Toggle internal linking and verify an empty candidate set when disabled and the ranked eligible eight when enabled.

**Related tests** · No direct test identified in this review.

### 31.19 Site-level Search Console statistics

**Missing** · The writer cannot read this citable first-party aggregate from the brief. A query slice and a prospective measurement window represent different populations.

**DispatchSEO** · buildBrief sums the latest 28 site-stat rows and reports the actual row count as window_days. An empty result leaves site_stats null. [build-brief.ts 243–263](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/build-brief.ts#L243-L263)

**Pedicule** · The brief keeps relevant query and page evidence and describes a 28-day outcome comparison. It has no equivalent recent site-wide clicks and impressions section. [content-queue.ts 23–55](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/content-queue.ts#L23-L55) · [content-brief.ts 58–70](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-brief.ts#L58-L70) · [content-action.ts 71–78](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-action.ts#L71-L78) · [opportunity-evidence.tsx 268–279](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/opportunity-evidence.tsx#L268-L279)

**Acceptance check** · Provide ten site-level days, each with 100 impressions and four clicks, plus a narrower page query. Expect a separate ten-day aggregate of 1,000 impressions and 40 clicks without double counting the query.

**Related tests** · [content.test.ts 918–933](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/content.test.ts#L918-L933)

### 31.20 Empty, degraded and expired inputs

**Partial** · An empty corpus and failed collection look alike to the brief consumer. Keep missing optional context distinct from evidence failures that should stop writing.

**DispatchSEO** · Independent queue, pacing and corpus reads settle separately. The result gives explicit fallback advice for unavailable inputs and distinguishes an empty queue from a failed lookup. [build-brief.ts 141–170](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/build-brief.ts#L141-L170) · [build-brief.ts 230–240](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/build-brief.ts#L230-L240) · [build-brief.ts 261–264](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/build-brief.ts#L261-L264)

**Pedicule** · The brief is read by ID. An expired sheet becomes insufficient with a reason while the list marks it expired. A failed load shows a retry message. Missing link or guide lists have no per-section reason. [content-queue.ts 130–150](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-queue.ts#L130-L150) · [queue-progress.ts 3–13](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/queue-progress.ts#L3-L13) · [content-queue.ts 79–94](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/content-queue.ts#L79-L94) · [brief.tsx 234–252](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/brief.tsx#L234-L252)

**Acceptance check** · Compare an empty project, an inaccessible corpus and expired research. Expect distinct reasons and continued access to intact sections. Verify stale evidence blocks managed writing.

**Related tests** · [content.test.ts 1027–1048](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/content.test.ts#L1027-L1048)

### 31.21 Brief export and scoped access

**Different** · Per-ID data export and historical links meet the Pedicule read requirement. MCP does not expose the reference list filters and cannot request a new keyword-specific brief.

**DispatchSEO** · MCP lists project suggestions with status and type filters and reads a fresh build brief for the current project. [route.ts 390–428](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L390-L428) · [route.ts 945–971](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L945-L971)

**Pedicule** · Workspace routes list work and retrieve an individual brief. MCP get_content_queue paginates items and get_content_brief uses the same service as the web drawer. The URL contains the brief ID. [workspace-routes.ts 311–329](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/workspace-routes.ts#L311-L329) · [content-queue.ts 124–150](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-queue.ts#L124-L150) · [agent-operations.ts 414–435](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/agent-operations.ts#L414-L435) · [brief.tsx 257–310](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/brief.tsx#L257-L310) · [brief.tsx 354–365](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/brief.tsx#L354-L365)

**Acceptance check** · Save a brief ID and compare the web payload to read-only MCP for the same research version. Revoke automation, verify the saved brief remains readable, reject draft writes and deny cross-project reads.

**Related tests** · [opportunities.spec.ts 490–518](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L490-L518) · [opportunities.spec.ts 636–663](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/opportunities.spec.ts#L636-L663) · [brief-export.ts 97–120](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/brief-export.ts#L97-L120)

### 31.22 Suggestion completion and pull request trace

**Later** · The queue-to-PR status handoff belongs to the publication lifecycle. Track it separately from research parity and keep draft readiness distinct from a merged or live page.

**DispatchSEO** · update_suggestion accepts a completion state and a result PR URL. An agent reporting done with a URL goes through checkBuildPr before the update. [route.ts 633–646](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L633-L646) · [route.ts 746–777](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/%5Btransport%5D/route.ts#L746-L777)

**Pedicule** · Queue states come from actions, sheets, jobs and article reviews. An agent can submit a draft. The queue mutation and response schemas contain no result pull request URL. [content-queue.ts 56–102](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/content-queue.ts#L56-L102) · [agent-operations.ts 429–443](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/agent-operations.ts#L429-L443) · [queue-progress.ts 3–13](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/queue-progress.ts#L3-L13)

**Acceptance check** · Use an open PR in the connected repository, a PR for another repository and a merged PR. Check project validation, stored result links and separate draft, PR and deployment states.

**Related tests** · No direct test identified in this review.

### 31.23 Recovery when a repository agent queue is empty

**Different** · The matching 20-hour interval applies to different events. A separate GitHub runner is conditional on choosing that execution mode. Hosted automation uses its own refill.

**DispatchSEO** · The hourly refill skips hosted writers. For eligible repository runners, pending, approved and in-progress guides prevent dispatch. An unreadable count, local backend, recent refill or successful research today also suppresses a request. The marker precedes dispatch. [queue-refill.ts 38–63](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/queue-refill.ts#L38-L63) · [queue-refill.ts 89–105](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/queue-refill.ts#L89-L105) · [queue-refill.ts 119–143](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/queue-refill.ts#L119-L143) · [queue-refill.ts 168–202](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/queue-refill.ts#L168-L202) · [route.ts 252–258](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/cron/hourly-gsc/route.ts#L252-L258)

**Pedicule** · The local service claims due launches and replenishes below capacity from known project inputs. It skips active research and sets the next check 20 hours ahead. It does not dispatch repository research when the guide queue is empty. [replenish-content.ts 246–275](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/replenish-content.ts#L246-L275) · [replenish-content.ts 284–293](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/replenish-content.ts#L284-L293) · [idea-inventory.ts 60–78](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/idea-inventory.ts#L60-L78)

**Acceptance check** · Try one pending guide, an empty queue, a repeated check inside 20 hours and a hosted site. Verify the reference dispatches only eligible empty agent queues. Inspect separate Pedicule refill counts and avoid duplicate research.

**Related tests** · [content.test.ts 827–848](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/content.test.ts#L827-L848) · [content.test.ts 858–889](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/content.test.ts#L858-L889)

### 31.24 Quiet weekdays in queue scheduling

**Missing** · A project cannot suppress a weekend or holiday weekday while leaving other eligible days automated.

**DispatchSEO** · Quiet days accept one to six distinct weekdays. The scheduler holds a start if either UTC or the configured time zone is quiet, checks quarter-hour boundaries for release and shifts subsequent queue dates to preserve spacing. [quiet-days.ts 62–90](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/quiet-days.ts#L62-L90) · [quiet-days.ts 103–113](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/quiet-days.ts#L103-L113) · [queue.ts 192–196](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/queue.ts#L192-L196) · [scheduler.ts 177–184](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/scheduler.ts#L177-L184)

**Pedicule** · The weekly target is one to seven. writingWindow observes UTC calendar boundaries, weekly capacity and prior start spacing. There is no project weekday exclusion or local release time. [intelligence.ts 3–11](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/intelligence.ts#L3-L11) · [writing-cadence.ts 74–94](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/writing-cadence.ts#L74-L94) · [writing-cadence.ts 153–178](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/writing-cadence.ts#L153-L178)

**Acceptance check** · Exclude Sunday in America/Los_Angeles. At Monday 00:15 UTC in January, hold until Monday 08:00 UTC. Check spacing for the following item and that all seven excluded weekdays do not create a permanent hold.

**Related tests** · [research-health.test.ts 326–344](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/research-health.test.ts#L326-L344)

### 31.25 Agent build pacing from prior publications

**Partial** · An externally published guide today can occupy the reference slot without affecting the managed start count. The saved brief cannot explain that difference to the agent.

**DispatchSEO** · getPacing reads up to 50 published guide timestamps for the project, counts seven-day shipments and checks the last UTC publication day. Same-day shipments occupy the slot. A query failure returns an explicit permissive fallback. [pacing.ts 44–72](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/pacing.ts#L44-L72) · [pacing.ts 74–88](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/pacing.ts#L74-L88) · [index.ts 197–200](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/instructions/index.ts#L197-L200) · [build-brief.ts 162–170](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/build-brief.ts#L162-L170)

**Pedicule** · Managed reservations use writing-run and revision times. Agent tasks call selectTask after authorization and do not return the reference publication-day verdict. [writing-cadence.ts 118–134](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/writing-cadence.ts#L118-L134) · [writing.ts 213–225](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/writing.ts#L213-L225) · [writing.ts 382–390](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/writing.ts#L382-L390) · [agent-operations.ts 422–435](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/agent-operations.ts#L422-L435)

**Acceptance check** · Record an owner-published guide at 23:58 UTC with no writing run. Compare the agent build verdict one minute later and two minutes later across UTC midnight. Keep the managed draft limit separate.

**Related tests** · [research-health.test.ts 326–344](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/research-health.test.ts#L326-L344) · [content.test.ts 1209–1212](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/content.test.ts#L1209-L1212)

### 31.26 Next article across projects

**Missing** · An operator lacks the reference cross-project view. The reference projection itself can differ from a site queue with quiet days configured.

**DispatchSEO** · The operator view selects the soonest projected item across sites. nextArticleOf skips paused, mismatched and non-hosted sites, allows a date without a title when the queue is empty and omits a failed read. This call passes no quiet-day preferences. [owner-next-article.ts 36–50](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/owner-next-article.ts#L36-L50) · [owner-next-article.ts 54–66](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/owner-next-article.ts#L54-L66) · [owner-analytics.ts 806–814](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/owner-analytics.ts#L806-L814)

**Pedicule** · The local queue and writing slot are project-specific. Neither response aggregates the next article across projects or distinguishes an available slot from an article with a title at the account level. [content-queue.ts 64–78](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-queue.ts#L64-L78) · [workspace-routes.ts 311–320](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/workspace-routes.ts#L311-L320) · [writing.tsx 286–313](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/writing.tsx#L286-L313)

**Acceptance check** · Give one account two active sites, one paused site and one with a repository mismatch. Verify the earliest eligible domain and title, then empty that queue and distinguish the open date from a confirmed article.

**Related tests** · No direct test identified in this review.

[Back to all stages](README.md)
