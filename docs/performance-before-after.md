# Connect performance measurements

The baseline was production commit `242dc2a7d095b086f9b448dee17b1e0a3a2eb1e4`. The artifact comparison used `npm run build:artifact` in the same Windows checkout with Node 22.20.0 and the same dependency lockfile. Sizes below are Vite's reported compressed sizes, which can differ from CDN transfer sizes.

| Initial asset | Baseline | Candidate | Change |
| --- | ---: | ---: | ---: |
| Entry JS, minified | 660.88 kB | 642.09 kB | −2.84% |
| Entry JS, gzip | 198.24 kB | 194.41 kB | −1.93% |
| Entry CSS, gzip | 24.91 kB | 25.43 kB | +2.09% |

The entry JS target is 30%. The candidate defers the auth pages and Ask AI until the corresponding action or route. The initial bundle still includes the Firebase SDK and legacy feed and composer runtime. The artifact difference does not establish a change in full page transfer, since optional chunks may subsequently load.

## Anonymous baseline on the existing production origin

Chromium, three cold and three warm navigations per profile. LCP is the observed LCP up to the feed sampling point. The mobile profile emulates a small viewport, 4× CPU slowdown, 150 ms latency, and 1.5 Mbps downlink.

| Profile | Median LCP | Median FCP | Median CLS | Median JS transfer | Median API calls |
| --- | ---: | ---: | ---: | ---: | ---: |
| Desktop cold | 964 ms | 964 ms | 0 | 200,526 B | 4 |
| Desktop warm | 248 ms | 248 ms | 0 | 300 B | 4 |
| Mobile throttled cold | 3,944 ms | 3,944 ms | 0 | 200,526 B | 4 |
| Mobile throttled warm | 1,960 ms | 692 ms | 0 | 300 B | 4 |

In an independent eight-sample HTTP run, median/p95 TTFB was 21.7/284.5 ms for HTML, 123.5/215.2 ms for health, 284.3/390.1 ms for recommended feed, and 184.3/262.1 ms for search. The HTTP run used anonymous requests without cache. The feed response size and timings alone cannot establish signed-in feed performance.

Matched post-release field metrics, signed-in behavior, DB operation counts, video decode and dropped frames, and sustained heap measurements are pending.

## Baseline refreshed after the production update

Vercel served `8e884b5fb9195e19c96889cdcfe3d794f7a32c76` on both production aliases when these Chromium runs started. The same profiles supplied three successful cold and three successful warm samples each.

| Profile | Median LCP | Median FCP | Median CLS | Median JS transfer | Median API calls |
| --- | ---: | ---: | ---: | ---: | ---: |
| Desktop cold | 860 ms | 860 ms | 0 | 200,515 B | 4 |
| Desktop warm | 212 ms | 212 ms | 0 | 300 B | 4 |
| Mobile throttled cold | 4,236 ms | 4,236 ms | 0 | 200,515 B | 4 |
| Mobile throttled warm | 856 ms | 856 ms | 0 | 300 B | 4 |

Use this refreshed baseline for comparisons with a production release built on `8e884b5`. The previous table remains evidence for the first candidate.

## Production release on both domains

Vercel deployed `898d483b9fa08294428dcf070d21b2cbed2c3f40` on the same aliases. This comparison uses the existing Vercel origin for both runs. Three cold and three warm navigations succeeded per profile before and after. At this sample size the nearest-rank p95 equals the maximum.

| Profile | Median LCP before → after | LCP min / p95 before → after | Median JS transfer before → after | Median API calls before → after |
| --- | ---: | ---: | ---: | ---: |
| Desktop cold | 860 → 636 ms | 672 / 3,968 → 416 / 1,508 ms | 200,515 → 197,752 B | 4 → 4 |
| Desktop warm | 212 → 212 ms | 208 / 224 → 192 / 292 ms | 300 → 300 B | 4 → 4 |
| Mobile throttled cold | 4,236 → 3,452 ms | 3,812 / 4,240 → 3,268 / 3,644 ms | 200,515 → 197,752 B | 4 → 4 |
| Mobile throttled warm | 856 → 744 ms | 784 / 1,896 → 740 / 808 ms | 300 → 300 B | 4 → 4 |

