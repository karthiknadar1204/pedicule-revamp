# Stage 25 · Website intelligence

[All stages](README.md) · [Next stage](26-onboarding-and-activation.md) · [Magnify evidence](magnify.md)

How a verified address becomes an inventory of pages, site conventions and supported business claims.

The comparison uses DispatchSEO `3926fea` and Pedicule `eb02110`. [Status definitions](README.md#status-definitions) describe the evidence required for each result. The checks below are acceptance scenarios.

| ID | Decision | Status |
| --- | --- | --- |
| [25.01](#2501-crawl-trigger-and-proof) | Crawl trigger and proof | Different |
| [25.02](#2502-host-and-folder-boundaries) | Host and folder boundaries | Different |
| [25.03](#2503-url-identity) | URL identity | Partial |
| [25.04](#2504-robots-and-document-restrictions) | Robots and document restrictions | Different |
| [25.05](#2505-sitemap-discovery-and-limits) | Sitemap discovery and limits | Partial |
| [25.06](#2506-traversal-and-empty-sitemap-recovery) | Traversal and empty sitemap recovery | Partial |
| [25.07](#2507-website-inventory-and-classification) | Website inventory and classification | Partial |
| [25.08](#2508-project-digest) | Project digest | Partial |
| [25.09](#2509-internal-link-candidates) | Internal link candidates | Different |
| [25.10](#2510-resume-and-changed-page-storage) | Resume and changed-page storage | Different |
| [25.11](#2511-scheduled-refresh-and-recovery) | Scheduled refresh and recovery | Missing |
| [25.12](#2512-repository-fallback-for-unreachable-sites) | Repository fallback for unreachable sites | Missing |
| [25.13](#2513-profile-inference-and-owner-edits) | Profile inference and owner edits | Partial |
| [25.14](#2514-product-claim-provenance) | Product claim provenance | Different |
| [25.15](#2515-profile-and-first-research-handoff) | Profile and first research handoff | Partial |
| [25.16](#2516-reusable-site-conventions) | Reusable site conventions | Partial |
| [25.17](#2517-website-colors-and-served-origin) | Website colors and served origin | Partial |

### 25.01 Crawl trigger and proof

**Different** · Pedicule adds a verified-site prerequisite and can start its inventory before a GitHub launch.

**DispatchSEO** · The launch handler queues a project crawl and runCrawlJob scopes it to sitePath with a 150-page default. [launch.ts 248–263](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/job-handlers/launch.ts#L248-L263) · [crawl.ts 25–36](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/job-handlers/crawl.ts#L25-L36)

**Pedicule** · first_verified_crawl follows proof. queue_crawl reuses pending work and rejects unverified domains or changed settings. [0033_website_intelligence.sql 51–91](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0033_website_intelligence.sql#L51-L91) · [crawls.ts 168–182](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/crawls.ts#L168-L182)

**Acceptance check** · Save a profile, verify once and request a second crawl while the first runs. Expect one active task for that verified project.

**Related tests** · [website.spec.ts 148–203](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/website.spec.ts#L148-L203)

### 25.02 Host and folder boundaries

**Different** · Sibling hosts are deliberately outside the authenticated crawl scope. Retain that protection when comparing coverage.

**DispatchSEO** · isProjectUrl accepts the host and its subdomains. fetchProjectUrl checks each redirect and pins public DNS answers. A project folder narrows candidate paths. [url-guard.ts 46–58](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/url-guard.ts#L46-L58) · [url-guard.ts 110–140](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/url-guard.ts#L110-L140) · [site-crawl.ts 1191–1200](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/site-crawl.ts#L1191-L1200)

**Pedicule** · sitePolicy locks to the landing origin after a permitted initial redirect. It enforces exclusions and the verified folder while allowing host robots rules. [network.ts 47–82](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/network.ts#L47-L82) · [network.ts 110–144](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/network.ts#L110-L144) · [crawl.ts 64–91](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/crawl.ts#L64-L91)

**Acceptance check** · Crawl a folder with an apex-to-www redirect, a sibling path and sibling host. Only in-scope pages should supply facts.

**Related tests** · [crawl.test.ts 244–260](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/crawl.test.ts#L244-L260)

### 25.03 URL identity

**Partial** · Genuinely distinct query-based resources can collapse to a single page. Decide which public query parameters can safely identify content.

**DispatchSEO** · normalizeUrl removes fragments, tracking parameters and a trailing slash while retaining other parameters. [site-crawl.ts 294–314](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/site-crawl.ts#L294-L314)

**Pedicule** · normalizeWebsite clears the full search string before the crawler deduplicates pending URLs. [sites.ts 15–47](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/sites.ts#L15-L47) · [crawl.ts 70–86](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/crawl.ts#L70-L86) · [crawl.ts 282–301](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/crawl.ts#L282-L301)

**Acceptance check** · Compare links to two public locale query values, a tracking variant and a fragment. Record which pages and canonicals survive.

**Related tests** · [crawl.test.ts 262–296](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/crawl.test.ts#L262-L296)

### 25.04 Robots and document restrictions

**Different** · The stricter denial policy affects reported coverage during transient failures. Keep this restriction visible.

**DispatchSEO** · The bot-specific group wins over wildcard rules. An unavailable robots response produces empty rules. [site-crawl.ts 369–412](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/site-crawl.ts#L369-L412) · [site-crawl.ts 435–457](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/site-crawl.ts#L435-L457)

**Pedicule** · rulesFor blocks ambiguous failures. The reader checks document-level restrictions and capture filters nofollow links. [document.ts 25–37](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/document.ts#L25-L37) · [document.ts 84–133](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/document.ts#L84-L133) · [crawl.ts 107–134](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/crawl.ts#L107-L134)

**Acceptance check** · Compare robots statuses 404, 403 and 503 and a nofollow article. Verify denied pages never enter writer evidence.

**Related tests** · [crawl.test.ts 262–296](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/crawl.test.ts#L262-L296)

### 25.05 Sitemap discovery and limits

**Partial** · Different fallback order and map limits can hide whole sections behind a large index.

**DispatchSEO** · discoverSitemapUrls starts from declarations or three standard locations and follows one level of child maps, with bounded oversampling before filtering. [site-crawl.ts 166–169](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/site-crawl.ts#L166-L169) · [site-crawl.ts 516–565](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/site-crawl.ts#L516-L565)

**Pedicule** · discover also uses document and rewrite hints, limits the total to 16 maps, tries the alternate index on default-map failure and caps listed URLs at the page limit. [crawl.ts 20–27](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/crawl.ts#L20-L27) · [crawl.ts 188–207](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/crawl.ts#L188-L207) · [crawl.ts 222–256](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/crawl.ts#L222-L256) · [crawl.ts 323–351](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/crawl.ts#L323-L351)

**Acceptance check** · Use 20 child maps, a duplicate location and an article in the last child. Compare discovered URLs, selected pages and truncation messages.

**Related tests** · [crawl.test.ts 184–243](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/crawl.test.ts#L184-L243)

### 25.06 Traversal and empty sitemap recovery

**Partial** · Pages near the cutoff and coverage after many failed URLs can differ under identical nominal limits.

**DispatchSEO** · A usable sitemap wins. bfsCrawl runs if no usable candidates or no readable sitemap pages remain. Default limits are 150 pages, depth four, four workers and eight seconds. [site-crawl.ts 156–167](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/site-crawl.ts#L156-L167) · [site-crawl.ts 1248–1259](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/site-crawl.ts#L1248-L1259) · [site-crawl.ts 1283–1296](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/site-crawl.ts#L1283-L1296)

**Pedicule** · The same default limits apply, but section URLs and root links compete with map entries. Admitted URLs consume capacity even on failure. [crawl.ts 20–26](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/crawl.ts#L20-L26) · [crawl.ts 289–315](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/crawl.ts#L289-L315) · [crawl.ts 346–364](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/crawl.ts#L346-L364)

**Acceptance check** · Compare a 151-URL map with dead links and a reachable page linked only from home. Also test a wholly unreadable map.

**Related tests** · [crawl.test.ts 304–319](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/crawl.test.ts#L304-L319)

### 25.07 Website inventory and classification

**Partial** · Downstream consumers cannot reconstruct the same chronology and coverage from crawl data. Custom and multilingual routes need classification checks.

**DispatchSEO** · extractPage records heading structure, H1, language, canonical, text sample, word count and publication and modification dates. [site-crawl.ts 586–598](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/site-crawl.ts#L586-L598) · [site-crawl.ts 636–654](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/site-crawl.ts#L636-L654) · [site-crawl.ts 677–696](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/site-crawl.ts#L677-L696)

**Pedicule** · understand classifies purpose by route and markup and keeps up to 16 headings and 20,000 characters of visible text. Inventory lacks equivalent heading levels and dated word-count records. [understand.ts 33–60](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/understand.ts#L33-L60) · [understand.ts 78–125](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/understand.ts#L78-L125) · [crawl.ts 15–43](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/crawl.ts#L15-L43)

**Acceptance check** · Inspect an article with a nonstandard URL, translated headings, publication and modification metadata and a pricing page with one article card.

**Related tests** · [crawl.test.ts 262–296](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/crawl.test.ts#L262-L296)

### 25.08 Project digest

**Partial** · The model receives a different view of large sites. There is no equivalent persisted section distribution, date summary and truncation contract here.

**DispatchSEO** · buildDigest aggregates site sections, categories, linked pages and sample titles, shrinking lower-priority details toward a 6,000-character budget. The job stores source and coverage notes. [site-crawl.ts 992–1054](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/site-crawl.ts#L992-L1054) · [site-crawl.ts 1073–1101](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/site-crawl.ts#L1073-L1101) · [crawl.ts 85–101](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/job-handlers/crawl.ts#L85-L101)

**Pedicule** · siteSamples ranks individual pages by purpose and inbound links and limits the supplied excerpts. The UI displays page changes, facts and coverage. [site-intelligence.ts 36–69](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/site-intelligence.ts#L36-L69) · [site-intelligence.ts 138–156](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/site-intelligence.ts#L138-L156) · [website-intelligence.tsx 280–329](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/website-intelligence.tsx#L280-L329)

**Acceptance check** · Crawl a site with many product pages and a small specialist section. Compare model-visible section representation and completeness flags.

**Related tests** · [site-intelligence.test.ts 9–61](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/site-intelligence.test.ts#L9-L61)

### 25.09 Internal link candidates

**Different** · Anchor selection happens per brief using a different ranking method. Preserve the exclusion of guessed routes if repository fallback is introduced.

**DispatchSEO** · Link candidates exclude guessed repository addresses and very short or missing titles. Up to six headings supply anchor phrases. [crawl.ts 69–83](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/job-handlers/crawl.ts#L69-L83)

**Pedicule** · The inventory persists outgoing links. Brief preparation uses topic terms over candidate titles and headings and includes recent guide context. [crawl.ts 128–140](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/crawl.ts#L128-L140) · [content-brief.ts 78–107](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content-brief.ts#L78-L107)

**Acceptance check** · Compare a page matched only by a subheading, a titleless target and an inferred Markdown path. Verify candidate URLs and anchor text.

**Related tests** · No direct test identified in this review.

### 25.10 Resume and changed-page storage

**Different** · Page-level checkpoints and version history are local extensions. An interruption before initialization can repeat map discovery.

**DispatchSEO** · A failed job is retried with backoff. A zero-page result fails before a new digest is stored. [crawl.ts 36–38](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/job-handlers/crawl.ts#L36-L38) · [crawl.ts 59–68](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/job-handlers/crawl.ts#L59-L68) · [jobs.ts 190–212](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/jobs.ts#L190-L212)

**Pedicule** · advance_crawl validates the lease, versions changed fingerprints and stores per-batch progress. A recrawl still fetches pages. Reports distinguish current work from the prior success. [crawl.ts 144–157](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/crawl.ts#L144-L157) · [crawl.ts 322–364](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/crawl.ts#L322-L364) · [0033_website_intelligence.sql 143–177](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0033_website_intelligence.sql#L143-L177) · [crawls.ts 84–99](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/crawls.ts#L84-L99)

**Acceptance check** · Kill the worker after a page batch, restart, recrawl with one page changed, then fail all reads. Inspect versions and the last usable report.

**Related tests** · [crawl.test.ts 262–303](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/crawl.test.ts#L262-L303)

### 25.11 Scheduled refresh and recovery

**Missing** · The research cycle can reuse a stale website even while it refreshes keyword data.

**DispatchSEO** · queueCrawlIfStale schedules eligible projects at seven days with a dated key. Scheduler recovery suppresses a recently exhausted crawl without a repository fallback. [route.ts 62](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/cron/daily-ranks/route.ts#L62) · [route.ts 382–414](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/cron/daily-ranks/route.ts#L382-L414) · [scheduler.ts 115–132](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/scheduler.ts#L115-L132)

**Pedicule** · The crawl entry points are verification and explicit start. No equivalent daily stale-inventory sweep was found. [0033_website_intelligence.sql 51–91](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0033_website_intelligence.sql#L51-L91) · [crawls.ts 168–182](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/crawls.ts#L168-L182)

**Acceptance check** · Age a completed crawl past seven days, invoke maintenance twice and compare queued tasks. Repeat with proof revoked and a recent terminal failure.

**Related tests** · No direct test identified in this review.

### 25.12 Repository fallback for unreachable sites

**Missing** · A reachable GitHub project with a temporarily unavailable public homepage may have no usable profile. Any fallback must preserve explicit crawl restrictions.

**DispatchSEO** · An unreachable homepage can trigger a repository digest. repoSiteSource requires a readable file list and rejects a known mismatch for the current repository. It uses the served origin and normalized folder. Profile generation can also try repository homepage text. [crawl.ts 40–67](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/job-handlers/crawl.ts#L40-L67) · [repo-digest.ts 432–475](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/repo-digest.ts#L432-L475) · [profile.ts 49–74](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/profile.ts#L49-L74) · [repo-site-read.ts 14–31](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/repo-site-read.ts#L14-L31) · [site-root.ts 18–29](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/site-root.ts#L18-L29) · [site-root.ts 36–40](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/site-root.ts#L36-L40)

**Pedicule** · The profile requires verified website samples before GitHub inspection. A matched repository cannot replace an empty public inventory. [crawl.ts 302–327](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/crawl.ts#L302-L327) · [site-intelligence.ts 137–175](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/site-intelligence.ts#L137-L175) · [crawls.ts 86–98](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/crawls.ts#L86-L98)

**Acceptance check** · Use a verified site with a temporary public outage and a permitted repository containing a README, exact route and guessed slug. Distinguish unavailability from explicit denial.

**Related tests** · No direct test identified in this review.

### 25.13 Profile inference and owner edits

**Partial** · The generated profile has different fields and lifetime. Confirm edits made during a run also affect subsequent research instead of leaving stale model context.

**DispatchSEO** · generateSiteProfile builds brand descriptions, categories and tags from digest and homepage. The owner lock is checked again before upsert. Failed reads are distinguished from absent data. [profile.ts 117–151](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/profile.ts#L117-L151) · [profile.ts 164–189](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/profile.ts#L164-L189) · [site-profile.ts 49–66](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/site-profile.ts#L49-L66)

**Pedicule** · The confirmed site profile and per-analysis model profile are separate. groundedProfile keeps exact quoted facts, positioning, audience, voice and topic areas. [sites.ts 283–314](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/sites.ts#L283-L314) · [site-intelligence.ts 74–118](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/site-intelligence.ts#L74-L118) · [site-intelligence.ts 184–218](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/site-intelligence.ts#L184-L218) · [intelligence-runner.ts 68–82](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/intelligence-runner.ts#L68-L82)

**Acceptance check** · Edit a company name during analysis. Check saved settings, active profile, subsequent seed context and the next draft independently.

**Related tests** · [website.spec.ts 267–306](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/tests/e2e/website.spec.ts#L267-L306) · [site-intelligence.test.ts 9–61](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/site-intelligence.test.ts#L9-L61)

### 25.14 Product claim provenance

**Different** · Evidence-backed extraction is a local extension. A matched quotation alone should never be presented as explicit owner approval.

**DispatchSEO** · The profile prompt requires observed information and stores brand fields. This upsert has no individual fact approval record. [profile.ts 139–151](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/profile.ts#L139-L151) · [profile.ts 173–187](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/autopilot/profile.ts#L173-L187)

**Pedicule** · supportedFacts and groundedProfile validate evidence against original fields. Extracted details and confirmed settings are separate. [crawl.ts 92–105](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/crawl.ts#L92-L105) · [site-intelligence.ts 74–118](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/site-intelligence.ts#L74-L118) · [website-intelligence.tsx 219–235](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/website-intelligence.tsx#L219-L235)

**Acceptance check** · Provide a quoted product feature, a competitor claim and a fabricated number. Trace each accepted fact to its own source and check approval labels.

**Related tests** · [crawl.test.ts 4–22](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/crawl.test.ts#L4-L22) · [site-intelligence.test.ts 9–61](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/site-intelligence.test.ts#L9-L61)

### 25.15 Profile and first research handoff

**Partial** · Crawl success alone does not initiate that full authorized journey. A verified customer can stop after inventory without a first research result.

**DispatchSEO** · For hosted writing, a successful crawl attempts missing profile generation and queues an idempotent first autopilot job when no prior research exists. Profile failure does not invalidate the crawl. [crawl.ts 103–137](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/job-handlers/crawl.ts#L103-L137)

**Pedicule** · A separate authorized analysis start selects model routes, then processDiscovery profiles the site and evaluates topics. [intelligence.ts 157–213](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/intelligence.ts#L157-L213) · [discover.ts 8–32](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/discover.ts#L8-L32) · [keyword-cycle.tsx 52–75](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/keyword-cycle.tsx#L52-L75)

**Acceptance check** · Complete GitHub onboarding with verified keys twice. Observe whether the first research cycle starts exactly once and whether a profile retry refetches pages.

**Related tests** · [intelligence.ts 20–39](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/intelligence.ts#L20-L39)

### 25.16 Reusable site conventions

**Partial** · No equivalent single project conventions record combining exemplars, typography, build details and voice was found. Compare reuse across separate jobs.

**DispatchSEO** · loadConventions and saveConventions expose reusable build, voice, font, theme and exemplar settings. siteStyleOf validates saved editorial style data. [conventions.ts 15–52](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/conventions.ts#L15-L52) · [site-style.ts 115–143](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/site-style.ts#L115-L143)

**Pedicule** · Repository inspection records stack and styling signals. Analysis infers voice and page design reads selected site source. [repository.ts 6–49](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/repository.ts#L6-L49) · [site-intelligence.ts 184–218](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/site-intelligence.ts#L184-L218) · [design.ts 338–383](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/publication/design.ts#L338-L383)

**Acceptance check** · Change the repository theme or exemplar and generate subsequent plans. Trace which inputs are refreshed, retained and invalidated.

**Related tests** · No direct test identified in this review.

### 25.17 Website colors and served origin

**Partial** · The automatic first-crawl palette, origin and owner override are separate from native layout reuse. Confirm real rendered colors where a site uses external CSS or changes theme at runtime. Hosted publishing stays excluded.

**DispatchSEO** · At the first hosted-writer crawl, readSiteTheme detects the final origin and prioritizes rendered colors over CSS. Saving the inferred palette is best effort and conditioned on the absence of an existing theme. [crawl.ts 109–119](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/job-handlers/crawl.ts#L109-L119) · [hosted-theme.ts 463–493](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/hosted-theme.ts#L463-L493)

**Pedicule** · The native GitHub design instructions request real components, colors and typography from selected repository files. This happens during page preparation. [design.ts 352](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/publication/design.ts#L352) · [design.ts 417–418](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/publication/design.ts#L417-L418)

**Acceptance check** · Use a site that redirects to www and overrides CSS variables at runtime. Record the served origin and actual rendered palette. Verify a re-crawl leaves any owner-selected theme intact.

**Related tests** · No direct test identified in this review.

[Back to all stages](README.md)
