# Magnify · Historical validation evidence

[All stages](README.md) · [Stage 34.8H](34.8H-end-to-end-validation.md)

**The earlier comparison verified selected rules with shared inputs.** The ranking comparison started after Pedicule's extra exclusions. It left the central purchasing question open. The historical result cannot certify the later code at `eb02110`.

## Run boundary

- The isolated one-time US English run used Magnify data on 24 December 2026 from 08:42:24 to 08:47:43 UTC. [Pedicule `9d319f6`](https://github.com/karthiknadar1204/pedicule-revamp/commit/9d319f6399669ea70d19041633c30f1a9b431dff) was the latest commit at the start. This identifies the historical window. The running binary and any edits are not independently attested.
- A saved local comparison replayed selected DispatchSEO functions with the same measurements and model judgments. The assumptions were the default research policy, a standard backlog target, three articles per week and a project age of one day. There were five visible slots and 23 total slots available. Nine briefs already existed. Eight were reviewed again.
- Recorded cost for that cycle was **$0.116920 for DataForSEO** and **$0.146108 for OpenAI**. These amounts exclude earlier runs and subsequent experiments. This review made no provider requests.
- Only aggregate measurements and anonymous row numbers are retained here. Project keys, account identifiers, source archives, raw answers and private provider responses are excluded. The row numbers locate the original review order. They do not encode a DispatchSEO order.

## What was actually compared

The saved summary contains **851 normalized measurements** including reused data, with four missing volume values and 243 missing difficulty values. The saved strict screening results matched on supplied pools and ordering at the following checkpoints. The pools overlap, so their counts must not be summed.

| Checkpoint | Measurements in scope | With demand | Kept by strict screen | Order matched |
| --- | ---: | ---: | ---: | --- |
| Initial | 46 | 41 | 8 | Yes |
| Overview | 4 | 4 | 0 | Yes |
| Suggestions | 612 | 596 | 37 | Yes |
| Wider | 60 | 60 | 0 | Yes |
| Rank | 851 | 830 | 25 | Yes |

The historical comparison recorded no differences in page type, opportunity arithmetic or writing-priority arithmetic on its shared inputs. The 70 decisions matched their saved responses, and both numerical predicates agreed on all 70 supplied sets of scores. Of the 22 total passes, seven belonged to existing briefs. Among 62 new decisions, 15 passed. One of those 62 was a direct review and 61 came from keyword review.

| Recorded disposition | Count | Rows in saved review order |
| --- | ---: | --- |
| Existing brief | 8 | 1, 2, 3, 5, 6, 7, 8, 9 |
| Below numerical threshold | 47 | 4, 10, 11, 12, 14, 15, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 32, 33, 35, 36, 39, 41, 42, 43, 44, 46, 47, 48, 49, 51, 52, 54, 55, 56, 57, 58, 59, 60, 63, 64, 65, 66, 67, 69, 70 |
| Missing page or quote | 2 | 13, 40 |
| Missing outline | 2 | 16, 17 |
| Model deferred | 6 | 18, 31, 34, 37, 38, 45 |
| Cluster limit | 3 | 50, 53, 68 |
| Queued | 2 | 61, 62 |

## Where the comparison lost equivalence

1. **Numerical qualification.** DispatchSEO's [judge loop](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L732-L758) appends numerical passes before editorial planning. Pedicule's extra conditions removed ten of the 15 new passes. See [34.8A.01](34.8A-keyword-qualification-and-queue-selection.md#348a01-numerical-acceptance-at-all-four-boundaries), [34.8A.02](34.8A-keyword-qualification-and-queue-selection.md#348a02-qualification-versus-eligibility-to-write), [34.8A.03](34.8A-keyword-qualification-and-queue-selection.md#348a03-action-specific-evidence-recovery).
2. **Which terms to purchase.** At this run's reported remaining supply of 23, the default [shortlist rule](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/research.ts#L997-L1024) would allow up to 12 snapshots when the other conditions hold. Only five new terms were ranked in the observed path. Twelve is a conditional ceiling. The exact reference terms, number of paid requests and winners remain unknown. See [34.8C.03](34.8C-difficulty-recovery-and-search-result-analysis.md#348c03-serp-shortlist-membership-and-ordering), [34.8H.04](34.8H-end-to-end-validation.md#348h04-unconditional-ranking-purchases-and-topic-winners).
3. **Ranking and admission.** Seven available page-one scores matched, including five fresh results. For the restricted five, the conditional reference order was **62, 50, 68, 53, 61**. With the supplied clusters, two items entered the queue and three hit the young-site limit. This comparison reused Pedicule's retained set and cluster history. It cannot answer what would have happened to the ten earlier exclusions. See [34.8D.02](34.8D-topic-concentration-and-duplicate-prevention.md#348d02-age-and-topic-concentration), [34.8D.05](34.8D-topic-concentration-and-duplicate-prevention.md#348d05-order-of-duplicate-and-format-filters).
4. **Plan validation.** Row 61 received a plan with 30 recorded facts from four sources. The earlier run accepted an edit format for a new article. [Commit `271af2e`](https://github.com/karthiknadar1204/pedicule-revamp/commit/271af2ed6d3141058d28e36c55ab136263f41664) subsequently separated those formats. The saved result needs a new evaluation under the revised rules. See [34.8G.06](34.8G-discovery-through-evidence-and-planning.md#348g06-planner-independence-and-pass-criteria), [34.8G.07](34.8G-discovery-through-evidence-and-planning.md#348g07-ready-display-versus-a-usable-strategy), [34.8H.06](34.8H-end-to-end-validation.md#348h06-plan-shape-and-actual-customer-usefulness).
5. **Downstream effects.** This observation ends at planning. Successful independent editorial review, a native build and a deployed page require separate evidence. See [34.33](34-editorial-verification-and-review.md#3433-evidence-for-the-live-verification-path), [34.8G.09](34.8G-discovery-through-evidence-and-planning.md#348g09-review-access-after-one-time-planning), [34.8H.11](34.8H-end-to-end-validation.md#348h11-from-an-eligible-plan-to-a-verified-native-page).

## Subsequent evidence and unresolved failure

The [later changes](https://github.com/karthiknadar1204/pedicule-revamp/compare/9d319f6399669ea70d19041633c30f1a9b431dff...eb0211028e2b313f73226e0d75395ebec087c41b) affected admission, reassessment, native routing, plan validation and saved-topic screening. An AI-only attempt reached 550 unscreened candidates. The [screening change](https://github.com/karthiknadar1204/pedicule-revamp/commit/091355614a288adb85a37b49ff571a3801fd23c6) changed the inputs. Subsequent screening of 71 candidates was an intermediate observation. No completed replacement journey is recorded here.

A separate saved suite log showed **expected 0, received 1** at the [reservation assertion](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L1128-L1159). The log does not isolate the failing iteration or establish that the working tree was clean. The reproduction procedure is in [34.8H.05](34.8H-end-to-end-validation.md#348h05-destination-reservation-regression). Preserve the original assertion while determining whether the numerical count, the destination reservation or both need separate tests.

## Evidence needed for a new comparison

Start from the same pre-run inventory, country, language, authorization and clock. At each decision keep both ordered input lists, exclusions with reasons, remaining capacity, requested operations, the cache or receipt used and the resulting state. Compare the first difference before continuing with a common subset. Use a separate comparison for model-generated judgments. Reusing scores measures rule agreement. The [validation cases](34.8H-end-to-end-validation.md) specify the required transitions through interruption, resumption and downstream review.
