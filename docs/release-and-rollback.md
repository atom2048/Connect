# Connect release and rollback

1. Record the Git commit, Vercel deployment, Worker version, Firebase authorized domains, and the exact Cloudflare DNS record before changes.
2. Run `npm run design:check`, `npm run media:release-gate`, and the matching browser and HTTP benchmark profiles. Inspect the Vercel Preview deployment and run smoke checks against the built artifact.
3. Deploy the Worker and frontend separately so each change can be verified. Use the existing Worker bindings, Firebase project, and Vercel project. Keep the old Vercel alias active. Verify `/api/health`, `/api/ai/status`, anonymous navigation, and the origin contract before testing authenticated operations.
4. Recheck HTML, TLS, the service worker, media, and session flows on both origins. Record which checks used a real account, an isolated fixture, or an anonymous session.

To roll back a frontend deploy, promote the last known-good Vercel deployment. The pre-change deployment was `dpl_Hoc9dgnyewcQScUmfFu6DHGgtijV` on `242dc2a7d095b086f9b448dee17b1e0a3a2eb1e4`. For the Worker, restore the last compatible version at 100% traffic. The pre-domain Worker version was `8647eb14-7af2-47b8-a2f7-52a708bd63ee`, and the domain-compatible configuration-only version is `e3d0ff0e-e62e-4fe0-87d6-a48109bae449`. Use the domain-compatible version when rolling back Worker code while keeping both origins open. App rollback does not restore data state in D1, R2, Firestore, or Durable Objects.

If the custom domain itself must be withdrawn, remove the `connect` CNAME and custom-domain assignment only after recording the impact on its users. Keep the legacy Vercel alias, old Firebase authorized domain, and existing resources. [Cloudflare version and deployment documentation](https://developers.cloudflare.com/workers/versions-and-deployments/)
