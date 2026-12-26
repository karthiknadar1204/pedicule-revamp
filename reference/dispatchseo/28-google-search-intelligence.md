# Stage 28 · Google Search intelligence

[All stages](README.md) · [Previous stage](27-github-connection-and-repository-analysis.md) · [Next stage](29-keyword-research-and-rank-tracking.md) · [Magnify evidence](magnify.md)

Which Search Console records are available, their freshness, and how those records become recommendations or safeguards.

The comparison uses DispatchSEO `3926fea` and Pedicule `eb02110`. [Status definitions](README.md#status-definitions) describe the evidence required for each result. The checks below are acceptance scenarios.

[Stage 28 validation](README.md#stage-28-validation) records the rebuild results. The following statuses describe the original baseline.

| ID | Decision | Status |
| --- | --- | --- |
| [28.01](#2801-search-console-consent-and-callback-ownership) | Search Console consent and callback ownership | Aligned |
| [28.02](#2802-return-to-the-originating-setup-step) | Return to the originating setup step | Partial |
| [28.03](#2803-tenant-credentials-and-operator-accounts) | Tenant credentials and operator accounts | Different |
| [28.04](#2804-property-selection-and-first-sync-repair) | Property selection and first-sync repair | Partial |
| [28.05](#2805-creating-a-missing-property) | Creating a missing property | Missing |
| [28.06](#2806-unlinking-a-property-and-revoking-a-grant) | Unlinking a property and revoking a grant | Different |
| [28.07](#2807-daily-search-totals-and-breakdowns) | Daily search totals and breakdowns | Aligned |
| [28.08](#2808-recent-provisional-dates) | Recent provisional dates | Partial |
| [28.09](#2809-hour-by-hour-views-and-rolling-24-hours) | Hour-by-hour views and rolling 24 hours | Missing |
| [28.10](#2810-pagination-replacement-and-retry) | Pagination, replacement and retry | Different |
| [28.11](#2811-arbitrary-date-ranges-and-published-pages) | Arbitrary date ranges and published pages | Partial |
| [28.12](#2812-query-and-page-rank-history) | Query and page rank history | Aligned |
| [28.13](#2813-search-console-as-the-tracked-rank-source) | Search Console as the tracked rank source | Missing |
| [28.14](#2814-article-performance-since-publication) | Article performance since publication | Partial |
| [28.15](#2815-early-traffic-signals-and-growth) | Early traffic signals and growth | Partial |
| [28.16](#2816-click-through-gaps-and-competing-pages) | Click-through gaps and competing pages | Partial |
| [28.17](#2817-search-driven-guide-refresh) | Search-driven guide refresh | Partial |
| [28.18](#2818-url-inspection-scheduling-and-recovery) | URL inspection scheduling and recovery | Partial |
| [28.19](#2819-indexing-request-queue) | Indexing request queue | Later |
| [28.20](#2820-sitemap-freshness-and-resubmission) | Sitemap freshness and resubmission | Missing |
| [28.21](#2821-direct-impression-confirmation-before-a-pause) | Direct impression confirmation before a pause | Aligned |
| [28.22](#2822-progress-before-the-first-search-impression) | Progress before the first search impression | Missing |

### 28.01 Search Console consent and callback ownership

**Aligned** · The tenant authorization path is present. Cross-session replay and a lost management role require runtime verification.

**DispatchSEO** · consentUrl requests offline access. The callback verifies state, rechecks project ownership and stores an encrypted project refresh token, then redirects to the initiating flow. [gsc-oauth.ts 113–143](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/gsc-oauth.ts#L113-L143) · [route.ts 22–56](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/oauth/google/callback/route.ts#L22-L56)

**Pedicule** · A signed ten-minute intent binds PKCE, actor, session and project. The callback checks management rights and persists a sealed grant for the selected Google services. [google-routes.ts 81–117](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/google-routes.ts#L81-L117) · [google-routes.ts 132–154](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/google-routes.ts#L132-L154) · [oauth.ts 31–50](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/google/src/oauth.ts#L31-L50) · [google-service.ts 194–217](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/google-service.ts#L194-L217)

**Acceptance check** · Start consent for project A. Redeem from another session and then try with a demoted administrator. Neither attempt should create a usable grant. A fresh authorized attempt should link only A.

**Related tests** · [google.test.ts 33–65](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/google/src/google.test.ts#L33-L65) · [google.spec.ts 22–63](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/google.spec.ts#L22-L63)

### 28.02 Return to the originating setup step

**Partial** · The original onboarding step and its pending state are absent from the return URL. Connecting from setup can strand the owner outside the launch sequence.

**DispatchSEO** · The callback distinguishes setup, dashboard and Google settings. It sends the intended site slug back to setup even when a different project was created more recently. [route.ts 14–19](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/oauth/google/callback/route.ts#L14-L19) · [route.ts 50–56](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/oauth/google/callback/route.ts#L50-L56)

**Pedicule** · The callback selects the correct workspace and project but always opens the Google view. Property choice happens in a separate form. [google-routes.ts 121–135](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/google-routes.ts#L121-L135) · [forms.tsx 139–147](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/google/forms.tsx#L139-L147)

**Acceptance check** · Open onboarding for A and settings for B. Complete consent for A and verify the next unresolved step appears on A, including an actionable retry after denial.

**Related tests** · [google.spec.ts 22–67](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/google.spec.ts#L22-L67)

### 28.03 Tenant credentials and operator accounts

**Different** · Pedicule uses customer Google authorization only. Preserve that isolation. Shared operator credentials are outside the BYOK workflow.

**DispatchSEO** · gscClientForProject uses tenant OAuth in cloud mode. Non-operator tenant projects without a grant cannot use shared credentials even after an earlier successful sync. Self-hosted and operator projects can use a service account. [gsc.ts 105–142](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/gsc.ts#L105-L142) · [gsc-readiness.ts 45–71](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/gsc-readiness.ts#L45-L71)

**Pedicule** · Imports require tokens for the selected linked service and refresh those credentials using the stored grant. [google-runner.ts 39–70](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/google-runner.ts#L39-L70) · [google.ts 20–35](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/google.ts#L20-L35) · [google-service.ts 194–213](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/google-service.ts#L194-L213)

**Acceptance check** · Remove A’s Google grant while B still has a valid connection to the same site. A must stop syncing even when previous rows exist.

**Related tests** · [google.test.ts 135–176](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/google.test.ts#L135-L176) · [google.test.ts 66–93](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/google/src/google.test.ts#L66-L93)

### 28.04 Property selection and first-sync repair

**Partial** · A readable property still requires a manual choice. The endpoint checks account access but the mismatch acknowledgment is in the UI. No equivalent folder-only setup repair is evident.

**DispatchSEO** · launchGoogle discards stale guesses and excludes unverified properties. It automatically adopts a readable match, restricts folder sites to their prefix and retries discovery before the first successful sync. [launch.ts 301–325](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/job-handlers/launch.ts#L301-L325) · [gsc-readiness.ts 117–143](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/gsc-readiness.ts#L117-L143) · [gsc-oauth.ts 186–225](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/gsc-oauth.ts#L186-L225)

**Pedicule** · Discovery filters unverified entries. googleMatch accepts the parent domain or a covering prefix. The picker prioritizes matches and requires a selection. The endpoint rediscovers the property and verifies its identity against the grant. [properties.ts 12–36](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/google/src/properties.ts#L12-L36) · [forms.tsx 139–147](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/google/forms.tsx#L139-L147) · [forms.tsx 266–289](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/google/forms.tsx#L266-L289) · [google-routes.ts 268–285](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/google-routes.ts#L268-L285) · [google.ts 152–165](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/google.ts#L152-L165)

**Acceptance check** · Offer an unverified domain, an accessible unrelated domain and one matching prefix. Verify the unique correct prefix is selected during launch and a removed property cannot be saved. Repeat with two folder projects sharing one host.

**Related tests** · [google.test.ts 126–142](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/google/src/google.test.ts#L126-L142) · [google.test.ts 4–30](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/google.test.ts#L4-L30)

### 28.05 Creating a missing property

**Missing** · There is no opt-in Google site verification and creation path. Domain verification inside Pedicule serves a separate purpose. Preserve existing read-only grants unless the customer explicitly authorizes more access.

**DispatchSEO** · Only grants with the optional setup scopes enter the verification flow. The job writes a Google file, waits for deployment, verifies ownership, asks to add the prefix property and checks the resulting list. Read-only grants leave setup pending. [gsc-oauth.ts 19–35](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/gsc-oauth.ts#L19-L35) · [launch.ts 327–359](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/job-handlers/launch.ts#L327-L359)

**Pedicule** · Reporting uses read-only Google scopes. When no property matches, the picker advises checking the Google account. [oauth.ts 20–23](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/google/src/oauth.ts#L20-L23) · [forms.tsx 279–289](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/google/forms.tsx#L279-L289)

**Acceptance check** · Use a controlled new domain with no listed property. A read-only grant must leave clear manual steps. A separately authorized setup grant should resume after deployment and save the verified prefix once.

**Related tests** · [google.test.ts 33–65](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/google/src/google.test.ts#L33-L65)

### 28.06 Unlinking a property and revoking a grant

**Different** · The grant can span several links. Keep separate actions so disconnecting one report leaves other authorized projects intact. Confirm how a remote failure is presented.

**DispatchSEO** · disconnectProject makes a best-effort revoke request with a five-second timeout and removes the project token even if the request fails. [gsc-oauth.ts 149–177](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/gsc-oauth.ts#L149-L177)

**Pedicule** · Unlinking deactivates one property. Revocation checks the complete list of affected links before calling Google and recording the outcome. [google-routes.ts 287–298](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/google-routes.ts#L287-L298) · [google-service.ts 275–283](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/google-service.ts#L275-L283) · [google-service.ts 309–359](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/google-service.ts#L309-L359)

**Acceptance check** · Link Search and Analytics to a single account. Unlink Analytics, verify Search continues, then try revoking with an outdated list. Require the current impact list and verify the final state after a failed remote revoke.

**Related tests** · [google.test.ts 135–203](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/google.test.ts#L135-L203) · [google.test.ts 94–125](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/google/src/google.test.ts#L94-L125)

### 28.07 Daily search totals and breakdowns

**Aligned** · The independent totals are present. Include a property with anonymized queries in acceptance testing.

**DispatchSEO** · snapshotDay requests property totals, the top 100 queries and the top 100 pages independently. Hidden queries do not reduce the reported property total. [gsc.ts 325–360](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/gsc.ts#L325-L360)

**Pedicule** · searchQuery requests separate daily totals, pages and queries plus country and device pairs. searchReport uses independent aggregates for unfiltered views and reported pairs for filtered views. The UI explains omitted queries. [reports.ts 48–74](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/google/src/reports.ts#L48-L74) · [reports.ts 76–116](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/google/src/reports.ts#L76-L116) · [search-intelligence.ts 59–94](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/search-intelligence.ts#L59-L94) · [search.tsx 307–319](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/search.tsx#L307-L319)

**Acceptance check** · Import property totals of 100 impressions, visible queries summing to 75 and pages summing to 90. Preserve each total. After selecting India and mobile, identify the resulting numbers as reported pair data.

**Related tests** · [google.test.ts 185–232](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/google/src/google.test.ts#L185-L232) · [google.test.ts 293–320](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/google/src/google.test.ts#L293-L320) · [google.spec.ts 268–312](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/google.spec.ts#L268-L312)

### 28.08 Recent provisional dates

**Partial** · No provisional series is presented. The latest activity and corrections can arrive later than in DispatchSEO.

**DispatchSEO** · The scheduled handler requests the last three reported dates from a seven-day window with dataState ALL, revises previously saved dates and can include the current partial day. [route.ts 160–202](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/cron/hourly-gsc/route.ts#L160-L202) · [gsc.ts 518–521](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/gsc.ts#L518-L521)

**Pedicule** · The first Search import can span 58 dates. Subsequent imports overlap prior data and generally schedule the next pass one day later. Google requests use final data through yesterday. The report can align to a latest reported day up to five days behind. [0035_search_intelligence.sql 49–61](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0035_search_intelligence.sql#L49-L61) · [0035_search_intelligence.sql 178–187](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0035_search_intelligence.sql#L178-L187) · [reports.ts 58–68](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/google/src/reports.ts#L58-L68) · [search-intelligence.ts 197–204](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/search-intelligence.ts#L197-L204)

**Acceptance check** · On a property with today’s provisional data and final data ending three days ago, compare both dates. Confirm provisional figures are labeled separately and are replaced by final observations without double counting.

**Related tests** · [google.test.ts 204–249](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/google.test.ts#L204-L249)

### 28.09 Hour-by-hour views and rolling 24 hours

**Missing** · The dashboard lacks provisional hourly persistence, a recent-day chart and rolling 24-hour comparisons. Daily history cannot reconstruct them.

**DispatchSEO** · getFresh24h compares two rolling windows with a scoped five-minute cache. syncHourly retains Google offsets, drops the oldest partial day and protects settled days from shorter replacements. The day view consumes saved hours. [gsc.ts 253–256](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/gsc.ts#L253-L256) · [gsc.ts 265–299](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/gsc.ts#L265-L299) · [gsc-hourly.ts 25–59](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/gsc-hourly.ts#L25-L59) · [period-stats.ts 261–277](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/period-stats.ts#L261-L277)

**Pedicule** · The available dimensions and history use daily dates. The intelligence dashboard compares two 28-day periods. [reports.ts 58–73](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/google/src/reports.ts#L58-L73) · [search-intelligence.ts 25–35](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/search-intelligence.ts#L25-L35) · [search-details.tsx 95–115](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/search-details.tsx#L95-L115)

**Acceptance check** · Import hourly data spanning a daylight-saving transition and a clipped oldest day. Retain distinct offsets, avoid replacing a complete settled day, and leave missing hours pending. Compare current and prior 24-hour totals.

**Related tests** · No direct test identified in this review.

### 28.10 Pagination, replacement and retry

**Different** · Retain the resumable import and atomic range replacement. Test freshness when a long import spans a worker restart or a Google quota limit.

**DispatchSEO** · DispatchSEO saves date snapshots with capped top lists. A later cron revisits recent dates and records an error if the upsert fails. [gsc.ts 332–342](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/gsc.ts#L332-L342) · [route.ts 174–202](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/cron/hourly-gsc/route.ts#L174-L202)

**Pedicule** · Pedicule leases a cursor for two minutes, stages batches and publishes the replacement range after totals, pages, queries and pairs complete. Retry and quota failures use distinct backoff intervals with a six-hour cap. [0035_search_intelligence.sql 46–62](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0035_search_intelligence.sql#L46-L62) · [0035_search_intelligence.sql 154–187](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0035_search_intelligence.sql#L154-L187) · [0023_google_traffic.sql 266–274](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0023_google_traffic.sql#L266-L274) · [google.ts 54–59](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/google.ts#L54-L59)

**Acceptance check** · Expire a lease after one page, retry with a quota response, then complete the range with corrected data. The first worker must lose its lease and readers must see one complete replacement.

**Related tests** · [google.test.ts 204–310](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/google.test.ts#L204-L310) · [google.test.ts 321–356](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/google/src/google.test.ts#L321-L356)

### 28.11 Arbitrary date ranges and published pages

**Partial** · Search has no equivalent free choice of dates with a publication timeline and preceding-period comparison. The history checks are useful for avoiding false trends.

**DispatchSEO** · parsePeriod and getPeriodStats support bounded date ranges up to 800 days. They compare prior periods, distinguish days without reports and join published pages and drafts to the period. [period-stats.ts 20–25](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/period-stats.ts#L20-L25) · [period-stats.ts 72–110](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/period-stats.ts#L72-L110) · [period-stats.ts 141–174](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/period-stats.ts#L141-L174)

**Pedicule** · Search intelligence uses a 28-day window and a prior 28 days. The traffic report accepts dates matching an existing report snapshot. Comparison requires complete coverage. [search-intelligence.ts 25–34](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/search-intelligence.ts#L25-L34) · [search-intelligence.ts 205–222](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/search-intelligence.ts#L205-L222) · [google-report.ts 106–133](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/google-report.ts#L106-L133) · [google-routes.ts 247–254](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/google-routes.ts#L247-L254)

**Acceptance check** · Select the week containing two releases and one unreported day. Show releases, distinguish that day from a reported zero, and label any incomplete comparison. Repeat for one day and one calendar month.

**Related tests** · [google.test.ts 480–516](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/google.test.ts#L480-L516)

### 28.12 Query and page rank history

**Aligned** · The basic history and metrics are present. Confirm weighting and missing-day handling independently from the longer article view.

**DispatchSEO** · Daily snapshots retain average positions and the article search request exposes queries and trends for the selected page. [gsc.ts 351–362](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/gsc.ts#L351-L362) · [gsc.ts 459–487](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/gsc.ts#L459-L487)

**Pedicule** · Pedicule stores query and page pairs, computes impression-weighted position and click-through rate, and exposes daily history with country and device filters retained in the URL. [search-intelligence.ts 36–55](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/search-intelligence.ts#L36-L55) · [search-intelligence.ts 80–101](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/search-intelligence.ts#L80-L101) · [search-intelligence.ts 236–249](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/search-intelligence.ts#L236-L249) · [search-details.tsx 95–121](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/search-details.tsx#L95-L121) · [search.tsx 103–123](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/search.tsx#L103-L123)

**Acceptance check** · Give one query-page pair 10 impressions at rank 2 and 90 at rank 12. Expect position 11. Apply a country and device, reload, and verify only reported days for that combination appear.

**Related tests** · [google.test.ts 311–365](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/google.test.ts#L311-L365) · [google.spec.ts 332–375](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/google.spec.ts#L332-L375)

### 28.13 Search Console as the tracked rank source

**Missing** · A customer relying only on Search Console lacks the same daily tracked-keyword history without a separate ranking provider.

**DispatchSEO** · In GSC mode the daily job requests up to 25,000 queries using a seven-day lookback. It rounds matched tracked terms into rank history and leaves absent terms at their last observed position. [route.ts 88–118](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/cron/daily-ranks/route.ts#L88-L118) · [gsc.ts 407–439](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/gsc.ts#L407-L439)

**Pedicule** · Tracked rank scheduling reads keyword task receipts. Search Console positions live separately in the performance reports. [rank-tracking.ts 44–71](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/rank-tracking.ts#L44-L71) · [keyword-research.ts 107–114](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/keyword-research.ts#L107-L114) · [search-intelligence.ts 244–249](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/search-intelligence.ts#L244-L249)

**Acceptance check** · Track two terms with Search Console only. Supply a 7.6 position for one and no observations for the other. Append 8 to the first history, preserve the second term’s prior observation and spend no ranking credits.

**Related tests** · [keyword-research.test.ts 122–139](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/keyword-research.test.ts#L122-L139)

### 28.14 Article performance since publication

**Partial** · There is no equivalent on-demand since-publication search report for an older article beyond the current ranked rows.

**DispatchSEO** · loadSearches starts one day before publication with a 480-day ceiling. A six-hour cache serves path-filtered totals, queries and daily results, including a distinct failed-read state. [article-analytics.tsx 45–63](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/%28dashboard%29/articles/%5Bid%5D/article-analytics.tsx#L45-L63) · [gsc.ts 459–484](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/gsc.ts#L459-L484)

**Pedicule** · Pedicule exposes page metrics and pair history in Search. Page keys drop query strings and fragments. Each report is bounded to the leading rows and fixed windows. [search-intelligence.ts 81–95](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/search-intelligence.ts#L81-L95) · [search-intelligence.ts 223–249](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/search-intelligence.ts#L223-L249) · [search-details.tsx 173–222](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/search-details.tsx#L173-L222)

**Acceptance check** · Use an article published 120 days ago whose URL varies by tracking parameters. Check that its own view shows path-specific totals, query detail and daily progress since publication, and distinguishes unavailable data from zero clicks.

**Related tests** · [google.spec.ts 314–348](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/google.spec.ts#L314-L348)

### 28.15 Early traffic signals and growth

**Partial** · Short-history or low-volume sites can have a meaningful query signal in DispatchSEO and an empty Search opportunity list in Pedicule. The measured entity and time windows differ.

**DispatchSEO** · findWins compares seven recent rows with earlier data. It considers queries at positions 8–20 with five impressions, growth of at least 25 percent with ten current impressions and a prior normalized base of five, and new queries with meaningful history. It returns up to four wins. [briefing.ts 230–244](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/briefing.ts#L230-L244) · [briefing.ts 260–271](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/briefing.ts#L260-L271) · [briefing.ts 299–330](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/briefing.ts#L299-L330) · [briefing.ts 410–416](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/briefing.ts#L410-L416)

**Pedicule** · Pedicule requires complete current coverage before showing opportunities. Sustained demand means 30 impressions across five days. Near-ranking notices use pages at positions 5–20. Growth also requires an absolute gain of ten. [search-intelligence.ts 208–221](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/search-intelligence.ts#L208-L221) · [search-intelligence.ts 252–253](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/search-intelligence.ts#L252-L253) · [search-opportunities.ts 11–21](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/search-opportunities.ts#L11-L21) · [search-opportunities.ts 125–175](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/search-opportunities.ts#L125-L175)

**Acceptance check** · Use 14 reported dates with a new query at position 12 receiving six impressions in the last week. Compare the early signal with the mature-site report, then increase to 56 days and verify the growth boundary.

**Related tests** · [google.test.ts 480–525](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/google.test.ts#L480-L525)

### 28.16 Click-through gaps and competing pages

**Partial** · Terms with 25–29 impressions, fewer than five active days or no visible URL pair may disappear. Preserve competing-page checks and separate property-level evidence from actionable page advice.

**DispatchSEO** · The briefing flags low CTR relative to the rounded-position benchmark at 30 impressions. It separately considers zero-click queries from 25 impressions. [briefing.ts 156–177](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/briefing.ts#L156-L177) · [briefing.ts 350–381](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/briefing.ts#L350-L381)

**Pedicule** · Pedicule checks half the expected CTR for queries with clicks. Zero-click notices need sustained demand. Suggestions require relevant same-host page evidence and additionally detect competing pages and expansion candidates. [search-opportunities.ts 71–79](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/search-opportunities.ts#L71-L79) · [search-opportunities.ts 140–149](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/search-opportunities.ts#L140-L149) · [search-opportunities.ts 193–238](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/search-opportunities.ts#L193-L238)

**Acceptance check** · Compare 25 impressions with no clicks, 30 with very low CTR and two pages earning 40 and 12 impressions on five days. Verify the different thresholds, competing-page notice and exclusion of unrelated hosts.

**Related tests** · [google.test.ts 480–531](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/google.test.ts#L480-L531)

### 28.17 Search-driven guide refresh

**Partial** · The same performance-driven update candidate, page age, rejection cooldown and two-update limit are absent from this path. A recent-looking guide with a weak search position can be missed.

**DispatchSEO** · detectRefreshCandidates combines 14 stored search rows with published guides and recent update decisions. It matches keyword families, checks at least ten impressions and position 5–20, requires 21 days of age and enforces a 45-day cooldown and two active updates. [refresh-detect.ts 26–39](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/refresh-detect.ts#L26-L39) · [refresh-detect.ts 61–77](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/refresh-detect.ts#L61-L77) · [refresh-detect.ts 108–120](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/refresh-detect.ts#L108-L120) · [refresh-detect.ts 153–190](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/refresh-detect.ts#L153-L190) · [refresh-detect.ts 200–222](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/refresh-detect.ts#L200-L222)

**Pedicule** · Search displays declining and near-ranking pages. The planner has an explicit refresh branch for old dates in titles or page text and consumes suggested actions through discovery. [search-opportunities.ts 110–139](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/search-opportunities.ts#L110-L139) · [opportunity-planner.ts 223–235](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/opportunity-planner.ts#L223-L235) · [discovery.ts 210–225](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/discovery.ts#L210-L225)

**Acceptance check** · Give a 30-day-old guide with no stale year a matching query family at rank 13 and 20 impressions. Compare it with a rejected update from 15 days ago and repeat with two open updates. Only the eligible guide with available capacity should enter the queue.

**Related tests** · [opportunity-planner.test.ts 170–190](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/opportunity-planner.test.ts#L170-L190)

### 28.18 URL inspection scheduling and recovery

**Partial** · Selection depends on the import cursor and a different pool of URLs. A previously unsuccessful page may wait a week. The reference distinction between a whole failing batch before and after prior success needs separate handling.

**DispatchSEO** · The cron checks up to ten unconfirmed pages, oldest check first, with four workers. PASS records indexing time. Inspection runs even without snapshots. It distinguishes a first-time access problem from all checks failing after prior success. [route.ts 40–56](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/cron/hourly-gsc/route.ts#L40-L56) · [route.ts 72–92](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/cron/hourly-gsc/route.ts#L72-L92) · [route.ts 108–120](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/cron/hourly-gsc/route.ts#L108-L120) · [route.ts 174–184](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/cron/hourly-gsc/route.ts#L174-L184)

**Pedicule** · On the first pair batch, googleRunner prioritizes due published articles, fills remaining slots with crawl and search pages and caps the total at eight. Articles are due after seven days. The general pool retries errors after one day. A trigger records the first PASS and preserves it across errors. [0035_search_intelligence.sql 63–88](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0035_search_intelligence.sql#L63-L88) · [0035_search_intelligence.sql 129–138](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0035_search_intelligence.sql#L129-L138) · [google.ts 35–50](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/google.ts#L35-L50) · [inspection.ts 29–61](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/google/src/inspection.ts#L29-L61) · [search-details.tsx 148–169](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/search-details.tsx#L148-L169) · [google-runner.ts 47–56](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/google-runner.ts#L47-L56) · [0058_writing_cadence.sql 156–185](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0058_writing_cadence.sql#L156-L185) · [0055_research_inventory.sql 102–113](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0055_research_inventory.sql#L102-L113)

**Acceptance check** · Use ten new pages with no impressions, simulate a previously indexed property losing inspection permission, and restore access. Check coverage, error visibility, retry order and the first confirmed indexing date.

**Related tests** · [google.test.ts 233–292](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/google/src/google.test.ts#L233-L292) · [google.test.ts 311–390](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/google.test.ts#L311-L390)

### 28.19 Indexing request queue

**Later** · The live-page request list, request timestamps and guided handoff belong to publication follow-up. A successful URL Inspection read alone does not request indexing.

**DispatchSEO** · indexingQueue selects live pages published within seven days, skipping already indexed or requested URLs. Search Console links and instructions support manual request tracking. [indexing.ts 41–64](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/indexing.ts#L41-L64) · [indexing.ts 75–106](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/indexing.ts#L75-L106)

**Pedicule** · Search shows inspection verdicts and coverage separately from performance. [search-details.tsx 148–169](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/search-details.tsx#L148-L169) · [search-details.tsx 209–221](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/search-details.tsx#L209-L221)

**Acceptance check** · Create a live article, an unmerged article, an already requested article and one older than seven days. Only the fresh live unrequested article should appear. Mark it requested and verify it leaves the queue.

**Related tests** · No direct test identified in this review.

### 28.20 Sitemap freshness and resubmission

**Missing** · The owner cannot see a stale Google sitemap or get a scope-aware recovery action. A successful website crawl only establishes that Pedicule reached the file.

**DispatchSEO** · The report caches sitemap health for 12 hours, prefers the project sitemap including a folder-specific path and otherwise checks the freshest known read. At 14 days without a recent read it attempts resubmission when authorized. [gsc-sitemaps.ts 97–103](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/gsc-sitemaps.ts#L97-L103) · [gsc-sitemaps.ts 132–148](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/gsc-sitemaps.ts#L132-L148) · [gsc-sitemaps.ts 151–176](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/gsc-sitemaps.ts#L151-L176) · [report.ts 571–580](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/report.ts#L571-L580)

**Pedicule** · The reporting integration fetches analytics, inspections and article impression probes. It has no sitemap listing or submission path. [oauth.ts 20–23](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/google/src/oauth.ts#L20-L23) · [google.ts 35–54](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/google.ts#L35-L54)

**Acceptance check** · Use a property with a fresh competing sitemap and a matching sitemap last read 15 days ago. Flag the matching file, retain an actionable read-only warning and test resubmission only under explicit write authorization.

**Related tests** · No direct test identified in this review.

### 28.21 Direct impression confirmation before a pause

**Aligned** · The direct probe is present with extra coverage checks. Verify a stale lease and a partial Google response never supply pause evidence.

**DispatchSEO** · confirmedZero checks each article directly from its indexing or publication date, filtering by path and summing up to 50 page rows. Missing credentials, an invalid path, any impression or a read failure prevents confirmation. [pause.ts 124–149](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/pause.ts#L124-L149) · [gsc.ts 530–547](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/gsc.ts#L530-L547)

**Pedicule** · The worker probes three candidate pages when pair pagination finishes. It requires complete page-level responses and matching page and start dates. The transaction checks health after accepting the import lease. [search-health.ts 11–44](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/google/src/search-health.ts#L11-L44) · [search-health.ts 47–65](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/google/src/search-health.ts#L47-L65) · [research-health.ts 152–166](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/research-health.ts#L152-L166) · [google.ts 43–54](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/google.ts#L43-L54) · [google-runner.ts 78–87](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/google-runner.ts#L78-L87)

**Acceptance check** · Give three indexed articles no visible rows in the ordinary report. Return one direct impression, then an incomplete response, then three complete zero responses. Only the last result may trigger the zero-impressions rule.

**Related tests** · [search-health.test.ts 14–47](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/google/src/search-health.test.ts#L14-L47) · [research-health.test.ts 95–135](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/research-health.test.ts#L95-L135)

### 28.22 Progress before the first search impression

**Missing** · There is no corresponding first-visitor progression that joins these events while traffic is empty. An indexed page can look uneventful until a full report is available.

**DispatchSEO** · When neither traffic source shows an impression, the dashboard uses firstVisitorRoad. It distinguishes scheduled writing, first live article, missing Search Console and first indexed page. The first observed impression switches the card to traffic reporting, even with no click. [hosted-report.tsx 507–524](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/%28dashboard%29/dashboard/hosted-report.tsx#L507-L524) · [first-visitor-road.ts 85–108](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/first-visitor-road.ts#L85-L108) · [first-visitor-road.ts 112–125](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/first-visitor-road.ts#L112-L125)

**Pedicule** · Activation, import status and individual URL inspections are available in different views. The Search dashboard reports missing connections, initial sync and incomplete comparisons. [index.tsx 491–522](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/index.tsx#L491-L522) · [search.tsx 252–305](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/search.tsx#L252-L305) · [search-details.tsx 148–169](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/search-details.tsx#L148-L169)

**Acceptance check** · Start with no traffic and progress through a queued article, a live URL, an indexing PASS, one impression with zero clicks and one click. Check that indexing never counts as a visit and the first impression changes the overview.

**Related tests** · [google.spec.ts 332–375](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/google.spec.ts#L332-L375)

[Back to all stages](README.md)
