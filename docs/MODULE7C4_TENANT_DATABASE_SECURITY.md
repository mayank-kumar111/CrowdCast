# Module 7C.4 — Tenant database integrity, worker and RLS readiness

## Scope

This increment installs additional database integrity constraints and scopes the
delivery worker to the original Science Express venue. It prepares and tests
row-level security (RLS) but **does not enable production RLS, create runtime
roles or activate a second location**. Migration 005's legacy-only restrictions
and Clerk organization binding gate remain in place.

## Migration 007

`007_tenant_integrity.sql` requires PostgreSQL 15+ for column-specific
`ON DELETE SET NULL`; CrowdCast's CI uses PostgreSQL 16. Verify the intended
Neon environment version and backup before migration. Constraints validate
existing rows transactionally; there is no destructive data rewrite.

- Unique composite targets `(location_id,id)` for slots, visitors,
  school groups and bookings. Existing primary keys remain globally unique.
- Slot schedule uniqueness becomes `(location_id,date,start_time)` instead of
  global date/start-time uniqueness. Visitor email was scoped in 006.
- Composite foreign keys enforce booking→slot, booking→visitor,
  booking→school group, visit event→booking and notification→booking within
  the same location. A cross-venue reference is rejected by PostgreSQL even
  if a service omits its scope predicate.
- Booking deletion retains existing scan cascade and outbox detachment:
  `booking_id` becomes NULL on the notification while location and delivery
  key are preserved. The original sole-owner booking check remains (deleting
  a referenced visitor/school group may still be rejected, as before).
- Globally unique booking reference, confirmation code, notification key,
  primary IDs and scan deduplication are preserved.

DDL and index builds may lock tables. Rehearse and coordinate an approved
maintenance window if needed. Apply migrations before API/worker rollout;
do not edit previous migrations. Earlier apps still operate within the
legacy gate on the new schema. Application rollback does not require dropping
these constraints; any database rollback must be a separately reviewed
forward migration after validating references and backups.

## Worker boundary

- Batch reads and direct job claims filter to the server-resolved legacy
  location. Failure, attempt and success updates match the locked row's
  exact location. No client-supplied scope is used.
- Management links are minted only for a same-location booking and slot
  in the legacy venue. Missing or foreign links are not minted; orphan
  notification text remains deliverable as before.
- The existing status transitions and provider idempotency key are unchanged.
- Heartbeat metrics remain one legacy worker's metrics; a different trusted
  location cannot read them. Overall process information remains legacy-only.
- Existing worker concurrency uses a session advisory lock. An uncertain
  unlock or failed rollback destroys the checked-out connection instead of
  returning it to the pool. Booking, scanner and admin requeue rollback
  failures now also discard their connection.

**Deployment limitation:** session advisory locks require a session-affine
PostgreSQL connection. A transaction-mode pooler does not guarantee that a
session lock survives between transactions or that destroying an application
client releases an upstream backend lock. Do not assume the current worker
has distributed locking guarantees through a transaction pooler. Verify a
direct/session-affine worker connection as an explicit release gate, or
replace the legacy lock with a durable atomic claim/lease design before
multi-tenant worker rollout. No live connection settings are changed here.

## RLS readiness and safe cutover

Migration 007 creates `tenant_location_scope` policies on all six operational
tables. Read/update/delete eligibility (`USING`) and insert/update eligibility
(`WITH CHECK`) require the row location to equal
`NULLIF(current_setting('crowdcast.location_id', true), '')::bigint`.
Missing context matches no rows. Policies are deliberately **disabled**;
no production role grants or ENABLE/FORCE directives are installed.

`withTenantTransaction(locationId, work)` validates a lossless positive bigint
string, starts a transaction and calls parameterized
`set_config('crowdcast.location_id', $1, true)`. The true flag makes the setting
transaction-local; both commit and rollback clear it before pool reuse.
Rollback failure discards the connection. This is a prepared primitive, not
an authorization check and not wired into the production request paths.

Before activating RLS, take these separately reviewed steps in isolated staging:

1. Provision separate owner/migrator and least-privilege runtime roles;
   ensure every application connection is non-owner, non-superuser,
   NOBYPASSRLS and cannot assume the owner. Review grants to registry and
   heartbeat tables separately. Never commit credentials.
2. Refactor all operational API paths, workers and Python queries to use a
   transaction-local validated scope and the same pinned client for all
   tenant statements. Public endpoints select only published venue context.
   Worker polling, legacy artifact training and aggregate platform reads
   require explicitly designed least-privilege mechanisms.
3. Enable and force RLS only after coverage is complete, test missing/
   invalid/foreign scope, nested transactions, rollback, concurrent tenant
   requests, role escalation and pool reuse. RLS with app-set custom GUCs
   assumes the trusted service controls SQL; it does not protect a role
   allowed arbitrary SQL against choosing its own scope.
4. Verify deployed roles/settings and run two-organization end-to-end
   tests before any activation or invitations. Review backup and recovery.

## Per-location ML architecture (next implementation, not active)

The current model remains limited to the legacy location. Before other venue
forecasts are enabled, use an authenticated internal inference contract with
verified location ID, per-location dataset extraction, and a model registry
keyed by location and version. Store artifact, metadata, feature schema,
dataset cutoff, observed-row count, validation metrics and provenance
together; never fall back to another tenant's model. Publish validated
artifacts atomically and retain the previous version for rollback. Unknown/
sparse or baseline-worse models return explicit unavailable status. Separate
training and serving roles and prohibit cross-venue feature joins. This
increment does not create or train additional model artifacts.

## Tests

- Run all migrations twice on disposable PostgreSQL 16 and run server
  `npm test`. The migration upgrade rehearsal records legacy data, applies
  007, confirms constraints, checks draft rejection, and simulates two
  locations only inside a rollback-only schema.
- Activate RLS only in that disposable schema using a non-owner,
  NOSUPERUSER/NOBYPASSRLS test role. Verify no-context denial, local reads,
  foreign read/update/insert rejection and scope changes. The role and
  schema disappear on rollback.
- Verify the scoped transaction helper on the same checked-out connection
  before/after commit and rollback; reject malformed/unsafe bigint IDs.
- Worker tests use isolated temporary tables and fake send functions to
  verify foreign notification exclusion, orphan preservation, scoped links
  and worker heartbeat. Actual PostgreSQL concurrent worker sessions
  deliver a test row only once through a fake provider.
- Run Python tests with `CROWDCAST_ML_TEST_DATABASE_URL` pointing to the
  disposable DB and client lint/build. No real email, live migration,
  deployed role, provider invitation or hosted model training takes place.

### Local verification (2026-12-22)

- Disposable PostgreSQL 16: migrations 001–007 applied successfully;
  second execution reported up to date.
- Node 24.24.0: all 37 Jest suites / 205 tests passed, including the
  migration upgrade, RLS rehearsal, worker isolation and concurrent delivery.
- Python 3.12.16: all 18 ML tests passed against disposable PostgreSQL.
  Local pandas 2.2.3 and scikit-learn 1.8.0 differ from the pinned CI
  versions (2.3.2 and 1.7.1 respectively); CI remains the pinned-environment gate.
- Frontend lint (13 existing warnings, no errors) and production build passed.
- Production was not contacted, no real email was sent, and RLS enablement
  occurred only in a rollback-only test schema.
