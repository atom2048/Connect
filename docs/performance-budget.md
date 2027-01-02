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

Set `CONNECT_LCP_DIAGNOSTIC_MS` when running `scripts/measure-browser-production.mjs` to collect the candidate region, the first post insertion time and the first feed image's Element Timing entry after that observation window. The output includes viewport intersection area and decoded image availability. A loaded image with a missing paint entry has unverified paint timing. Comparisons that switch from a feed image to an earlier shell candidate require separate evidence about when the feed was painted.

`media:release-gate` checks the existing correctness and production health requirements. Browser and HTTP performance measurements are collected separately. The percentages above are program targets. Establish reproducible per-route budgets before making their CI thresholds release-blocking.

## Monthly operating cost

Use the last closed billing month to review the ¥100 target. Record the reporting period, currency, project or resource scope, credits, tax, and finalized charges for each provider. Use the invoice conversion to yen for charges in another currency. Identify any shared charges and record the allocation used. Keep invoice and account details in the private operations record.

| Provider | Evidence to collect |
| --- | --- |
| Vercel | Check the Connect project's team plan and billing history, including separately billed integrations. The January 2027 review confirmed Hobby and the billing API returned no charge statement. [Vercel Hobby](https://vercel.com/docs/plans/hobby) |
| Cloudflare | Check the finalized Workers, D1, and R2 charges with Billing Read. Filter GraphQL usage by Worker script, database, and bucket when reviewing resource changes. Record partial windows when retention limits coverage. [Workers metrics](https://developers.cloudflare.com/workers/observability/metrics-and-analytics/) · [D1 metrics](https://developers.cloudflare.com/d1/observability/metrics-analytics/) · [R2 metrics](https://developers.cloudflare.com/r2/platform/metrics-analytics/) |
| Google Cloud / Firebase | Open the linked billing account from the Connect project. In Reports, select the closed invoice month and group by project. Record the Connect row after credits and verify tax against the associated invoice. The January 2027 review verified the December project charge. [Cloud Billing Reports](https://docs.cloud.google.com/billing/docs/how-to/reports) |

December 2026 resource analytics were available for the production Worker, D1, and R2. Cloudflare billing access was unavailable during the review, so the combined monthly cost remains unverified. The [January R2 release](release-and-rollback.md#full-object-r2-read-release) reduced the number of R2 operations from two to one for a full-object cache miss served by the first candidate key. Review comparable post-release usage before attributing a change in monthly charges to that release.
