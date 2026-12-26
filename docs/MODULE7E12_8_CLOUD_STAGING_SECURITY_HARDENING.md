# Module 7E.12.8 — Cloud staging security hardening

## Evidence and scope

On 2026-12-26, the operator reported successful guarded initialization after
all seven preflight checks passed. Independent read-only Neon inspection
confirmed the isolated target, 12 ledger entries, 13 tables, 7 scoped policies
(disabled RLS), 15 validated foreign keys, one synthetic legacy booking chain,
no Clerk bindings/admins, notifications, forecasts or provider operations,
and four NOLOGIN runtime identities plus four NOLOGIN grant groups. Effective
role privileges matched the initializer's reviewed matrix. The restricted
migration owner has ADMIN-only creator memberships, with neither INHERIT
nor SET on those grants. No positive two-active-tenant evidence exists.

Two findings block credential enablement:

- All 12 ledger SHA-256 values matched the GitHub migration SQL bytes with
  Windows CRLF line endings, rather than the GitHub LF bytes.
- All four disabled runtime identities had effective CONNECT privileges on
  the sibling maintenance database `postgres`. Login itself was disabled.
  Other connectable databases (including templates) need review too.

## Portable immutable migration checksums

The migrator now accepts its exact SHA-256 or the SHA-256 obtained by converting
a uniformly LF or CRLF migration to the other newline convention. The SQL
filename/version/name checks remain unchanged. The alternate hash is refused
for mixed line endings or bare CR characters; whitespace, BOM, case, missing
final newline and SQL edits are not normalized. A raw match still succeeds
for historically applied byte-for-byte files. New ledger entries continue
to record the raw SQL hash as before, and SQL execution remains unchanged.
This defines LF/CRLF checkout differences as equivalent, including inside
SQL strings; it is not permission to alter historical SQL or its ledger.
Do not rewrite migration files, ledger checksums or replay migrations against
the initialized cloud database to test this fix. Test on disposable databases.

## Guarded pre-credential CONNECT audit

Offline plan (no credentials or network):

```powershell
node scripts/verify-cloud-connect-isolation.mjs --plan
```

After current code review and independent approval for the read-only cloud
check, use the exact reviewed direct host and database (not a pooled host or
audited older endpoint). Supply the restricted `crowdcast_staging_migrator`
credential with `sslmode=verify-full` through the secure process-only
PowerShell pattern in the Neon compatibility runbook. Set the six existing
`CROWDCAST_CLOUD_STAGING_*` settings with the following approval value:

```powershell
$env:CROWDCAST_CLOUD_STAGING_APPROVAL = "review-initialized-connect-isolation"
node scripts/verify-cloud-connect-isolation.mjs --check
```

Clear the process-only configuration and secrets in the same finally block
as the existing read-only preflight. Do not put URLs/passwords in source,
logs, PRs, or persistent shell settings. The script requires the restricted
migrator, verifies the actual DB owner and identity, and performs only SELECT
catalog probes in a read-only transaction followed by rollback. It checks
the exact four disabled login identities, their matching disabled grant
groups and lack of elevated memberships. Effective CONNECT must be granted
to each login on the current database and denied on **every other
connectable database**, including a connectable template. It checks database
OIDs from the current connection, not by opening other database connections.
Missing or malformed evidence fails closed. There is no apply mode.

A blocked audit is not a reason to weaken the guard. Direct role REVOKE cannot
override a grant from PUBLIC or inherited membership. Review effective ACLs,
ownership and provider constraints, including any connectable templates,
with the operator. Any changes to the isolated project's sibling database
ACLs require a separately reviewed and authorized remediation plan. Do not
revoke PUBLIC cluster-wide or touch production/older environments as part of
this module. If provider restrictions prevent effective isolation, stop.

After remediation and before credentials, repeat the audit; then separately
authorize credential enablement and review actual runtime connections. Hosted
Node API/platform/worker role verification and Python ML launch now also
fail closed on missing target CONNECT or any other connectable database
CONNECT. The verifier deliberately skips this cloud-only requirement for
local loopback rehearsals. No credential or deployment is approved by a PASS.

## Offline regression commands

```powershell
node --test scripts/tests/cloud-security-hardening.test.mjs scripts/tests/cloud-runtime.test.mjs scripts/tests/cloud-staging-preparation.test.mjs scripts/tests/cloud-provisioning-review.test.mjs scripts/tests/hosted-staging.test.mjs scripts/tests/staging-verification.test.mjs
& .\.venv-ml-test\Scripts\python.exe -m unittest ml.tests.test_cloud_staging
node scripts/prepare-cloud-staging.mjs --plan
node scripts/verify-cloud-connect-isolation.mjs --plan
```

No live database changes, ledger rewrites, role enablement, deployment,
provider delivery, production RLS or activation are part of this PR.
Full local regression and real post-remediation CONNECT evidence are separate gates.
