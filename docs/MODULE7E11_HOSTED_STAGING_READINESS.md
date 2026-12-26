# Module 7E.11 — hosted staging readiness (review only)

Module 7E.10 established local synthetic ML HTTP and prospective metrics,
not production accuracy. This phase adds a fail-closed, read-only hosted
API verifier. It does not create or deploy infrastructure, apply migrations,
change Clerk, enable RLS, dispatch messages, or activate venues.

## Review before any hosted request or deployment

The existing root render.yaml is not an isolated staging blueprint: it
uses shared database configuration, starts migrations with the API, and
enables the embedded notification worker. Do not apply it for this rehearsal.
The opt-in split pool and service launchers are intentionally loopback-only;
removing their guards is not an approved hosted configuration.

Obtain separate approval for a dedicated staging environment and review:

- Render workspace, repository, service IDs, exact HTTPS origins, deploy
  branch, commit and auto-deploy settings. Do not use production services.
- Independent synthetic database, migration owner and four distinct
  non-owner API/worker/ML/platform runtime logins; verify actual service
  connections and pooled context cleanup. Hosted role wiring is still open.
- Separate Clerk development instance, five test users and two test
  organizations. No production identities, keys or customer data.
- Tenant context enforced; provider writes, notification worker and forecast
  scheduler explicitly disabled. No live Resend credentials or provider
  mutations. Confirm independent services are also off.
- Dedicated private ML service and internal authentication; no shared
  production model artifact, model publication or training automation.
- Restore rehearsal and documented rollback on disposable staging, legacy-only
  discovery/write gates intact. No persistent forced RLS switch.

Do not run the verifier until the operator independently confirms the above
and approves the precise target. A staging-looking hostname alone is not
evidence that its database, Clerk instance or service belongs to you.

## Future read-only API verification

Use Node 24+; no dependencies or .env loading. Set process-only environment
variables in a separate PowerShell terminal, after review and authorization:

```powershell
$env:CROWDCAST_HOSTED_STAGING_VERIFY = "1"
$env:CROWDCAST_HOSTED_STAGING_API_URL = Read-Host "Reviewed staging API HTTPS origin (no trailing slash)"
$env:CROWDCAST_HOSTED_STAGING_CLERK_ISSUER = Read-Host "Separate test Clerk HTTPS issuer"
$env:CROWDCAST_HOSTED_STAGING_PLATFORM_USER_ID = Read-Host "Test platform admin user ID"
$env:CROWDCAST_HOSTED_STAGING_DRAFT_SLUG = "crowdcast-draft-staging"
try {
    $secure = Read-Host "Fresh staging platform session token" -AsSecureString
    $env:CROWDCAST_HOSTED_STAGING_PLATFORM_TOKEN = [System.Net.NetworkCredential]::new("", $secure).Password
    Remove-Variable secure
    node scripts/verify-hosted-staging.mjs
    if ($LASTEXITCODE -ne 0) { throw "Verification refused or failed." }
} finally {
    @("VERIFY","API_URL","CLERK_ISSUER","PLATFORM_USER_ID","DRAFT_SLUG","PLATFORM_TOKEN") |
        ForEach-Object { Remove-Item "Env:CROWDCAST_HOSTED_STAGING_$_" -ErrorAction SilentlyContinue }
}
```

Use only your own short-lived Clerk test session signed in without an active
organization. Do not paste a token in chat, source, reports, or command history.
The issuer must be the exact development issuer ending in
.clerk.accounts.dev; decoded claims are only a mismatch guard, not signature
verification. The API verifies the session, and the returned user must match.
Only canonical HTTPS Render staging API names are accepted
(crowdcast-staging-api or that name with a short suffix, on onrender.com).
No custom domains, loopback, redirects, arbitrary paths or production names.
On a failed preflight, no subsequent operational probes occur. All requests
are GET, bounded, and only the authenticated probes carry the token.
A passing run reports nine checks; an early refusal or failed check exits
nonzero. No raw payload or credential is logged.

## Independent release evidence

| Gate | Current status / required evidence |
| --- | --- |
| Local regression and synthetic ML | User-confirmed 7E.10; not hosted or real accuracy |
| Hosted inventory, reviewed target and approval | Pending workspace/service review; no deployment |
| Hosted API probes | Pending approved, configured target; all 13 readiness flags must pass |
| Hosted frontend, actual ML/worker connections and scope | Pending separate authenticated test-session and runtime checks |
| Provider reconciliation | Pending independent metadata-only operator review; no delivery or replay |
| Backup/restore, rollback, two-active-tenant flows | Pending isolated rehearsal; local disposable evidence insufficient |
| Real per-venue prospective accuracy | Pending observations against baseline |
| Activation approval | Not granted; never inferred from checks |

The report remains blocked even when all nine probes pass. Complete the
independent evidence and obtain explicit approval before any release switch.