Cold mobile median LCP fell 18.5% in this sample. It remains 952 ms above the 2.5 s target. Cold JavaScript transfer fell 1.38%. The median sampled CLS was zero across all four release profiles. The sampled median blocking time on cold mobile increased from 1,297 to 1,563 ms. Its observation window ends when the feed becomes visible. A Lighthouse TBT measurement and field Web Vitals are still needed.

The release HTTP sample recorded median/p95 TTFB of 13.6/223.1 ms for HTML, 44.6/69.6 ms for health, 117.0/241.3 ms for recommended feed, and 100.9/170.7 ms for search. Network path and backend workload were uncontrolled. These figures describe the sample run and do not attribute the variation to the frontend changes.

## Firebase startup requests

A cold anonymous Chromium mobile comparison used the same loopback relay for two protected Vercel previews. The preview on `d62e255` requested two Google API scripts and the Firebase Auth iframe in each of three runs. The preview on `b73e8e9` made zero requests to these endpoints in all three runs. The observation window ended 3.5 seconds after the feed appeared. Email sign-in and session restoration after reload passed in the candidate preview using a dedicated ordinary Firebase account. The browser persistence fallback order is preserved.

Lighthouse 13.9.1 measured three cold anonymous navigations on the legacy production URL immediately before and after the startup release. Both sets used the same Chromium installation, mobile viewport and simulated throttling. At three samples, the nearest-rank p95 equals the maximum.

| Metric | Before median | After median | Before min / p95 | After min / p95 |
| --- | ---: | ---: | ---: | ---: |
| LCP | 4,520 ms | 3,804 ms | 4,164 / 4,584 ms | 3,259 / 3,897 ms |
| TBT | 2,986 ms | 2,330 ms | 2,458 / 3,171 ms | 2,073 / 2,890 ms |
| CLS | 0 | 0 | 0 / 0 | 0 / 0 |

Median LCP fell 15.8% and median TBT fell 22.0% in this sample. The results are lab measurements. Field INP and the remaining latency, memory and video performance targets are still unverified.

## Batch author profile projections

Anonymous Chromium ran three cold and three warm feed navigations per device profile on the legacy production origin before and after deployment. Every sample rendered 13 posts. The author projection went from three requests to one in every sample. Same-origin API calls fell from four to two. A separate live check used the same three authors and measured six individual-query invocations versus one batch query from `X-Connect-Db-Reads`. The header counts invocations in the Worker query helper. Firestore author reads were outside that comparison.

| Profile | Median LCP before → after | LCP min / p95 before → after | Median observed blocking before → after |
| --- | ---: | ---: | ---: |
| Desktop cold | 576 → 412 ms | 548 / 620 → 384 / 488 ms | 232 → 175 ms |
| Desktop warm | 244 → 964 ms | 220 / 308 → 212 / 968 ms | 0 → 0 ms |
| Mobile throttled cold | 3,760 → 3,360 ms | 3,664 / 3,968 → 3,224 / 3,576 ms | 2,015 → 1,510 ms |
| Mobile throttled warm | 664 → 548 ms | 640 / 692 → 520 / 572 ms | 188 → 173 ms |

At three samples, the nearest-rank p95 equals the maximum. Cold median JavaScript transfer was 192,773 B before and 192,750 B after. The desktop warm LCP sample increased at the feed-ready cutoff. The follow-up below identifies the elements measured at that cutoff. These lab runs do not establish field LCP, INP or an overall database savings percentage.

The follow-up Worker release honors `includePosts=false` on single-profile requests. The same public metadata path reported one D1 query invocation after deployment, down from two before deployment. The default profile timeline still includes its posts. This saves a query on single-profile projection reads and is separate from the batched-list measurements.

## Identifying the LCP element

The first desktop warm measurements stopped when the feed became visible. In a follow-up on production frontend `f34c6a8`, two of five desktop warm samples recorded the guest call-to-action paragraph at 244–248 ms. The other three recorded a post image at 960–996 ms. The samples with similar early rendering times contained different LCP elements, so the earlier desktop warm results cannot establish a regression in image loading.

