# Stage 27 · GitHub connection and repository analysis

[All stages](README.md) · [Previous stage](26-onboarding-and-activation.md) · [Next stage](28-google-search-intelligence.md) · [Magnify evidence](magnify.md)

How installation ownership, the live domain, the relevant application folder and the actual publishing destination are established.

The comparison uses DispatchSEO `3926fea` and Pedicule `eb02110`. [Status definitions](README.md#status-definitions) describe the evidence required for each result. The checks below are acceptance scenarios.

[Stage 27A validation](README.md#stage-27a-validation) records the rebuilt connection, recovery and revocation behavior. The table below preserves the original baseline. [Stages 27B–27D](README.md#stages-27b-through-27d-validation) record the rebuilt identity, implementation and isolated preview results.

| ID | Decision | Status |
| --- | --- | --- |
| [27.01](#2701-app-installation-and-user-proof) | App installation and user proof | Different |
| [27.02](#2702-approval-and-update-callbacks) | Approval and update callbacks | Missing |
| [27.03](#2703-repository-pagination-and-visibility) | Repository pagination and visibility | Partial |
| [27.04](#2704-reuse-and-single-repository-selection) | Reuse and single repository selection | Missing |
| [27.05](#2705-installer-authorization-persistence) | Installer authorization persistence | Partial |
| [27.06](#2706-installation-token-scope-and-capability) | Installation token scope and capability | Different |
| [27.07](#2707-repository-to-site-identity) | Repository-to-site identity | Partial |
| [27.08](#2708-wrong-repository-recovery) | Wrong repository recovery | Missing |
| [27.09](#2709-folder-site-discovery) | Folder-site discovery | Missing |
| [27.10](#2710-monorepo-root-selection) | Monorepo root selection | Different |
| [27.11](#2711-framework-and-deployment-preview) | Framework and deployment preview | Partial |
| [27.12](#2712-source-selection-and-redaction) | Source selection and redaction | Different |
| [27.13](#2713-markdown-collection-detection) | Markdown collection detection | Partial |
| [27.14](#2714-structured-article-stores) | Structured article stores | Partial |
| [27.15](#2715-occupied-public-routes-and-native-setup) | Occupied public routes and native setup | Different |
| [27.16](#2716-webhook-revocation-and-reconnect) | Webhook revocation and reconnect | Partial |
| [27.17](#2717-local-disconnect-versus-repository-cleanup) | Local disconnect versus repository cleanup | Different |
| [27.18](#2718-repository-credentials-across-deployment-modes) | Repository credentials across deployment modes | Different |
| [27.19](#2719-verified-automation-readiness) | Verified automation readiness | Partial |

### 27.01 App installation and user proof

**Different** · The callback protocol differs. Exercise session binding and selection scope against real GitHub callbacks, including denial and replay.

**DispatchSEO** · Installation and authorization paths verify signed project state, then prove control of an installation or list those the caller controls. [route.ts 42–72](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/github/install/start/route.ts#L42-L72) · [route.ts 78–135](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/github/install/callback/route.ts#L78-L135) · [github-app.ts 249–281](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/github-app.ts#L249-L281)

**Pedicule** · begin binds a verifier, project, workspace and optional installation to session state for 600 seconds. consume uses Redis GETDEL. The OAuth token identifies the user and filters accessible installations. [github-routes.ts 55–95](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/github-routes.ts#L55-L95) · [github-routes.ts 101–141](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/github-routes.ts#L101-L141) · [index.ts 40–94](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/github/src/index.ts#L40-L94)

**Acceptance check** · Start in two projects, exchange callbacks, then retry each callback. Each valid response may populate only its originating options and only once.

**Related tests** · No direct test identified in this review.

### 27.02 Approval and update callbacks

**Missing** · Customers waiting for organization approval or returning from GitHub settings lack a dedicated recovery step. Never attach an unverified installation ID.

**DispatchSEO** · The handler distinguishes installation settings updates, an organization approval request and a proven stateless install that still needs project selection. [route.ts 182–226](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/github/install/callback/route.ts#L182-L226) · [route.ts 375–435](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/github/install/callback/route.ts#L375-L435)

**Pedicule** · The installed handler redirects missing state to the dashboard and invalid installation IDs to a generic error. It has no equivalent request or update branch. [github-routes.ts 101–126](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/github-routes.ts#L101-L126) · [index.tsx 52–59](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/index.tsx#L52-L59)

**Acceptance check** · Exercise request, update and authenticated fresh-install returns separately. Verify pending approval messaging and safe continuation into the original project.

**Related tests** · No direct test identified in this review.

### 27.03 Repository pagination and visibility

**Partial** · Large grants can silently omit eligible repositories. A visible read-only option can still fail after selection.

**DispatchSEO** · listInstallationRepos follows total_count in pages of 100. reposSiteMayUse can filter a list of up to 100 by installer write rights in batches of ten. [github-app.ts 378–403](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/github-app.ts#L378-L403) · [github-installer.ts 81–93](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/github-installer.ts#L81-L93)

**Pedicule** · authorizedRepositories limits user discovery to ten installation pages and twenty repository pages per installation, skips archived and disabled repositories, and caches choices for 900 seconds. [index.ts 66–132](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/github/src/index.ts#L66-L132) · [github-routes.ts 135–142](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/github-routes.ts#L135-L142)

**Acceptance check** · Test a second repository page, a disabled repo, a visible read-only repo and an expired picker. Inspect filtering, pagination limits and reauthorization.

**Related tests** · No direct test identified in this review.

### 27.04 Reuse and single repository selection

**Missing** · No equivalent automatic reuse or unambiguous single-repository attachment was found. Reuse must preserve workspace isolation and declared repository scope.

**DispatchSEO** · inheritGithubInstallation can reuse an owner installation on another project. The callback conditionally attaches a lone repository after permission checks. [setup-flow.ts 837–872](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/setup-flow.ts#L837-L872) · [route.ts 316–352](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/github/install/callback/route.ts#L316-L352)

**Pedicule** · A user can authorize an existing installation, then chooses a cached option for this project. Connection is persisted by the explicit select request. [content-routes.ts 189–217](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/content-routes.ts#L189-L217) · [index.tsx 354–390](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/index.tsx#L354-L390)

**Acceptance check** · Add another verified project under the same owner and compare one writable match, two matches and an unrelated organization.

**Related tests** · No direct test identified in this review.

### 27.05 Installer authorization persistence

**Partial** · App access can outlast an individual user's push permissions. Define the desired revalidation path when collaborator access changes independently.

**DispatchSEO** · The installer login is stored with the installation when available. installerRepoVerdict distinguishes missing legacy identity, denied access and an unreadable permission check. [github-installer.ts 53–67](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/github-installer.ts#L53-L67) · [route.ts 343–355](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/github/install/callback/route.ts#L343-L355) · [github-app.ts 492–509](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/github-app.ts#L492-L509)

**Pedicule** · Initial selection passes the cached GitHub login to inspectRepository. Recheck passes null. The persisted connection stores repository and installation metadata without an installer login. [content-routes.ts 199–225](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/content-routes.ts#L199-L225) · [index.ts 226–257](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/github/src/index.ts#L226-L257) · [content.ts 90–105](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content.ts#L90-L105)

**Acceptance check** · Connect as a writable collaborator, remove individual push rights while retaining installation access, then recheck and verify the resulting authorization state.

**Related tests** · No direct test identified in this review.

### 27.06 Installation token scope and capability

**Different** · The narrower grants are intentional. A successful read-only connection does not establish readiness to open a pull request.

**DispatchSEO** · installationToken caches an installation access token. The app uses it for repository discovery and other authorized operations. [github-app.ts 109–140](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/github-app.ts#L109-L140) · [github-app.ts 378–393](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/github-app.ts#L378-L393)

**Pedicule** · openRepository narrows each installation token to one repository and purpose. Publication requires contents and pull request writes. Setup primarily checks installation availability. [repository-client.ts 67–98](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/github/src/repository-client.ts#L67-L98) · [repository-client.ts 145–173](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/github/src/repository-client.ts#L145-L173) · [content-routes.ts 143–158](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/content-routes.ts#L143-L158)

**Acceptance check** · Connect read-only access, inspect a site, request publication and verify an explicit write-capability failure with no branch creation.

**Related tests** · [index.test.ts 10–38](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/github/src/index.test.ts#L10-L38)

### 27.07 Repository-to-site identity

**Partial** · The live caller omits an input used by the asset scorer. A branded copy or sparse repository can yield a different identity verdict.

**DispatchSEO** · judgeRepoSite needs three named public files. Below 15 percent matching is a mismatch and at least 50 percent is a match. Fresh checks bypass the one-day cache. Truncated listings soften a mismatch. [repo-site-check.ts 52–93](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/repo-site-check.ts#L52-L93) · [repo-site-check.ts 101–128](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/repo-site-check.ts#L101-L128)

**Pedicule** · analyzeRepository scores route and heading matches, brand, domain and deployment hints. The HTTP inspection call passes sitePages, hostname and brand. The optional siteAssets term receives no live asset list on this path. [content-routes.ts 101–112](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/content-routes.ts#L101-L112) · [index.ts 226–270](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/github/src/index.ts#L226-L270) · [repository.ts 269–330](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/repository.ts#L269-L330) · [repository.ts 673–692](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/repository.ts#L673-L692)

**Acceptance check** · Use identical website branding across two repos with different named assets. Compare insufficient, zero, intermediate and high asset overlap and a truncated tree.

**Related tests** · [repository.test.ts 58–114](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/repository.test.ts#L58-L114) · [repository.test.ts 157–170](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/repository.test.ts#L157-L170)

### 27.08 Wrong repository recovery

**Missing** · Recovery depends on another user selection. Any replacement must stay within already authorized scope and invalidate stale work.

**DispatchSEO** · findSiteRepo searches up to 15 eligible alternatives, requires a unique match and installer permission, updates the binding and requeues eligible blocked drafts. Added access can trigger recovery. [repo-site-check.ts 163–203](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/repo-site-check.ts#L163-L203) · [page.tsx 316–326](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/onboarding/page.tsx#L316-L326) · [route.ts 69–74](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/github/webhook/route.ts#L69-L74)

**Pedicule** · An unrelated selection is rejected. Recheck may disconnect it. Added repositories do not trigger an equivalent match-and-recover path. [content-routes.ts 105–112](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/content-routes.ts#L105-L112) · [content-routes.ts 218–235](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/content-routes.ts#L218-L235) · [github-routes.ts 183–200](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/github-routes.ts#L183-L200)

**Acceptance check** · Start with the wrong repo, then share one correct repo, then two matching repos. Confirm unique recovery or an explicit choice with no stale grants.

**Related tests** · No direct test identified in this review.

### 27.09 Folder-site discovery

**Missing** · A bare GitHub Pages address with an app served only below a repository path can stall before inspection.

**DispatchSEO** · resolveSitePath preserves a working root and considers same-host folders when the root does not answer. GitHub Pages has a dedicated preflight refusal. [site-root-resolve.ts 33–78](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/site-root-resolve.ts#L33-L78) · [page.tsx 308–315](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/onboarding/page.tsx#L308-L315)

**Pedicule** · Supplied folder URLs scope the crawl. The GitHub inspection receives a hostname and crawled pages, without a corresponding folder discovery procedure. [sites.ts 49–73](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/sites.ts#L49-L73) · [crawl.ts 64–89](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/website/crawl.ts#L64-L89) · [content-routes.ts 101–109](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/content-routes.ts#L101-L109)

**Acceptance check** · Compare a working root with a subfolder and a 404 root with only a valid repository folder. Preserve an existing verified scope.

**Related tests** · [crawl.test.ts 244–260](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/crawl.test.ts#L244-L260)

### 27.10 Monorepo root selection

**Different** · The local method covers native builds. Equivalent deployment-root selection across unusual workspace layouts needs evidence.

**DispatchSEO** · siteAppRoot checks root host markers, nested apps and packages and a unique conventional web directory. Ambiguous roots can block automatic routing. [hosted-rewrite.ts 382–397](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/hosted-rewrite.ts#L382-L397) · [publish-route-check.ts 176–183](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/publish-route-check.ts#L176-L183)

**Pedicule** · analyzeRepository groups application roots and selects by evidence score. Ties, incomplete trees and more than 24 roots require attention. [repository.ts 522–565](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/repository.ts#L522-L565) · [repository.ts 673–697](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/repository.ts#L673-L697)

**Acceptance check** · Inspect separate API, marketing and docs packages with competing markers. A unique deployment must select the actual site and a tie must block automation.

**Related tests** · [repository.test.ts 26–57](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/repository.test.ts#L26-L57) · [repository.test.ts 115–133](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/repository.test.ts#L115-L133)

### 27.11 Framework and deployment preview

**Partial** · Recognizing a framework does not establish a working build and preview route. Protected branches also need a distinct PR-only readiness outcome.

**DispatchSEO** · The layout and route checks use repository files, live-site hosting and existing article-store information to choose a publishing path. [repo-layout.ts 68–108](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/repo-layout.ts#L68-L108) · [hosted-rewrite.ts 421–457](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/hosted-rewrite.ts#L421-L457) · [publish-route-check.ts 130–157](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/publish-route-check.ts#L130-L157)

**Pedicule** · The report covers Next.js, Astro, Nuxt, SvelteKit, Vite and static HTML, with inferred package manager and deployment. Manual deployment, unknown framework and protected branches require attention. [repository.ts 170–207](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/repository.ts#L170-L207) · [repository.ts 484–521](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/repository.ts#L484-L521) · [repository.ts 693–723](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/repository.ts#L693-L723) · [repository.tsx 106–143](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/repository.tsx#L106-L143)

**Acceptance check** · Compare a protected default branch with an allowed PR flow, a manual static site and a framework deployed from a nested package.

**Related tests** · [repository.test.ts 115–133](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/repository.test.ts#L115-L133) · [repository.test.ts 171–220](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/repository.test.ts#L171-L220)

### 27.12 Source selection and redaction

**Different** · Inspect and model-share paths have different responsibilities. Verify that only permitted public-facing evidence reaches prompts, especially for shared monorepo files.

**DispatchSEO** · The repository reader excludes sensitive filenames and redacts source excerpts used to discover an article store. [repo-layout.ts 28–52](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/repo-layout.ts#L28-L52) · [blog-store.ts 1208–1247](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/blog-store.ts#L1208-L1247)

**Pedicule** · Tree inspection reads bounded approved blobs. The publication reader separately filters source paths and checks source text. [repository.ts 90–142](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/repository.ts#L90-L142) · [index.ts 168–209](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/github/src/index.ts#L168-L209) · [native-source.ts 23–55](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/github/src/native-source.ts#L23-L55) · [native-source.ts 86–125](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/github/src/native-source.ts#L86-L125)

**Acceptance check** · Use a repository containing public layout files, unrelated workspace files and synthetic credential markers. Inspect file selection and the exact model-facing inputs.

**Related tests** · [repository.test.ts 134–156](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/repository.test.ts#L134-L156) · [native-publication.test.ts 21–92](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/github/src/native-publication.test.ts#L21-L92)

### 27.13 Markdown collection detection

**Partial** · Unconventional sections can behave differently from DispatchSEO. Verify the selected directory and the rationale for requiring a new section.

**DispatchSEO** · scoreContentDirs excludes boilerplate and root files, ranks Markdown directories by count and name and supports frontmatter checks for less conventional locations. [repo-publish.ts 165–220](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/repo-publish.ts#L165-L220) · [repo-publish.ts 1135–1162](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/repo-publish.ts#L1135-L1162)

**Pedicule** · articleLayout recognizes common file layouts and page routes. pageSections uses linked sections and structured data. A recognized folder may still need verification against live pages. [repository.ts 333–385](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/repository.ts#L333-L385) · [repository.ts 387–468](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/repository.ts#L387-L468) · [index.ts 267–295](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/github/src/index.ts#L267-L295)

**Acceptance check** · Inspect a guides collection beside docs and a research-only dataset. Include a custom editorial folder and root README. Compare the selected destination and reason.

**Related tests** · [repository.test.ts 237–308](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/contracts/src/repository.test.ts#L237-L308)

### 27.14 Structured article stores

**Partial** · There is no equivalent independent scout lifecycle for uncertain, abandoned or stale recipes. Unsupported or changed storage needs a clear reinspection path.

**DispatchSEO** · scoutBlogStore starts with a consistent live article URL pattern and examines candidate files. ensureBlogStore caches a verified recipe and bounds retrying negative results. [blog-store.ts 1195–1225](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/blog-store.ts#L1195-L1225) · [blog-store.ts 1462–1487](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/blog-store.ts#L1462-L1487)

**Pedicule** · livePosts and discoverStore compare crawl articles with static files and literal JSON or TypeScript collections, recording supported keys, URL pattern and verified slugs. [article-storage.ts 27–84](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/github/src/article-storage.ts#L27-L84) · [article-storage.ts 165–231](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/github/src/article-storage.ts#L165-L231) · [index.ts 267–295](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/github/src/index.ts#L267-L295)

**Acceptance check** · Test nested JSON, a TypeScript collection, multiple matching sources, mixed route patterns and a collection changed after inspection.

**Related tests** · [article-storage.test.ts 24–87](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/github/src/article-storage.test.ts#L24-L87) · [article-storage.test.ts 89–114](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/github/src/article-storage.test.ts#L89-L114)

### 27.15 Occupied public routes and native setup

**Different** · GitHub-only operation should preserve a forwarded blog. The reviewed code does not prove every platform-specific rewrite is recognized or a native route can deploy.

**DispatchSEO** · The route dry run accounts for an existing blog, a supported store and a free second route before considering a hosted rewrite. [publish-route-check.ts 130–183](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/publish-route-check.ts#L130-L183) · [hosted-rewrite.ts 702–759](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/hosted-rewrite.ts#L702-L759)

**Pedicule** · Inspection reserves sections found in the app and selected rewrite files. A site needing a new article area can receive a model-proposed free native route. [rewrite-paths.ts 50–96](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/github/src/rewrite-paths.ts#L50-L96) · [index.ts 287–304](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/github/src/index.ts#L287-L304) · [site-intelligence.ts 123–144](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/site-intelligence.ts#L123-L144) · [site-intelligence.ts 176–217](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/src/site-intelligence.ts#L176-L217)

**Acceptance check** · Expose a forwarded blog, a specialist collection and one free candidate. Confirm the plan, canonical and build agree on a single untouched new route.

**Related tests** · [rewrite-paths.test.ts 29–83](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/github/src/rewrite-paths.test.ts#L29-L83) · [site-intelligence.test.ts 68–80](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/worker/tests/site-intelligence.test.ts#L68-L80)

### 27.16 Webhook revocation and reconnect

**Partial** · The old selection is lost on confirmed removal. Automatic recovery and old-grant invalidation should be tested together.

**DispatchSEO** · Verified deletion, suspension or per-repository removal clears the installation pointer while retaining the selected repository name for reconnect. [route.ts 17–35](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/github/webhook/route.ts#L17-L35) · [route.ts 56–89](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/api/github/webhook/route.ts#L56-L89)

**Pedicule** · The verified event deletes matching content connections by installation and repository ID. reset_launch invalidates the prior task. A transient read outage instead reports attention. [github-routes.ts 156–200](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/github-routes.ts#L156-L200) · [0034_content_onboarding.sql 26–49](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0034_content_onboarding.sql#L26-L49) · [content-routes.ts 143–158](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/content-routes.ts#L143-L158)

**Acceptance check** · Remove one of two repositories, repeat the event and suspend the installation. Verify scope, idempotence and absence of unauthorized restart on reconnect.

**Related tests** · [github.test.ts 16–48](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/tests/github.test.ts#L16-L48) · [index.test.ts 40–51](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/github/src/index.test.ts#L40-L51)

### 27.17 Local disconnect versus repository cleanup

**Different** · Preserve customer source and distinguish disconnecting a project from uninstalling an App on GitHub. The external installation may still authorize another project.

**DispatchSEO** · disconnectRepoFromProject has cleanup for managed pipeline files. The dashboard can show a validated repository name and up to four bounded warnings carried through a redirect. [pipeline-uninstall.ts 336–367](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/pipeline-uninstall.ts#L336-L367) · [repo-notice.ts 32–57](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/repo-notice.ts#L32-L57) · [layout.tsx 260–267](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/app/%28dashboard%29/layout.tsx#L260-L267)

**Pedicule** · The confirmation explains that the App remains installed. Disconnect clears cached options and removes the local connection. There is no DispatchSEO workflow pack to uninstall. [content-routes.ts 236–241](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/content-routes.ts#L236-L241) · [content.ts 108–112](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/src/content.ts#L108-L112) · [0034_content_onboarding.sql 26–39](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/migrations/0034_content_onboarding.sql#L26-L39) · [index.tsx 544–566](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/index.tsx#L544-L566)

**Acceptance check** · Disconnect while a launch is pending and check the other workspace, upstream files, installation and old tasks independently.

**Related tests** · No direct test identified in this review.

### 27.18 Repository credentials across deployment modes

**Different** · Retain App-only authorization for the web product. Manual repository URLs and shared fallback credentials would bypass the intended installation flow.

**DispatchSEO** · Cloud projects use the installation token when present. A failed exchange returns no token. A limited operator allowlist can authorize an instance token on projects without an installation. Manual repository entry and token-based commit checks belong to the self-hosted path. [github.ts 62–72](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/github.ts#L62-L72) · [github.ts 88–101](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/github.ts#L88-L101) · [repo-connect.ts 26–46](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/repo-connect.ts#L26-L46) · [repo-connect.ts 58–84](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/repo-connect.ts#L58-L84)

**Pedicule** · Pedicule checks the App installation and requests a short-lived token for a specific repository and operation. A configured installation and user selection are required. [repository-client.ts 67–92](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/github/src/repository-client.ts#L67-L92) · [repository-client.ts 145–169](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/github/src/repository-client.ts#L145-L169) · [content-routes.ts 97–112](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/content-routes.ts#L97-L112)

**Acceptance check** · Remove access to one repository from an installation serving two projects, leave the other active and recheck both. The removed repository must never be read through the other project or a developer token.

**Related tests** · No direct test identified in this review.

### 27.19 Verified automation readiness

**Partial** · Pedicule uses its own workers. The missing equivalent is distinguishing successful analysis from verified ability to execute a write-enabled workflow. Avoid requiring DispatchSEO-specific Actions files or labels.

**DispatchSEO** · For the repository workflow path, verifyPipelinePrereqs checks workflow files, labels, Actions permissions and disabled workflows. Reconciliation accepts a confirmed shipped page or requires evidence that setup ran plus a checked verdict without reported problems. [github.ts 506–544](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/github.ts#L506-L544) · [github.ts 555–578](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/github.ts#L555-L578) · [setup-path.ts 362–377](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/setup-path.ts#L362-L377) · [install-reconcile.ts 55–76](https://github.com/NeoZi12/dispatchseo/blob/3926fea583125148786e5f0df4cbe95847fe0dc5/src/lib/install-reconcile.ts#L55-L76)

**Pedicule** · Setup checks installation access and revalidates the repository before activation. openRepository checks contents and pull-request write permission when the requested purpose is publication. [content-routes.ts 147–158](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/content-routes.ts#L147-L158) · [content-routes.ts 243–253](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/api/src/content-routes.ts#L243-L253) · [index.tsx 143–150](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/apps/web/app/dashboard/content/index.tsx#L143-L150) · [repository-client.ts 145–159](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/github/src/repository-client.ts#L145-L159)

**Acceptance check** · Compare an accessible read-only App, a suspended grant, unavailable GitHub and a writable installation. Show the capability that is blocked in each case without writing a test branch as part of setup.

**Related tests** · [content.test.ts 721–750](https://github.com/karthiknadar1204/pedicule-revamp/blob/eb0211028e2b313f73226e0d75395ebec087c41b/packages/db/tests/content.test.ts#L721-L750)

[Back to all stages](README.md)
