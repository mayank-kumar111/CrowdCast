# Module 7E.12.1 — isolated synthetic cloud database preparation

Repository-only preparation. Neither the initializer's write path nor any
cloud provisioning or deployment has been executed. Normal application
startup, existing migrations, grants, local verification, Render blueprint
and production configuration are unchanged.

## Read-only audit (2026-12-26)

- Render: existing staging static client, free API and free ML web service,
  all tracking main with automatic deployment disabled; API/ML Singapore;
  both health check paths unset. API startup still runs migrations; ML is
  publicly addressed. Latest observed frontend deployment was 7E.3.
- No Render PostgreSQL, Key Value or separate worker was listed.
- Neon CrowdCast project: PostgreSQL 18, Ohio, 0.25–2 CU, six-hour history.
  Production and its November production-derived staging branch were
  archived, with idle endpoints. Each lists neondb and neondb_owner only.
  Branch protection and endpoint pooling were disabled.
- Existing staging is not certified synthetic. Do not reuse either reviewed
  endpoint or assume it can safely be reset. Actual grants, data, backups,
  configuration isolation and plan/billing limits were not established.

## Local checks now (no network)

From the repository root:
```powershell
node scripts/prepare-cloud-staging.mjs --plan
node --test scripts/tests/cloud-staging-preparation.test.mjs scripts/tests/hosted-staging.test.mjs scripts/tests/staging-verification.test.mjs
```

The plan is the default and only reads checked-in files. It loads all twelve
migration files in order and the existing runtime grant template; no .env
loading, database connection or secret is required. The tests exercise mocked
clients only, not real Neon SQL.

## Separate approval required before initialization

1. Independently review quota/cost and a truly fresh, isolated nonproduction
   Neon endpoint (a new project is also acceptable). Neither existing
   endpoint, including a pooler or compute-specific variant, is permitted.
   Do not branch from production data or clone it into a different database.
   Do not delete, reset, unarchive or modify the current branches.
2. An authorized operator must create an empty, dedicated app database named
   crowdcast_staging_cloud_<suffix> with owner crowdcast_staging_owner, on
   a newly reviewed **direct** endpoint. The database owner must have CREATEROLE,
   must not be a superuser, BYPASSRLS or replication role, and must be able
   to execute the reviewed DDL/grants. No other non-template application
   databases except postgres, no custom schema objects/default ACLs, no other
   connected sessions, and none of the eight fixed runtime role names may
   exist. This intentionally refuses a typical existing project/default DB.
   If Neon managed permissions or internal objects refuse the preflight,
   stop and review; do not weaken the guard or drop existing objects.
3. Confirm that the endpoint really belongs to the newly approved staging
   environment. Name/TLS checks cannot prove Neon project/branch ancestry or
   that any separate database contains no customer data. Review provider
   metadata and connection details independently. Keep all services off
   during initialization. Review backup/restore and plan before approving
   any change. No automatic migration on Render startup.
4. Only after separate written authorization, use a private terminal to
   supply process-only settings (never commit .env or paste credentials
   into chat). The initializer does not read DATABASE_URL or inherit PG*
   options. Required inputs:

| Variable (prefix CROWDCAST_CLOUD_STAGING_) | Expected |
| --- | --- |
| REVIEWED_DIRECT_HOST | Exact approved, new direct Neon AWS hostname (no port) |
| DATABASE_NAME | crowdcast_staging_cloud_ followed by 1–32 lowercase letters/digits/underscores |
| OWNER_NAME | crowdcast_staging_owner |
| OWNER_DATABASE_URL | Matching postgresql URL with percent-encoded password, port absent or 5432, only ?sslmode=verify-full |
| FRESH_NONPRODUCTION_CONFIRMED | yes, only after independently reviewing the isolated target |
| APPROVAL | initialize-empty-synthetic-staging, only after approval |

The future write command is `node scripts/prepare-cloud-staging.mjs --apply`.
**Do not run it now.** Use a secure password prompt and clear all six
process variables in a finally block, including the owner URL. The owner
URL must never be used by the API, worker, ML or platform services.

## Guarded transaction

The write path uses explicit TLS certificate verification and a direct
connection, a transaction-scoped migration advisory lock, bounded lock and
statement timeouts, and the catalog preflight before any schema changes.
All 12 migrations are applied with the existing ledger format and exact
SHA-256 file checksums. A single legacy synthetic booking/entry is prepared
for the database's current date; email is example.invalid, no notification
is queued, no platform admin or Clerk organization is assigned, no draft
venue is activated. All new schema changes, fixture and roles are atomic:
failures attempt rollback. Do not blindly retry after an ambiguous commit
or connection loss. Existing/nonempty targets always refuse; there is no
reset or destructive cleanup command.

The existing reviewed runtime_grants.sql creates four NOLOGIN groups.
The initializer creates four separate inherited, NOLOGIN role identities:

| Role identity | Group |
| --- | --- |
| crowdcast_cloud_staging_api_login | crowdcast_api_runtime |
| crowdcast_cloud_staging_worker_login | crowdcast_worker_runtime |
| crowdcast_cloud_staging_ml_login | crowdcast_ml_runtime |
| crowdcast_cloud_staging_platform_login | crowdcast_platform_runtime |

PUBLIC connect/temp and schema CREATE are revoked only on the reviewed
target. No role password is generated or logged; no account can log in
until a separately approved secure credential/LOGIN step. The catalog
postflight tests role privilege isolation, no destructive/activation access,
and expected read/write privileges before commit. It also checks the
fixture/ledger, absence of delivery/admin/binding and disabled RLS.
This is not proof of actual login privileges, service connections or
connection pool safety. The existing local split pool guards remain in
place. A later reviewed phase must implement hosted runtime configuration,
test actual distinct logins and transaction scope cleanup, then safely set
verified Clerk test mappings and wire service credentials. No production
provider access or sends, no model publication, no forced RLS or activation.

## Outstanding release gates

- Provider approval and quota, actual new empty endpoint and owner creation,
  initializer execution/review (including Neon PostgreSQL 18 compatibility),
  credential authorization and independent grant/restore verification.
- Separate migration execution from API startup, hosted split API/platform
  pools, dedicated ML/worker login wiring, authenticated private or suitably
  protected ML endpoint, explicit test Clerk, worker/scheduler off.
- Real hosted API/identity/payload matrix, two-active-tenant disposable rehearsal,
  provider reconciliation and observed prospective accuracy.
- Explicit release approval. Code merge is not a deployment or activation.