A separate run on the same release observed the page for 1,500 ms after the feed appeared. All 20 samples then recorded a post as the LCP candidate. The script records the candidate category, element type, size, and content/profile request timings without retaining post text, author identifiers or media URLs.

| Anonymous Chromium profile | Median LCP | LCP min / p95 | Samples |
| --- | ---: | ---: | ---: |
| Desktop cold | 1,988 ms | 1,968 / 2,200 ms | 5 |
| Desktop warm | 1,052 ms | 912 / 1,084 ms | 5 |
| Mobile throttled cold | 9,316 ms | 9,116 / 10,620 ms | 5 |
| Mobile throttled warm | 2,972 ms | 2,480 / 3,188 ms | 5 |

At five samples, the nearest-rank p95 equals the maximum. The additional observation window has a different cutoff from the feed-ready measurement. Mobile cold image rendering remains above the LCP target in this lab profile.

Four additional cold mobile Chromium runs on production frontend `06ad5a5` all identified the first post’s image as LCP. The browser began requesting that same-origin WebP 824–1,094 ms after the content response completed. The response transferred approximately 30 kB. This identifies delayed request discovery alongside startup and rendering work.

### Leading image preload experiment

Four alternating mobile cold navigations per variant compared protected preview `06ad5a5` with `77dada8` through the same loopback relay and the same browser network and CPU throttling. Every navigation rendered 13 feed posts and measured the first post image as LCP.

| Metric | Baseline median | Preload median | Baseline min / p95 | Preload min / p95 |
| --- | ---: | ---: | ---: | ---: |
| Time from content response end to image request start | 825 ms | 31 ms | 783 / 940 ms | 10 / 38 ms |
| LCP | 10,396 ms | 10,470 ms | 9,932 / 10,536 ms | 9,540 / 10,804 ms |

Each navigation requested the image once. A separate Data Saver check confirmed the browser used its regular image request. The preload reduced request discovery time, while the measured LCP showed no improvement. The relay adds overhead, so these absolute values cannot be compared with direct production samples. The experiment stayed in Preview and was removed from the branch's release candidate.

## Start authenticated feed content alongside ranking

Release `06ad5a5` starts the authenticated content request while relationship and ranking requests are in progress. The content endpoint still authorizes the request and the client applies the same tab filter and ranking to the results.

Five warm authenticated Chromium navigations on the legacy production origin were measured before and after release with the same ordinary account, 390 × 175 viewport, 150 ms network latency, 1.5 Mbps down and 750 Kbps up. Every sample rendered 13 posts.

| Time from navigation | Before median | After median | Before min / p95 | After min / p95 |
| --- | ---: | ---: | ---: | ---: |
| Content request start | 1,045 ms | 656 ms | 998 / 1,071 ms | 643 / 671 ms |
| Content response complete | 1,706 ms | 1,332 ms | 1,685 / 1,831 ms | 1,311 / 1,354 ms |
| First feed post visible | 2,742 ms | 2,242 ms | 2,483 / 2,796 ms | 2,229 / 2,264 ms |

Median feed readiness fell 18.2% in these sequential production lab runs. After release, both production origins also rendered ten trending posts in a guest session and after login, and both switched between the Recommended and Friends feed tabs. These results do not measure field LCP or latency for all accounts.

## Move bottom navigation measurement out of feed startup

Chromium CPU sampling on the legacy production origin attributed 949–1,107 ms of sampled time before the anonymous content request to the bottom navigation's synchronous layout callback in three throttled cold runs. The application now batches resize and visibility events into one pending animation frame, reads geometry once and writes only changed inset values. The visible bar keeps its declared 68 px minimum height, independent of the measured height used for content padding.

Five alternating cold navigations per variant compared previews `557f3d7` and `541f9c6` through the same loopback relay. Chromium used a 390 × 844 viewport, 4× CPU throttling, 150 ms network latency, 1.5 Mbps down and 750 Kbps up. Every run displayed 12 posts and identified the first post image as LCP.

