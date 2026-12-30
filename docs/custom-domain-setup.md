# Connect custom domain

`connect.yunedia.com` is assigned to the existing Vercel project `sns-app`. The original `sns-app-ashen.vercel.app` alias remains active. Cloudflare is authoritative for `yunedia.com`. The `connect` record is DNS only and uses the CNAME returned by Vercel for the assigned domain. Leave apex, mail, and other records in place.

Firebase Authentication for the existing project permits both origins. Keep the existing Firebase `authDomain` and provider callbacks. Authentication state, theme storage, and service worker registration belong to the browser origin. Sign in and opt in to push again when using the new origin for the first time. Existing links and installations continue using their current origin.

The Worker allowlist contains both HTTPS origins. `COMMENT_MEDIA_CLEANUP_ORIGIN` remains the existing operational endpoint. Browser API paths, the manifest scope, and push navigation use the current origin. The frontend candidate emits new post and profile QR shares on the official domain and accepts profile QR references from both production domains.

Verify public DNS, TLS hostname and expiry, HTTP redirection, HTML and deep links, the manifest, service worker delivery, `/api/health`, and `/api/ai/status` on both origins. Complete authentication, push, and restricted-content verification with a dedicated account. [Vercel custom domain documentation](https://vercel.com/docs/domains/working-with-domains/add-a-domain)

The offline navigation candidate uses a static fallback served by the installed service worker after a network failure. Online responses, API requests, media, and writes follow their existing paths. The fallback holds no account or feed data. Chromium on a local origin verified that reconnecting and pressing reload returns to the exact requested path and hash. Preview and production checks for this candidate are pending.
