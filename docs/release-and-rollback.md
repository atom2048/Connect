# Connect release and rollback

1. Record the Git commit, Vercel deployment, Worker version, Firebase authorized domains, and the exact Cloudflare DNS record before changes.
2. Run `npm run design:check`, `npm run media:release-gate`, and the matching browser and HTTP benchmark profiles. Inspect the Vercel Preview deployment and run smoke checks against the built artifact.
3. Deploy the Worker and frontend separately so each change can be verified. Use the existing Worker bindings, Firebase project, and Vercel project. Keep the old Vercel alias active. Verify `/api/health`, `/api/ai/status`, anonymous navigation, and the origin contract before testing authenticated operations.
4. Recheck HTML, TLS, the service worker, media, and session flows on both origins. Record which checks used a real account, an isolated fixture, or an anonymous session.

To roll back a frontend deploy, promote the last known-good Vercel deployment. At the start of the work this was `dpl_Hoc9dgnyewcQScUmfFu6DHGgtijV` on `242dc2a7d095b086f9b448dee17b1e0a3a2eb1e4`. After the upstream profile and notification updates, both aliases served `dpl_2xH9v6B2sJbUbbX7PFdMEPHDa8sx` on `8e884b5fb9195e19c96889cdcfe3d794f7a32c76`. Confirm the actual predecessor again before rollout. For the Worker, restore the last compatible version at 100% traffic. The pre-domain Worker version was `8647eb14-7af2-47b8-a2f7-52a708bd63ee`, and the domain-compatible configuration-only version is `e3d0ff0e-e62e-4fe0-87d6-a48109bae449`. Use the domain-compatible version when rolling back Worker code while keeping both origins open. App rollback does not restore data state in D1, R2, Firestore, or Durable Objects.

