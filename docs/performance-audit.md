# Connect production paths and performance audit

The Vercel project `sns-app` served GitHub `master` at `242dc2a7d095b086f9b448dee17b1e0a3a2eb1e4` at the start of this review. `vercel.json` runs `build:vercel`, which gates `build:artifact`. `vite.config.vercel-connect.ts` sets `legacy` as the Vite root. `legacy/index.html` starts `src/main.ts`, the hash router, legacy page modules, and the shared stylesheet. `src/react` and `mobile` are separate clients.

| Surface | Current path |
| --- | --- |
| Sign-in and account recovery | Firebase Authentication and the legacy authentication routes |
| Feed, post detail, profile, search | Legacy route modules with Firebase and the same-origin Worker proxies |
| Composer, reactions, comments, drafts, publish scheduling | Legacy composer and Firestore flows, with Worker APIs for migrated content and media |
| Friends, notifications, web push, theme, PWA | Legacy route modules, Firebase listeners, Worker push pipeline, and the origin-scoped service worker and browser storage |
| Managed images and video | `/media` proxy, Workers, R2, and image transformations where configured |
| Ask AI and moderation | Same-origin Worker routes, with independent server-side authorization |

The entry bundle includes Firebase Auth and Firestore, startup orchestration, feed and composer code, and the initial UI. The auth form implementations now load for the corresponding routes. QR encoding and decoding remain on demand. Batch profile enrichment now overlaps Firebase profile reads with the Worker projection request. Feed view targets are released on route changes, and placeholder cards are excluded from view tracking.

## Measurement

Set `CONNECT_BASE_URL` and `PERFORMANCE_OUTPUT_PATH`, then use `npm run perf:production` for unauthenticated HTTP observations and `npm run perf:browser` for Chromium feed navigations. The browser command uses fresh contexts for cold runs and preserves each context for its warm run. It collects desktop and CPU/network-throttled mobile viewport data. Browser runs use real endpoints and preserve the sampled API entry points. Synthetic viewport runs do not represent physical devices or field INP. The observed blocking metric ends when the feed is visible and differs from Lighthouse TBT.

Collect signed-in traces with a dedicated test account and approved dataset. Record feed and search navigation, posting and rollback, scrolling, multiple media, resource timing, and backend operation counts over the same sequence. Keep captures and authentication state outside the public repository.
