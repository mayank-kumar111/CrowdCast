# Module 7E.12.5A — Neon compatibility and security hardening

Repository-only correction. No role creation, ownership transfer, password
assignment, migration, deployment, provider delivery, RLS switch or activation
was performed by this code change.

## Evidence and blocker (2026-12-26)

User approved a new free-plan project only, then separate corrected names.
Neon project `patient-dew-74101060`, root branch
`br-dry-wildflower-bnsxwz3i` (no parent), direct host
`ep-proud-recipe-bnui8zjp.c-10.us-east-2.aws.neon.tech`, PostgreSQL 18, Ohio,
fixed 0.25 CU, database `crowdcast_staging_cloud_isolated`.
Provider metadata showed just the dedicated initial database and owner.
No production clone or Render changes. Free plan and included Render usage
reviewed from user screenshots (500 build minutes, 747.12 instance hours
remaining, 5 MB/5 GB bandwidth consumed, $0 current/projected charges;
no payment method per user). Quotas are point-in-time, not a cost guarantee.
Full Windows regression on PR #59 head `1ecf81e`: 270 backend tests / 48
suites, 31 ML, 83 script tests, 12 migrations, idempotent replay, disposable
backup restore, frontend build and lint (9 warnings, 0 errors) passed.
PR #59 merged at `ab2b8e1`.

A read-only SQL probe as `crowdcast_staging_owner` found correct owner/session,
empty application catalog, no runtime roles, no other application DB and no
other DB sessions. The owner has CREATEROLE, BYPASSRLS and REPLICATION, not
SUPERUSER. Two default ACL rows were owned by `cloud_admin` in `public`:
table privileges DELETE, INSERT, MAINTAIN, SELECT, TRUNCATE, UPDATE and
sequence privileges SELECT, UPDATE, USAGE, all granted to `neon_superuser`
with grant option. The read-only preflight failed both the elevated owner and ACL checks.
This is expected: provider-admin credentials must never run migrations or
runtime services under the application owner guard. Do not drop cloud_admin
objects, revoke provider defaults, or relax privilege checks.

## Proposed separately approved owner preparation (not executed)

Use an actual SQL-created role, not a Neon console/API default admin role.
See [Neon security overview](https://neon.com/docs/security/security-overview)
and [ownership considerations](https://neon.com/docs/import/migrate-from-postgres).
Neon-managed permissions can refuse ownership transfer; failure means STOP,
not permission to use the admin for application migrations.

For this exact fresh isolated project only, after checking fresh inventory,
zero-cost limits, no services connected, no existing migrator, original
owner and the uninitialized catalog, request approval to prepare the
restricted owner. A private direct TLS admin session may then, in a single
transaction, create the restricted NOLOGIN role, grant the existing admin
SET membership if needed for the transfer, transfer only the dedicated
database, and verify attributes/ownership before committing. Review the
following proposed statements independently first; never execute them on
another endpoint or mixed/initialized database:

```sql
BEGIN;
CREATE ROLE crowdcast_staging_migrator NOLOGIN CREATEROLE NOCREATEDB
    NOSUPERUSER NOBYPASSRLS NOREPLICATION NOINHERIT;
GRANT crowdcast_staging_migrator TO crowdcast_staging_owner WITH SET TRUE;
ALTER DATABASE crowdcast_staging_cloud_isolated OWNER TO crowdcast_staging_migrator;
-- Verify owner, role attributes, absence of explicit parent membership,
-- empty catalog, provider ACLs, and no other sessions before COMMIT.
-- ROLLBACK on any error or mismatch. Do not blindly retry.
```

No credential is included. Separate approved private operator step to assign
a unique strong password via psql `\password crowdcast_staging_migrator`
and enable LOGIN; avoid putting passwords in SQL/MCP/history or chat.
Admin membership/ownership transfer and provider limitations must be
reviewed by the operator. Existing provider admin remains separate; it
may not be used by the initializer or any hosted runtime. No role may be
deleted/altered or reset without authorization. If transfer fails or an
unexpected object appears, roll back and review; keep staging uninitialized.
If the transfer committed but later steps fail, stop and review the exact
current ownership before deciding on any rollback. Do not delete the project.

## Guard changes

The legacy approved owner name remains accepted only if all strict checks
pass, with no ACL exception. The new exact owner name
`crowdcast_staging_migrator` also requires the same ownership, login,
CREATEROLE, empty catalog and isolation checks, additionally refuses
CREATEDB and any explicit parent membership. It accepts either zero
default ACL records or exactly the two observed provider-owned ACLs:
two distinct kinds, named grantor/grantee, exact schema, privileges and
grant options. Any other row, grantee, owner, extra/missing privilege or
unknown/null catalog result fails closed. No owner or runtime grant is
added by this exception; default ACLs are scoped to their creating role.
Do not grant provider roles to the migrator/runtimes. The runtime grant
postflight, RLS-off and no-activation checks and 12 immutable migrations
remain unchanged.

A new `--check` mode uses the same verified direct TLS configuration but
requires a distinct `CROWDCAST_CLOUD_STAGING_APPROVAL=review-empty-synthetic-staging`
token. It runs BEGIN READ ONLY, catalog SELECT, ROLLBACK, prints only gate
names and booleans, returns nonzero when blocked. `--apply` still requires
the original distinct initialization authorization and repeats the full guard
within its write transaction. The offline packet accepts the exact migration
owner but cannot authorize actions. After separate owner preparation and
credential approval, securely supply the six process-only variables in the
7E.12.1 guide, using the new owner and read-only approval token, and use
`node scripts/prepare-cloud-staging.mjs --check`. Clear variables afterward.
Do not run --apply until the reviewed gate and explicit approval.

## Verification

```powershell
node scripts/prepare-cloud-staging.mjs --plan
node --test scripts/tests/cloud-staging-preparation.test.mjs scripts/tests/cloud-provisioning-review.test.mjs scripts/tests/cloud-runtime.test.mjs scripts/tests/hosted-staging.test.mjs scripts/tests/staging-verification.test.mjs
```

37 targeted tests passed in the local scratch snapshot, including four new
tests for restricted identity, distinct approvals, ACL SQL constraints,
read-only rollback and review packet. The broader script suite passed 87/87
in the scratch snapshot after restoring its missing tracked UI dependency. ACL SQL assertions are structural,
not evidence of actual Neon SQL behavior. The full Windows regression and
actual restricted PostgreSQL 18 owner/ACL checks are still required.
No live SQL write, credential, or deployment authorized by this PR.
