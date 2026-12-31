# Connect security review

Trace Firebase Authentication and Worker session verification through the operation, authorization rule, and destination. Signed identity and an allowed browser origin serve different purposes. Evaluate anonymous readers, signed-in users, post owners, friends, blocked and muted users, moderators, and service identities at the same data boundaries. Treat author identity for anonymous posts, restricted media, and AI context as sensitive.

- Firestore and Storage coverage includes their rules and the client paths still using them. D1 and R2 coverage includes Worker ownership and visibility checks, migration boundaries, and media tickets.
- Ask AI coverage includes consent, generated context, provider credentials, rate limits, and cache partitioning. Verify proxy and direct Worker paths with authorized fixtures.
- Dependency and CI coverage includes the lockfile, workflow permissions, public artifacts, configuration logs, headers, and production release actions.

Keep internal threat inventories and finding details in restricted storage. Record scope, baseline commit, severity, disposition, and the checks that establish expected authorization and data handling. Require an independent defensive review before treating high-severity findings as closed.

The Cloudflare Security Audit Skill full workflow has not run for this change. The local suite includes policy and media contracts. It cannot establish the number of production findings. The new Worker candidate tightens the explicit origin contract and verifies documented Firebase token claims through the existing JOSE library. The frontend candidate introduces a CSP in Report-Only mode. Review browser console violations with real Firebase sign-ins and media before enforcing it.

References: [Firebase ID token requirements](https://firebase.google.com/docs/auth/admin/verify-id-tokens) and [Cloudflare Security Audit Skill](https://github.com/cloudflare/security-audit-skill).

## Dependency scan

For the Worker dependency release, `npm audit --omit=dev --package-lock-only` reported zero high or critical advisories and six moderate advisories for commit `705d77d`. The preceding lockfile had two high and two critical advisories. The scan covers the dependency graph reported by npm and is separate from application and infrastructure review. npm 11.7.0 resolved the targeted overrides after npm 10 failed while building the dependency tree. npm 10.9.3 installed the resulting lockfile with `npm ci`.

Audit the full build graph separately. Connect's client build includes Firebase SDK code installed from `devDependencies`, so the production-only npm dependency filter does not describe everything shipped to browsers.

The Worker uses a public profile projection for search and non-owner profile reads and an account projection for authenticated owner paths. The local D1 integration verifies both response contracts with synthetic accounts.