| Metric | Before median | After median | Before min / p95 | After min / p95 |
| --- | ---: | ---: | ---: | ---: |
| Route resolution to feed request | 722 ms | 22 ms | 608 / 804 ms | 4 / 64 ms |
| Content request start | 6,009 ms | 5,368 ms | 5,952 / 6,691 ms | 5,180 / 5,635 ms |
| First feed post inserted | 8,584 ms | 8,015 ms | 7,985 / 9,988 ms | 7,467 / 8,556 ms |
| LCP | 9,916 ms | 9,564 ms | 9,472 / 11,900 ms | 8,832 / 9,976 ms |

The preview timing includes relay overhead. The browser regression test verified that the reserved inset tracks visibility, resizing and the real navigation geometry. A standard Firebase account also verified the new shared Material Symbols in the Explore search field and compose button, and saw ten trending posts.

Five cold runs per release were repeated directly on the legacy production origin with the same throttling profile. The application was in the guest state, each run displayed 12 posts, and the first post image was the LCP element in all ten runs.

| Metric | Before median | After median | Before min / p95 | After min / p95 |
| --- | ---: | ---: | ---: | ---: |
| Route resolution to feed request | 1,199 ms | 22 ms | 895 / 1,238 ms | 5 / 51 ms |
| Content request start | 4,949 ms | 3,073 ms | 4,162 / 5,123 ms | 2,569 / 3,901 ms |
| First feed post inserted | 6,949 ms | 5,945 ms | 5,949 / 8,034 ms | 4,541 / 6,116 ms |
| LCP | 9,360 ms | 7,588 ms | 8,140 / 10,748 ms | 6,096 / 8,028 ms |

Median LCP fell 18.9% in these sequential lab runs. The mobile result remains above the target and cannot be used as a field percentile.

### Offscreen feed styling experiment

Four cold mobile Chromium runs per variant compared the current feed against an injected `content-visibility: auto` rule for cards after the first two, with the same 390 × 844 viewport and throttling profile. Both variants blocked Firestore transport during the experiment. All runs displayed 12 posts, and the deferred cards still supported scrolling and keyboard focus.

| LCP | Current styles | Offscreen styling |
| --- | ---: | ---: |
| Median | 4,658 ms | 4,602 ms |
| Min / p95 | 4,352 / 7,860 ms | 3,868 / 4,984 ms |

At four runs the nearest-rank p95 is the maximum. The largest baseline sample received the content response more than three seconds later in navigation than the other baseline samples. The small median difference and request variance did not establish a repeatable rendering improvement. The experiment was not shipped.

## Post metrics traffic and consistency

Commit `d3c3918` skips metrics work for guests. Authenticated views and profile clicks write the event and counter in one Firestore batch. A successful batch still has two document writes. The view path removes the prior denied event read, and repeating the same view on the same UTC date cannot apply the counter twice with the current create-only event rule.

The Auth and Firestore emulators ran the repository rules against synthetic posts and users. A public post recorded one view and one profile click. A duplicate view, unauthenticated activity, and an ordinary account's attempts on a private post did not increment its counters.

On the legacy production release before the change, three guest desktop navigations attempted five Firestore requests each during the 1.6-second observation window, with all Firestore requests intercepted. The current production frontend rendered the feed and trends on both domains with the same interception. The remaining observed Firestore activity was a profile read, with no view or profile-click event traffic observed. The public feed changed from 12 to 11 posts between releases, so this check is about request types and is outside the matched latency comparisons.

The authenticated home also starts author profile resolution while the existing viewer-state request is still pending. The existing timeouts and fallbacks remain in place. Authenticated home and trends passed on both domains. This change did not establish a new latency baseline or a billing total.

## Composer attachment previews

A Windows Chromium lab run compared the old composer at `06ad5a5` with the immediate-preview implementation. The test selected the same synthetic 1600 × 1200 JPEG ten times per version after one warm-up. A capture-phase file-input listener marked selection. A mutation observer recorded when the image entered the DOM and annotated it for the browser's Element Timing API, which supplied the paint timestamp.