If the custom domain itself must be withdrawn, remove the `connect` CNAME and custom-domain assignment only after recording the impact on its users. Keep the legacy Vercel alias, old Firebase authorized domain, and existing resources. [Cloudflare version and deployment documentation](https://developers.cloudflare.com/workers/versions-and-deployments/)

## Release evidence for `898d483`

Vercel deployment `dpl_CsoTzGFdiCRhxDz8HA6419CtCcjL` serves both public domains. The registered rollback candidate was `dpl_2xH9v6B2sJbUbbX7PFdMEPHDa8sx`. Chromium, Firefox and WebKit passed the anonymous feed, login form, post detail and Ask AI dialog on both public domains. The production media verifier passed on both domains, including image fetch, video playback after reload and HTTP 206 responses. Real sign-in and private feature flows are outside that smoke scope.

The standalone Worker dry run completed 362 unit and contract tests and 19 browser tests. Cloudflare accepted the resulting bundle as version `102fc20c-9448-485b-a927-1e6903cadd6e`. Runtime bindings matched the active configuration. At 0% traffic an explicit version override passed D1 and R2 health, exact CORS responses for both production origins, and Firebase token validation for a dedicated user with ordinary permissions. The deployment moved through 5% to 100%. Cloudflare deployment `ae2b0f89-e1d7-48e7-9123-e2483c197f7f` serves the new version. Read-only authenticated checks passed without a version override on both production origins. Worker version `e3d0ff0e-e62e-4fe0-87d6-a48109bae449` remains at 0% for rollback. [GitHub release gate](https://github.com/atom2048/Connect/actions/runs/52727319452)

## Offline service worker release

Vercel deployment `dpl_8o1NzFLYiqdRnDMgFFMtTXKNe8zJ` on `1ff09266a0261818a08e5af2abb492380a1a2fbe` serves both public domains. Chromium verified an installed worker, offline navigation, reconnect, and restoration of the same path and hash on each origin. The Vercel rollback predecessor is `dpl_CsoTzGFdiCRhxDz8HA6419CtCcjL`. [GitHub release gate](https://github.com/atom2048/Connect/actions/runs/52731481532)

Dedicated ordinary accounts validated real Firebase login on both domains. A private image post was created and edited, the bookmark was toggled and restored, and the same content loaded on the other domain. The test post was removed and its only attachment returned a successful deletion response. A friendship between the two dedicated accounts was accepted and removed. The QR generated from the legacy origin used the official host.

## Friendship release

Vercel deployment `dpl_AxTGMfzTSPju8dQe8dBYErNxLnkR` on `d62e255445541fc663280e39b4942f76a0502299` was promoted to both domains. Its rollback predecessor is `dpl_8o1NzFLYiqdRnDMgFFMtTXKNe8zJ`. Two dedicated ordinary accounts completed a request, acceptance, reload and removal across the two domains. The private-thread check covered a like and unlike, a root comment and nested reply, and both comment deletions across the two domains. A scoped Firestore check verified the final absence of the synthetic post, comments and likes. [GitHub release gate](https://github.com/atom2048/Connect/actions/runs/52767373631)

## Firebase startup release

Vercel deployment `dpl_CzTZGUAuFbM43UXKeNQDwcMZtvjx` on `b73e8e96b8d74b3f3518fa4005d298b01943dc57` was promoted to both domains. Its rollback predecessor is `dpl_AxTGMfzTSPju8dQe8dBYErNxLnkR`. The GitHub release gate passed. The protected preview preserved email sign-in and signed-in state after reload, and the staged production root, health and service-worker endpoints returned 200 before promotion.

Dedicated ordinary accounts completed sign-in, session restoration after reload, and sign-out on each production origin. A friends-only post loaded for the second account on the other origin while their friendship was active. After removal, direct navigation showed the unavailable-post state. The fixture post and friendship were removed after the test.

## Active controls and quote releases

Vercel deployment `dpl_B9LTNkefvTZzoJ5gJD9BmPgWzz8Z` on `9427cb060f213ee927f1c21dfd60f3f85d304215` deployed the active-control icons and moved push subscription code out of guest startup. It preserved service worker registration, the signed-in push settings and offline recovery. The retired story feature and polls are outside current release scope. [GitHub release gate](https://github.com/atom2048/Connect/actions/runs/52776686892)

Vercel deployment `dpl_5uEdt6fHEpL72eiL3qGvDUaziAK9` on `d03d317e6291c159430f685ae44ee2c27469760f` uses current public quote sources in detail, search and profile views. Its rollback predecessor is `dpl_B9LTNkefvTZzoJ5gJD9BmPgWzz8Z`. Two dedicated users verified creation and the quoted source on the other production domain and on the author's profile. Both fixture posts were removed and their absence was verified. The local release gate passed 369 unit and contract tests and 19 browser tests. [GitHub release gate](https://github.com/atom2048/Connect/actions/runs/52778293330)

## Trending release

Both frontend domains serve Vercel deployment `dpl_BeKCha2qdgRGwy8bBwAXzpwAVnUK`, built from the source at `649490f6be6023ca7b589b7a7485fe49f13ad3ac`. The staged source matched all 298 uploaded tracked files. Guests and ordinary signed-in users saw up to ten recent public posts using the home feed layout on both domains. The rollback predecessor is `dpl_H8wwtfrzaqC3BKvgs6FQDSzLZcVC`. [GitHub release gate](https://github.com/atom2048/Connect/actions/runs/52821846037)

## Worker dependency release

Cloudflare deployment `767078ae-dcc9-4425-bf57-670217bf54e4` serves version `b2178f68-46f3-4154-b1ed-311d78ab33a4` at 100%. The uploaded bundle matched the dry-run artifact from `705d77def813bf0f2fe6b0aaef8536d20a1e99e2` and inherited all 24 bindings. The release gate passed 370 unit and contract tests and 19 browser tests. An isolated Wrangler run also verified Better Auth session creation, D1 access boundaries and R2 comment attachments.

The Worker passed read-only verification at 0% with an explicit version override and then served 5% before promotion. Both production origins passed the standard Firebase account checks, image loading and video playback with range responses after promotion. For a Worker rollback, move traffic back to `102fc20c-9448-485b-a927-1e6903cadd6e`, retained at 0%. [GitHub release gate](https://github.com/atom2048/Connect/actions/runs/52824426790)

## Author profile batch release

Both frontend domains serve Vercel deployment `dpl_B96VLoEyCiPYuHYy2jmjhXU7BbwK` built from `f34c6a8345e5b400a6ab57d1154ec092de422990`. All 298 staged source files matched the clean Git archive. Guest feed and trends used one projection request per list on both domains. A dedicated ordinary account opened trends and the author profile from both domains. Its rollback predecessor is `dpl_BeKCha2qdgRGwy8bBwAXzpwAVnUK`. [GitHub release gate](https://github.com/atom2048/Connect/actions/runs/52908569030)

## Worker public profile projection release

Cloudflare deployment `0757a89c-3286-4362-9c08-2f37931db9fc` serves Worker version `fd0654e9-78cc-4ed5-bffa-ad21b5a8ad15` at 100%. The uploaded bundle matched the local dry-run artifact from `37627f751c17dad42212f43fdd37255071d3e278`. All 24 bindings matched the predecessor. The 0% and 5% checks and post-release smoke tests covered ordinary Firebase access, D1/R2 health and the public profile response. Media verification passed on both frontend origins, including video range responses. Roll back to `b2178f68-46f3-4154-b1ed-311d78ab33a4`, retained at 0%. [GitHub release gate](https://github.com/atom2048/Connect/actions/runs/52910541891)

## Parallel feed request release

Both production domains were promoted to Vercel deployment `dpl_Hnh1pmbNCaJ6CytXLuUCiBtnatBH` built from `06ad5a5aecf92e4f8049f211515fb37cfb81ffa9`. All 299 staged source files matched the clean Git archive. The staged root, health and service worker returned HTTP 200. Both domains rendered ten trending posts before and after ordinary Firebase sign-in and loaded the Recommended and Friends tabs. The rollback predecessor is `dpl_B96VLoEyCiPYuHYy2jmjhXU7BbwK`. [GitHub release gate](https://github.com/atom2048/Connect/actions/runs/52911868887)

## Bottom navigation layout release

Both production domains serve Vercel deployment `dpl_H2a4AC6K2TcR8cJro44nJCjrUkfk` built from `541f9c6d84219d5dd8c8446d149b579e212ed39d`. All 299 staged source files matched the clean Git archive. The staged root, health and service worker returned HTTP 200 before promotion. Both production origins displayed ten trending posts before and after ordinary Firebase sign-in. The signed-in feed confirmed its navigation inset and the shared Material Symbols for search and compose. The rollback predecessor is `dpl_Hnh1pmbNCaJ6CytXLuUCiBtnatBH`. [GitHub release gate](https://github.com/atom2048/Connect/actions/runs/52949272201)

## Post metrics and current frontend release

Vercel deployment `dpl_A6Wg8H1VbSCaj2CNLszrz4MoBYa5` was already live on both domains when the metrics release was checked. Its core frontend source files matched local `dcfa6aecb9a85c7e151838e8b14898d1d567aacb`, which contains metrics commit `d3c3918274f50bb7328707d77d75d9c832c14d8a` and the newer comment count and Explore tab work. The separate metrics-only stage was not promoted. Both domains displayed ten trending posts in guest and ordinary Firebase sessions and switched between the two authenticated home tabs. [Metrics commit release gate](https://github.com/atom2048/Connect/actions/runs/52952920138)

## Timeline author projection release

Vercel deployment `dpl_6SZUFyWua6fyrofX95aFRtCLpNVw` serves both production domains, built from `e5297e6db94e21a5d917b36ff8b6bf5057dc6252`. All 305 uploaded source files matched the clean Git archive. The stage root, health endpoint and service worker returned HTTP 200. The integration preserves the comment count, Explore layout and Android media changes. The authenticated and guest production smoke passed on both domains. The rollback predecessor is `dpl_FMZUguP1Du8q1bnrundFXz2AT9dZ`. [GitHub release gate](https://github.com/atom2048/Connect/actions/runs/53001352915)

## Feed pagination and route cleanup release

Both production domains serve Vercel deployment `dpl_EuoRRHvmfNJL176xEJ98WC2Rknu9`, built from `74d983863ee4ca7ac7aa47ee02410fcb7cb827b2`. All 306 uploaded source files matched the clean Git archive, and the staged root, health endpoint and service worker returned HTTP 200. Both public origins passed Firebase sign-in, guest and signed-in trends, the authenticated home tab switch and the mobile Explore tab check. A separate browser fixture against the production frontend exercised 120 posts and verified memory cleanup after navigation. The rollback predecessor is `dpl_6SZUFyWua6fyrofX95aFRtCLpNVw`. [GitHub release gate](https://github.com/atom2048/Connect/actions/runs/53103778166)

## Profile module and startup JavaScript release

Vercel deployment `dpl_xCpSBU21cajcf7n3s2NfRMCNwQwb` on `0cb19256cabcb6a713dd244c5eac2a55d3512436` serves both production domains. All 307 uploaded source files matched the clean Git archive. The staged root, health endpoint and service worker returned HTTP 200. Both public origins passed Firebase sign-in, the Recommended and Friends tabs, guest and signed-in trends, the five-tab mobile Explore layout, and the signed-in profile check. The production browser did not request the deferred story module for these routes. The rollback predecessor is `dpl_EuoRRHvmfNJL176xEJ98WC2Rknu9`. The attachment paint measurement that runs outside the Vercel build environment passed separately in local Chromium. [GitHub release gate](https://github.com/atom2048/Connect/actions/runs/53175233447)

The browser gate passed the pagination test on retry. A local trace reproduced an unrelated development-server reload while Vite re-optimized dependencies. The fixture configuration now prebundles its dependencies and isolates its cache per worktree. The cold pagination test passed five consecutive local runs with that configuration.

Both domains also passed the same-origin PWA manifest check, offline fallback response, and recovery to ten trending posts when the connection returned. The production frontend loaded all 120 synthetic feed posts with correct focus and older-post links in Chromium, Firefox and WebKit.

## Full-object R2 read release

Cloudflare deployment `125c9b6e-acc2-4faa-91a9-b9f24b2cadc6` serves Worker version `c3d8a5b5-df6e-4acf-856e-a3220a2c2ba8` at 100%, built from `f7a7338c59a0205f509e2a83c76f7e0b2801710f`. The verified bundle upload retained all 24 bindings, runtime options, and handlers of the predecessor. The 0% override and 5% checks exercised D1 and R2 health, the two allowed origins, ordinary Firebase account authorization, byte-for-byte image responses, HEAD, valid ranges, and missing-object behavior. After promotion both frontend domains served the same media, played video with HTTP 206, and displayed Home, Explore trends and signed-in profiles. The direct signed-in Worker profile passed without an override. Roll back to `fd0654e9-78cc-4ed5-bffa-ad21b5a8ad15`, retained at 0%.

The local release gate passed. The GitHub run for the Worker commit failed on the 320 px Explore layout fixture in its Linux runner. [Worker commit GitHub run](https://github.com/atom2048/Connect/actions/runs/53260354248)

## Explore tab sizing release

Vercel deployment `dpl_FivD8M4Z6xVorTq5PAE8SZUwi3QM` serves both domains from `1ca3597de38a4db7d3d438915e619c1d555fa921`. All 307 uploaded source files matched the Git archive. The production stage returned HTTP 200 for the root, health endpoint and service worker. Its served stylesheet matched the Explore sizing and transition changes. The QR camera-denial fixture passed on retry in the production build.

The release gate checked all five labels and tap targets in Japanese and English at six widths. On both public origins, the real Explore route passed 320, 360, 390, 430, 520 and 768 px, including keyboard activation of News. At 320 px, the smallest measured tab was 44.1 px wide. Home, signed-in profiles and the five-post Trends list passed on both live origins. Roll back the frontend to `dpl_xCpSBU21cajcf7n3s2NfRMCNwQwb`. [GitHub release gate](https://github.com/atom2048/Connect/actions/runs/53262648510)

## QR image recovery release

Vercel deployment `dpl_B4kudYiKmczzsBfAYcPb6bN6BG2v` serves both domains from `1d0cfa0642f666b7518488903dbf19057ac45cb3`. All 307 uploaded source files matched the Git archive. The staged Friends bundle, D1 and R2 health response, and service worker passed verification. The production build passed 378 unit tests and 30 browser tests. The QR regression passed on its first attempt in that build and in five consecutive local runs.

With camera permission denied in the test browser, a dedicated signed-in account opened Explore, received a readable error for an invalid QR image, selected a valid image and reached the other dedicated account's profile. Each public origin accepted a profile QR URL using the other public origin. Both live origins showed five trending posts. Roll back the frontend to `dpl_FivD8M4Z6xVorTq5PAE8SZUwi3QM`. [GitHub release gate](https://github.com/atom2048/Connect/actions/runs/53292341168)
