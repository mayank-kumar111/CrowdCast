# 7E.7 — Runtime role integration and transactional RLS rehearsal

Staging-only, opt-in tooling. No new migrations or production defaults. Keep
all draft locations unbound, RLS disabled in production and provider writes
off. PR #54's 40 manual HTTP and eight runtime catalog/pool checks are
historical local evidence, not release approval.

## Split-pool API

In a dedicated local staging database, migrate as owner and provision the
review-only permission groups and separate runtime logins as described in
[7E.6](MODULE7E6_CONTROLLED_STAGING_VERIFICATION.md). **Do not reuse production
credentials or grant the groups to the schema owner.** All four URLs must
point to the same numeric IPv4 loopback database, with distinct logins. The
existing per-process DATABASE_URL remains the normal configuration for the
worker and ML service; this phase does not start either against staging.

Set the four `CROWDCAST_STAGING_{API,WORKER,ML,PLATFORM}_DATABASE_URL` values,
`CROWDCAST_STAGING_ROLE_VERIFY=1`, `CROWDCAST_STAGING_API_RUN=1`, and test
`CLERK_SECRET_KEY` / `CLERK_PUBLISHABLE_KEY` in a temporary terminal (do not
print or commit them). Use an isolated local database populated with the
verified legacy mapping, draft candidate and synthetic fixture; the empty
roles-only database used below is not yet an HTTP fixture database. For an
existing local role rehearsal, run the RLS step first, then populate that
dedicated database with fresh synthetic fixtures. The role groups are
cluster-wide but their table grants are database-specific; do not rerun the
role-creation template over existing groups. If generated credentials were
discarded, reset only the four dedicated test login passwords locally using
psql's password prompts before setting fresh temporary URLs. The launcher
refuses nonlocal URLs and checks actual grants and pooled cleanup before
listening on 127.0.0.1:5050:

```sh
node scripts/run-staging-api.mjs
```

Platform authorization, registry reads and mutations use the separate
platform connection; operational APIs and readiness catalog use the API
connection. The launcher disables embedded delivery, scheduling and provider
writes, uses a temporary working directory to avoid existing .env files, and
does not connect to ML. Use the local client and the existing five-session
`verify-staging.mjs` matrix. This launcher is intentionally not a production
entrypoint. Full service privilege compatibility still requires the matrix and
real worker/ML service checks. Clear credentials or close the terminal when done.

## Rollback-only RLS rehearsal

Use the separate **empty, unbound** local database `crowdcast_staging_roles`
with all 12 migrations and the reviewed runtime NOLOGIN groups from 7E.6.
Never point this at the HTTP fixture database. Stop all users of the rehearsal
database first: the short transaction takes exclusive locks and refuses
preexisting operational data, organization bindings, enabled RLS or missing
legacy gates/policies. The following requires the local schema-owner URL;
the test uses effective NOLOGIN groups, not service connections.

Set `CROWDCAST_STAGING_RLS_REHEARSAL=1` and
`CROWDCAST_STAGING_RLS_OWNER_DATABASE_URL` to the explicit numeric loopback
owner connection to `crowdcast_staging_roles` and run:

```sh
node scripts/rehearse-rls.mjs
```

Expected 12 checks: three visibility checks per API/worker/ML group (unscoped,
legacy, wrong scope), API unscoped insert rejection, platform operational
read rejection, and rollback restoration. The script inserts a synthetic
slot with an explicit ID, enables/forces the seven existing policies **only
inside the transaction**, exercises groups with SET LOCAL ROLE and rolls
back. It does not remove legacy write constraints. It verifies the restored
disabled catalog and empty slots. No live data or activation. This is a
single-legacy-fixture negative-scope rehearsal, not positive two-tenant
operation or proof of RLS-compatible live services. The existing two-scope
integration tests remain separate.

The owner-backed staging readiness report still must not be interpreted as
proof of release readiness. Provider reconciliation, real prospective accuracy,
actual worker/ML connections, full HTTP identity/payload matrix, backup and
explicit production release approval remain gates.