| From the picker change event | Before | After |
| --- | ---: | ---: |
| Image-only selection to paint, median | 181.5 ms | 110.4 ms |
| Image-only selection to paint, p95 | 198.5 ms | 215.6 ms |
| Video selected before the image, image inserted into the DOM | 11.7 ms | 2.7 ms |
| Video selected before the image, image painted | 198.4 ms | 179.7 ms |

The mixed selection was measured once per version. The application produced its preview element in a few milliseconds, and four of ten updated image-only samples painted within 100 ms. Browser decode and frame scheduling limited the paint results. Chrome with Android emulation and WebKit with iPhone emulation passed the picker and attachment tests. Native chooser presentation depends on the device and browser and was not tested on physical phones.

## Reuse complete timeline author projections

Three alternating cold mobile Chromium runs compared the current production frontend and the integration preview using the same loopback relay and throttling. All runs rendered 11 home posts and 11 avatars. The baseline made five Firestore network requests per navigation. The preview made zero. The preview also displayed ten trending posts and ten avatars after an ordinary Firebase sign-in.

| Metric | Current median | Preview median | Current min / p95 | Preview min / p95 |
| --- | ---: | ---: | ---: | ---: |
| Content response to first post insertion | 2,202 ms | 877 ms | 1,157 / 2,472 ms | 361 / 1,422 ms |
| Profile projection response to insertion | 761 ms | 128 ms | 740 / 827 ms | 125 / 159 ms |
| Navigation to first post insertion | 8,100 ms | 7,375 ms | 8,004 / 8,228 ms | 7,296 / 8,349 ms |

At three runs p95 is the maximum. These are preview and relay measurements. The fallback for missing, incomplete or slow Worker profiles is covered by local tests. The measurement excludes unrelated Firestore flows, field LCP and billing totals.

Direct cold guest runs on the legacy production origin compared the Android media release with the integrated author release. Each side used three Chromium navigations with the same 390 × 844 viewport, 4× CPU throttling, 150 ms latency, 1.5 Mbps downstream and 750 Kbps upstream. Each navigation rendered 11 posts and 11 avatars. The first post image was the LCP element throughout.

| Metric | Before median | After median | Before min / p95 | After min / p95 |
| --- | ---: | ---: | ---: | ---: |
| Navigation to first post insertion | 5,401 ms | 4,102 ms | 5,012 / 5,936 ms | 3,923 / 4,140 ms |
| Profile projection response to insertion | 834 ms | 172 ms | 720 / 842 ms | 171 / 205 ms |
| LCP | 7,452 ms | 5,440 ms | 7,080 / 8,368 ms | 5,440 / 5,580 ms |
| Browser Firestore resource entries | 4 | 0 | 4 / 4 | 0 / 0 |

Median LCP fell 27.0% in these lab runs and remains above the target. Browser request counts are separate from billed Firestore document reads. Both live origins also displayed 10 trending posts before and after ordinary Firebase sign-in and kept all five Explore tabs on one row at 390 px.

## Feed pagination and route cleanup

The feed now resumes its intersection observer after a successful page load and disconnects it on navigation. Pruning retains a card that contains focus or is playing a video. Route cleanup drops the old feed container, post data and video observers.

A Chromium fixture loaded 12 pages and 120 synthetic posts. It retained 100 full cards, kept keyboard focus and provided links to the older posts. On the compiled production frontend, a same-document transition to Explore reduced the measured DOM node count from 12,547 to 321 after garbage collection. Requests for the synthetic fixture were intercepted in the browser.

A short local comparison on 4× CPU throttling used two complete feed-to-Explore cycles per release. After the second cycle, retained nodes fell from 27,115 to 658 and JavaScript heap fell from 8,586,348 to 6,018,188 bytes. The separate 30-minute comparison follows. This result describes post-navigation retention in the fixture and is separate from field memory and dropped-frame measurements.

### Thirty-minute browsing sessions

