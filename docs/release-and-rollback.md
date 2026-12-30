# Connect release and rollback

1. Record the Git commit, Vercel deployment, Worker version, Firebase authorized domains, and the exact Cloudflare DNS record before changes.
2. Run `npm run design:check`, `npm run media:release-gate`, and the matching browser and HTTP benchmark profiles. Inspect the Vercel Preview deployment and run smoke checks against the built artifact.
3. Deploy the Worker and frontend separately so each change can be verified. Use the existing Worker bindings, Firebase project, and Vercel project. Keep the old Vercel alias active. Verify `/api/health`, `/api/ai/status`, anonymous navigation, and the origin contract before testing authenticated operations.
4. Recheck HTML, TLS, the service worker, media, and session flows on both origins. Record which checks used a real account, an isolated fixture, or an anonymous session.

To roll back a frontend deploy, promote the last known-good Vercel deployment. At the start of the work this was `dpl_Hoc9dgnyewcQScUmfFu6DHGgtijV` on `242dc2a7d095b086f9b448dee17b1e0a3a2eb1e4`. After the upstream profile and notification updates, both aliases served `dpl_2xH9v6B2sJbUbbX7PFdMEPHDa8sx` on `8e884b5fb9195e19c96889cdcfe3d794f7a32c76`. Confirm the actual predecessor again before rollout. For the Worker, restore the last compatible version at 100% traffic. The pre-domain Worker version was `8647eb14-7af2-47b8-a2f7-52a708bd63ee`, and the domain-compatible configuration-only version is `e3d0ff0e-e62e-4fe0-87d6-a48109bae449`. Use the domain-compatible version when rolling back Worker code while keeping both origins open. App rollback does not restore data state in D1, R2, Firestore, or Durable Objects.

If the custom domain itself must be withdrawn, remove the `connect` CNAME and custom-domain assignment only after recording the impact on its users. Keep the legacy Vercel alias, old Firebase authorized domain, and existing resources. [Cloudflare version and deployment documentation](https://developers.cloudflare.com/workers/versions-and-deployments/)

## Release evidence for `898d483`

Vercel deployment `dpl_CsoTzGFdiCRhxDz8HA6419CtCcjL` serves both public domains. The registered rollback candidate was `dpl_2xH9v6B2sJbUbbX7PFdMEPHDa8sx`. Chromium, Firefox and WebKit passed the anonymous feed, login form, post detail and Ask AI dialog on both public domains. The production media verifier passed on both domains, including image fetch, video playback after reload and HTTP 206 responses. Real sign-in and private feature flows are outside that smoke scope.

The standalone Worker dry run completed 362 unit and contract tests and 19 browser tests. Cloudflare accepted the resulting bundle as version `102fc20c-9448-485b-a927-1e6903cadd6e`. Runtime bindings matched the active configuration. Cloudflare deployment `6e1937c7-f874-47fe-bf6a-016db8271d20` routes regular requests to `e3d0ff0e-e62e-4fe0-87d6-a48109bae449` at 100% and the candidate at 0%. An explicit version override passed D1 and R2 health, and returned exact CORS headers for both production origins. A signed-in Firebase session on the candidate is pending. [GitHub release gate](https://github.com/atom2048/Connect/actions/runs/52727319452)
