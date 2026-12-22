# Module 7C.3 — Tenant-scoped scanning, analytics and ML

## Boundary and authorization

Existing staff/admin routes use the Clerk organization RBAC middleware. With
`TENANT_CONTEXT_ENFORCED=true` it resolves the verified legacy organization
to an immutable bigint location ID. Controllers pass that trusted ID to
services, never a query/body/header location ID. Compatibility mode still
uses the legacy venue, not all venues; it does not authorize onboarding new
organizations. Migration 005's operational and Clerk binding constraints
remain unchanged. No migration is required beyond 006.

| Existing API | Scope |
| --- | --- |
| POST /api/visit-events | Staff/admin; lock local booking; derive event location from booking; update only that booking on exit |
| GET /api/visit-events/:ref | Staff/admin; scoped booking/event/slot joins; foreign or missing reference returns 404 |
| GET /api/visit-events/crowd | Staff/admin; local latest scan and per-slot aggregates, matching all join locations |
| GET /api/dashboard/summary | Staff/admin; local booking counters, slot capacities and live occupancy |
| GET /api/analytics/summary | Admin; local daily, capacity, slot, hour, peak and attendance aggregates |
| GET /api/predictions/slots/:slotId | Staff/admin; local slot features, legacy model only; foreign slot returns 404 without upstream call |
| GET /api/predictions/peak-periods | Staff/admin; verify legacy location before ML call; other internal scopes return 503 |

Scan insert and booking completion remain transactional. The booking lock
serializes entry/exit for the same booking; deterministic latest-event order
uses scan timestamp then event ID. An exit increments the management version
only once. The current date filters for stale scans, capacity calculations,
analytics response fields and existing ML unavailability/evaluation behavior
are preserved. No new client UI or route contract is introduced.

## ML isolation — deliberate legacy restriction

This increment does **not** train independent models for new destinations.
The existing Random Forest artifact and feature contract belong to the
single-venue application. Node rejects a nonlegacy forecast scope before
calling the ML service. Python's dataset extractor and peak-period SQL now
independently join the legacy location registry and match location IDs across
slots, bookings and visit events. Training targets and ranking exclude foreign
rows, including invalid cross-location joins. Historical single-venue model
artifacts are retained; the periodic refresh will read only legacy rows.

The Python prediction endpoint still accepts feature vectors and the existing
optional internal ML API-key contract. It has no tenant-selection input; it
does not grant a role or authorize a location. Keep the API key configured and
restrict service access in approved environments. A future per-location model
registry, training provenance/metadata validation, versioned artifacts and
evaluation per venue are required before enabling any additional tenant ML.
No actual model accuracy improvement or readiness is claimed by this scope
change.

## Tests

From server with a disposable PostgreSQL database:

```sh
npm run migrate
npm run migrate
npm test
```

Frontend: `npm run lint` and `npm run build` in client.

Python: with ML requirements installed and a disposable PostgreSQL URL set in
`CROWDCAST_ML_TEST_DATABASE_URL`:

```sh
python -m unittest discover -s ml/tests -p 'test_*.py' -v
```

Node two-location fixture tests use per-connection temporary tables, including
bigint IDs beyond JavaScript's safe integer range, cross-location invalid
joins, forged selectors, unmapped organization and staff permissions. They
never change the operational constraints or real Clerk mappings. Existing
Module 2 tests now race simultaneous scans using real database connections.
ML integration tests execute the actual Python SQL against isolated temporary
tables; CI supplies PostgreSQL 16 for those tests. Without the explicit test
URL, the two integration tests are skipped. Tests do not contact the live ML
service or send email.

## Remaining release gates

- [7C.4](./MODULE7C4_TENANT_DATABASE_SECURITY.md) scopes the legacy delivery worker and health, adds composite FKs and slot uniqueness, and prepares RLS policies. Production role/context wiring and worker connection-affinity/lease verification remain separate release gates.
- Add per-venue model artifacts and verified training/evaluation isolation.
- Complete two-location end-to-end checks with verified organizations before
  provisioning/activation. Continue to reject draft operations in production.

No live changes, deployments, real email, activation or organization
provisioning are performed by this increment.

### Verification record

- Isolated PostgreSQL 16: migrations 001–006 applied, repeat up to date.
- Jest/Supertest: **34 suites, 197 tests passed**, six new scoped tests and
  strengthened concurrent entry/exit tests.
- Python: **18 tests passed**, including two real PostgreSQL scope tests.
  The local Python environment used installed dependencies (pandas 2.2.3,
  scikit-learn 1.8.0); CI uses the repository-pinned requirements. Pandas
  emits its existing DBAPI connection warning.
- Client lint completed with 13 existing warnings; Vite production build
  passed. GitHub CI and hosted staging are separate verification gates.