Two local Chromium sessions compared `04a2703` and `74d9838` using the same synthetic feed, 390 × 844 viewport and 4× CPU throttling. Both ran for 30 minutes and completed 30 cycles. Each cycle loaded 120 posts, verified 100 full cards, navigated to Explore in the same app, and sampled retained resources after garbage collection.

| Retained resource after leaving Home | Before median | After median | Before range | After range |
| --- | ---: | ---: | ---: | ---: |
| DOM nodes | 27,115 | 658 | 27,115–27,116 | 658–659 |
| JavaScript heap | 8,936,256 B | 6,386,172 B | 8,889,888–8,960,464 B | 6,385,532–6,391,388 B |
| JavaScript listeners | 1,574 | 70 | 1,572–1,574 | 70–72 |

The table uses the last five completed cycles from each session. The median retained JavaScript heap fell 28.5% in this fixture, below the 30% target. The measurements cover guest feed-to-Explore navigation. They leave field memory, signed-in long sessions and dropped-frame targets unverified.

## Early feed startup experiment

Commit `61021a9` started the first feed request after Firebase settled the browser's initial authentication state. The UI reused the result for the same account and first-page request. The preview verified one authenticated feed request after reload, no speculative feed request on a direct Explore entry, and ten trending posts.

The previews were compared through the same loopback relay with five alternating cold guest navigations per variant. The Chromium profile used a 390 × 844 viewport, 4× CPU throttling, 150 ms network latency, 1.5 Mbps downstream and 750 Kbps upstream. Each sample showed 11 posts and measured the first post image as LCP.

| Median from navigation | Production baseline | Startup preview |
| --- | ---: | ---: |
| First content request | 5,410 ms | 4,717 ms |
| First post insertion | 7,174 ms | 7,226 ms |
| LCP | 8,648 ms | 8,620 ms |
| JavaScript resources | 1 | 12 |

