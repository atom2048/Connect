# Connect performance budget

| Metric | Target |
| --- | --- |
| Field LCP / INP / CLS | ≤ 2.5 s / ≤ 200 ms / ≤ 0.1 at p75 |
| Lab TBT | ≤ 200 ms under the documented profile |
| Startup JavaScript transfer | 30% below the comparable baseline |
| Main-interaction API calls / DB reads / API p95 | 40% / 30% / 30% below baseline |
| Long-session heap / dropped frames | 30% / 50% below baseline |
| Optimistic and warm visual response | ≤ 100 ms |
| Operating cost | At or below the existing budget, targeting ¥100/month |

Report cold and warm results independently. Retain every result from the same profile and report the median, p95, and spread. Compare transfer bytes with transfer bytes and test the same number of items, viewport, user state, requests, and interactions. An asset savings figure cannot stand in for an LCP or interaction improvement.

`media:release-gate` checks the existing correctness and production health requirements. Browser and HTTP performance measurements are collected separately. The percentages above are program targets. Establish reproducible per-route budgets before making their CI thresholds release-blocking.
