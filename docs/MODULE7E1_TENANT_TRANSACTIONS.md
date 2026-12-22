# Module 7E.1 — tenant-scoped transactions and RLS readiness

## Scope and invariant

- Runtime Node operational paths use `withOperationalTransaction` /
  `tenantQuery` on one acquired client. Resolve the original legacy venue
  only for public and legacy compatibility requests; unknown/missing registry
  entries fail closed. Trusted Clerk mapping or trusted booking identity
  supplies explicit bigint-string location IDs. Never take location from
  a browser selector, URL parameter, body or header.
- Context uses parameterized `set_config('crowdcast.location_id', id, true)`
  **inside BEGIN/COMMIT/ROLLBACK**. Operational SQL scope checks both the
  requested ID and the actual transaction context; missing or mismatched
  context returns no matching rows. Existing explicit predicates, joins,
  constraints, locks, and idempotency remain in place.
- Registration, booking cancellation/rescheduling, entry/exit and notification
  retries use one transaction. Multi-query analytics/dashboard reads use
  one client, sequentially; this is not a repeatable-read snapshot guarantee.
  Provider/ML HTTP calls occur outside database transactions. The delivery
  worker sets scope independently for claim, stale sweep, and finalization.
  Its durable claims and review semantics remain unchanged.
- Python training dataset and peak-period reads resolve the legacy venue on
  the same connection, set transaction-local scope, then read. The model
  remains legacy-only. Platform registry, allowlist, audit, provider
  operations and legacy worker heartbeat are intentionally unpartitioned;
  they do not query the six RLS-protected operational tables.

## Roles: review-only template

[database/roles/runtime_grants.sql](../database/roles/runtime_grants.sql) is
**not an automatic migration**. It creates NOLOGIN capability groups for API,
worker, ML and platform management, with specific table, column and sequence
privileges. It deliberately does not grant migration ownership, arbitrary
DDL, DELETE, TRUNCATE, BYPASSRLS or Clerk operational binding. Locking
existing rows requires UPDATE privilege on at least one column; documented
column grants support that existing behavior. Platform operations still share
the API process and pool, so a current API login would require the platform
group too. Separate platform credentials/pool is a later hardening decision.

Do not execute this against Neon or production. In a **new disposable** database
only, after all migrations, a schema-owner operator may evaluate the template
using `psql --single-transaction -v ON_ERROR_STOP=1 -f database/roles/runtime_grants.sql`
with a verified local connection. It intentionally fails if roles already exist;
never silently reuse an existing group. CI tests the template with a rollback.
Provision real login principals only after separate approval. They must be
non-owner, non-superuser, non-BYPASSRLS, have no privileged role membership, no
schema/database CREATE and no unexpected inherited/PUBLIC privileges. The
platform readiness API checks current connection ownership, bypass-capable
membership, schema/database CREATE, DELETE and TRUNCATE. This is evidence
for the current API login only, not verification of worker or ML credentials.

## Tests and rollout gates

- Real services exercised under forced RLS in a uniquely named disposable
  test schema with two fixture locations and a non-owner role. Cleanup
  removes only that fixture schema and role. Public schema RLS remains off.
- Check absent/mismatched scope, trusted bigint resolution, cross-tenant
  booking/scan/analytics/notification reads and worker delivery, rollback
  and reuse on the same physical connection. Existing CI includes real PG
  concurrency, public booking RBAC and tenant fixture tests.
- Use the [local testing guide](LOCAL_TESTING_GUIDE.md), with the disposable
  database runner. Never reuse a live DATABASE_URL to run tests.
- Before activation: configure distinct real staging runtime logins and
  migration credentials, audit effective inherited/PUBLIC grants and
  transaction-pooler behavior, test all service paths under the actual grant
  groups, and verify actual two Clerk organizations. This phase proves
  service scope under RLS in a fixture and checks the grant template
  separately; it does not claim an actual staging credential rollout.
- Preserve migration 005 write gates, legacy-only public discovery/ML and
  disabled production RLS until the remaining 7E release gates are approved.
  No new schema migration is required for this phase.