Three alternating cold runs per variant on locally served gzip-compressed builds and the same synthetic API fixture also started the feed request earlier (2,159 → 1,831 ms). First post insertion increased from 3,786 to 4,889 ms and median LCP increased from 4,412 to 5,736 ms. The earlier request did not establish a repeatable improvement in what users see. The experiment stayed in Preview. The required GitHub gate also reported a mobile Explore layout failure at 360 px in its runner, while the same targeted tests passed locally and the Vercel preview built. [Experimental GitHub gate](https://github.com/atom2048/Connect/actions/runs/53135088834)

## First guest feed author response experiment

Commit `92e2656` added an optional public author projection to the first guest feed response. The browser used it when the projection covered all required authors with migrated avatars. The existing profile lookup remained available when the Worker request timed out or returned incomplete data.

Three alternating cold Chromium navigations per variant used the same loopback relay, 390 × 844 viewport, 4× CPU throttling, 150 ms network latency, 1.5 Mbps downstream and 750 Kbps upstream. Each navigation rendered 11 posts and 11 migrated avatars. No browser Firestore requests occurred in the samples.

| Measurement | Production baseline | Author response preview |
| --- | ---: | ---: |
| Median first post insertion | 6,388 ms | 6,857 ms |
| Median observed LCP | 7,464 ms | 8,012 ms |
| Navigations with a separate profile request | 3 of 3 | 2 of 3 |

The preview passed the release gate and a signed-in Home and Explore check. The preview remained unpromoted because the browser saved a request in one run and first post insertion was slower in all three comparisons. [Experimental GitHub gate](https://github.com/atom2048/Connect/actions/runs/53136593078)

## First guest feed image experiment

Commit `5e4287a` started fetching a same-origin post image during profile enrichment when the first guest feed post had an eligible image. A preload link in the earlier revision fetched the same image twice in WebKit. Starting the regular image request early removed the duplicate. Compiled local cases in Chromium, Firefox and WebKit verified single image retrieval, text-only feed rendering, and navigation to Explore during pending profile resolution.

Five alternating cold guest navigations per variant compared the production release with Preview through the same loopback relay. The Chromium profile used a 390 × 844 viewport, 4× CPU throttling, 150 ms latency, 1.5 Mbps downstream and 750 Kbps upstream. Each sample rendered 11 posts and 11 avatars, retrieved the lead image once and identified that image as LCP. Preview also rendered five trending posts after sign-in.

| Median from navigation | Production baseline | Image preview |
| --- | ---: | ---: |
| First post image request start | 7,665 ms | 7,431 ms |
| First post image response end | 8,566 ms | 8,353 ms |
| First post insertion | 7,665 ms | 7,792 ms |
| LCP | 9,648 ms | 9,828 ms |

The preview's content request took longer under this relay profile (median 516 → 1,886 ms). Image completion was earlier in all five pairs, while LCP was later in four. In five matched runs per release on local production builds with a delayed profile fixture, the median image request started at 7,004 → 4,171 ms while LCP remained 7,832 → 7,840 ms. The experiment stayed in Preview because neither comparison showed a repeatable improvement in the timing of visible content. [Experimental GitHub gate](https://github.com/atom2048/Connect/actions/runs/53172933735)

## Startup layout and profile module deferral

The Windows Chromium trace used a 390 × 844 viewport, 4× CPU throttling, 150 ms latency, 1.5 Mbps downstream and 750 Kbps upstream on the legacy production origin. Two traces showed 1.08–1.14 seconds of layout around the initial shell and 1.21–1.25 seconds after the feed DOM was inserted. Moving the viewport read out of the hidden-navigation branch did not eliminate the long task. The median of the longest task in five alternating local fixture runs was 1,188 ms before that experiment and 1,189 ms after, so the change was discarded.

In a browser-only diagnostic on the same production origin, Chromium reported Noto Sans JP for the Japanese text in both control runs and Yu Gothic for both substitution runs. The first major layout event took 960–1,162 ms with Noto Sans JP and 670–700 ms with Yu Gothic. This measured the local Windows font installed in the runner. Other platforms, typography and wrapping require verification before considering a stylesheet change.

Commit `0cb1925` deferred existing profile-only compatibility code to a separate chunk. The initial production build fell from 193.05 to 185.37 kB gzip, a 4.0% reduction for that chunk. Three alternating Chromium runs per variant through a protected preview relay received 635,495 → 611,589 uncompressed JavaScript bytes and loaded no story chunk for Home or a normal signed-in profile. Each guest run rendered 11 posts and 11 avatars. The preview rendered five trending posts and opened the account's profile after sign-in.

Median preview LCP was 8,880 → 8,704 ms, while median post insertion was 7,227 → 7,282 ms. The corresponding local fixture LCP was 6,460 → 6,496 ms across three alternating runs per variant. These comparisons establish the change in startup payload. The timing samples do not establish a repeatable change in LCP. [GitHub release gate](https://github.com/atom2048/Connect/actions/runs/53175233447)

Four direct cold mobile navigations before promotion and four after promotion on the legacy public origin each rendered 11 posts and 11 avatars. Startup JavaScript transfer fell from 195,429 to 188,007 bytes in every run. Median LCP was 5,304 → 5,356 ms and median first post insertion was 3,798 → 3,921 ms. The direct lab runs establish a 3.8% transfer reduction for this release. The mobile LCP target remains open.

## Feed layout and paint diagnostics

Browser-only experiments on the legacy production origin used the Windows Chromium mobile profile and rendered 11 posts in every sample. Disabling font kerning and ligatures, or placing Segoe UI first for Latin glyphs, gave median LCP of 5,232 and 5,228 ms respectively across three samples each. The control median was 5,032 ms. Chromium continued to use Noto Sans JP for the Japanese call to action.

Three further alternating runs per variant isolated `contain: layout style` on Home cards. Chromium reported the feed image as the final LCP candidate in all control runs and the guest call to action in all containment runs. Reported median LCP fell from 5,072 to 3,328 ms, but all containment LCP entries occurred before post insertion. The first feed image loaded with the same dimensions and position in both variants. The independent image paint entry was present in all three controls and absent in all three containment runs. The change was discarded because these samples compared different content and did not establish earlier image paint.

A separate browser-only DOM experiment inserted the first four cards and attached the remaining seven after one paint opportunity. All six samples showed 11 posts after the second insertion and reported the same type of lead image as LCP. Control median and p95 were 5,040 and 5,256 ms, with a 5,032–5,256 ms range. The staged median and p95 were 4,980 and 5,088 ms, with a 4,832–5,088 ms range. One staged run had a later image paint than its paired control. These samples did not support changing the production rendering path.

The extended browser script completed 12 desktop and mobile cold/warm runs on each public origin. On the official origin, the first image's paint entry matched the final feed LCP in all 12 runs. For the three mobile cold runs, median post insertion and image paint were 3,878 and 5,156 ms. For the three warm runs, the corresponding medians were 1,332 and 3,884 ms. All six mobile runs transferred 110,442 bytes for the first image. The median interval from request start to response end was 872 ms cold and 2,538 ms warm, so the warm samples spent most of the remaining interval waiting for the image response.

Three alternating warm mobile runs per variant on the legacy origin compared the current image priorities with lower priority on subsequent post images. Control and experimental median image paint were 3,948 and 3,836 ms. The respective ranges were 3,800–4,028 and 3,736–4,000 ms. The first image received its first byte 171–203 ms after request start across all six runs. The body then took 2,127–2,533 ms to finish. The variant was slower in one pair and the transfer stayed at 110,442 bytes in every run. The comparison did not support releasing an image priority change.

## Full-object R2 media reads

Commit `f7a7338` reduced the ordinary first-key full-object path from one R2 HEAD plus one GET to one GET. The GET supplies metadata and bytes together. HTTP HEAD and byte-range requests still use object metadata. The Worker authorizes the request before reading R2, and retains the existing cache directives and media bytes. Both R2 calls count as Class B operations. This confirms one fewer operation on the ordinary path. The billing total remains unverified. [R2 Workers API reference](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/) [R2 pricing](https://developers.cloudflare.com/r2/pricing/#class-b-operations)

Five alternating direct Worker requests per version compared the same public image and verified identical bytes. Median time to headers was 797 → 622 ms. Median full response time was 852 → 673 ms. Full-response ranges were 799–962 ms before and 614–1,211 ms after, with the maximum serving as nearest-rank p95 in each five-sample set. This establishes a lower median for the sampled object. It leaves browser LCP, population p95, and other objects unverified by this comparison.

## Bottom navigation observation experiment

Three cold guest traces of the QR recovery release on the official origin found 1,594–2,632 ms of layout work inside a frame callback that reads the bottom navigation rectangle. The feed then caused a separate 1,699–2,480 ms layout. These Chromium traces used a 390 × 844 viewport, 4× CPU throttling, 150 ms latency, 1.5 Mbps downstream, and 750 Kbps upstream.

Five alternating cold runs per variant compared production-mode builds served locally with the same 11 synthetic posts, image, author, and simulated API delays. The candidate at `35d453b` used the browser's measured border-box size from `ResizeObserver`. All ten runs recorded the lead feed image as the LCP element. Route and viewport inset checks passed, as did the branch's release gate. [GitHub release gate](https://github.com/atom2048/Connect/actions/runs/53295561985)

| Lab metric | Baseline | ResizeObserver |
| --- | ---: | ---: |
| Synchronous navigation rectangle reads per run | 2 | 0 |
| First post insertion, median | 8,906 ms | 9,697 ms |
| Lead feed image LCP, median | 10,644 ms | 11,632 ms |
| Lead feed image LCP, min / p95 | 10,168 / 11,424 ms | 10,652 / 12,068 ms |

The lead image painted later in each matched pair. The candidate was discarded before production promotion. The browser diagnostic now records the start and duration of each reported long task so it can be aligned with post insertion and image paint. A second direct lab run on the official origin captured those timings in 12 cold and warm navigations with nine posts. For the three cold mobile runs, the median first-post insertion was 7,595 ms and median lead-image paint was 11,028 ms. Field LCP, INP, and CLS remain unverified. The December 2026 count in the existing Cloudflare RUM table was zero, and the public PageSpeed Insights API returned a quota error for both production origins. [CrUX reporting windows](https://developer.chrome.com/docs/crux/methodology/tools)
