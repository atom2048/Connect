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
