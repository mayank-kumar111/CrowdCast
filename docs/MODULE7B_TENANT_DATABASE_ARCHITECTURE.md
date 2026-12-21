# Module 7B — Tenant Database Architecture

**Status:** Legacy data partitioning and optional organization enforcement implemented. Multi-location operations are not live.
**Baseline:** main `5e1e7ad20ca9fd4325a0501326f3f8b3fceb384a`, after PR #38.
**Related:** [Module 7 architecture and roadmap](./MODULE7_MULTI_TENANT_ARCHITECTURE.md).

## 1. Why this increment exists

The current platform was built for one Science Express location. Different Clerk organizations cannot safely operate on global booking, visitor, scan, dashboard, analytics and notification data. Module 7A created a platform-controlled draft registry; 7B establishes the data partition and trusted request context before changing every query in 7C.

This is a deliberately **legacy-only** partition, not full multi-tenant isolation. The existing application can continue its single-location workflows without requiring an immediate Clerk or Render configuration change. No independent organization may be onboarded until strict enforcement and query isolation have been tested and approved.

## 2. Database relationship model

```mermaid
erDiagram
  LOCATIONS ||--o{ SLOTS : "location_id"
  LOCATIONS ||--o{ VISITORS : "location_id"
  LOCATIONS ||--o{ SCHOOL_GROUPS : "location_id"
  LOCATIONS ||--o{ BOOKINGS : "location_id"
  LOCATIONS ||--o{ VISIT_EVENTS : "location_id"
  LOCATIONS ||--o{ NOTIFICATIONS : "location_id"
  SLOTS ||--o{ BOOKINGS : "slot_id"
  VISITORS |o--o{ BOOKINGS : "visitor_id"
  SCHOOL_GROUPS |o--o{ BOOKINGS : "school_group_id"
  BOOKINGS ||--o{ VISIT_EVENTS : "booking_id"
  BOOKINGS |o--o{ NOTIFICATIONS : "booking_id nullable"
```

Migration `005_legacy_tenant_scope.sql` adds the same BIGINT `location_id` column to each of these six operational tables:

| Table | Location index | Existing data policy |
| --- | --- | --- |
| slots | (location_id, date) | Legacy schedule preserved |
| visitors | (location_id, email) | Legacy visitor data preserved; global customer-account design deferred |
| school_groups | (location_id, id) | Legacy group metadata preserved |
| bookings | (location_id, slot_id) | Booking refs, confirmation codes, management version and timestamps unchanged |
| visit_events | (location_id, booking_id) | Immutable scan history remains linked to the original booking |
| notifications | (location_id, status) | Idempotency key, attempts, provider ID and status unchanged; orphan messages retained |

Migration resolves the actual ID of the single `science-express` legacy registry entry, not an assumed ID of 1. It fails if the legacy entry is missing or does not have legacy status. The constant NOT NULL default backfills pre-existing rows without issuing UPDATE statements that would fire updated_at triggers. It also allows old writers to omit location_id. Each table gets a foreign key to locations and a temporary CHECK constraint allowing only the verified legacy location ID; explicit writes to a draft or unknown location fail even in compatibility mode. Existing global uniqueness and foreign keys are retained because all rows still belong to one location. Location indexes prepare 7C.

Existing messages without a booking are explicitly counted in a migration NOTICE and assigned to the original legacy location, since the source deployment has only one operational location. Their location is retained if their booking is deleted later. If an environment previously imported records from independent venues, stop and reconcile their provenance before migration. This change assumes the historical single-location deployment described by the existing product.

Platform admin grants and the location registry are untouched; the shared notification-worker heartbeat is process-wide and is intentionally not tenant-tagged. No user data is removed. This migration does not create an active destination or rewrite any previously applied migration.

## 3. Verified Clerk organization binding

7B replaces the blanket organization-binding ban with a constraint permitting a nonempty, whitespace-trimmed organization ID **only for the original legacy location**. The unique organization ID constraint remains. New draft locations cannot be bound or activated. Existing platform registry endpoints still reject organization IDs in submitted bodies.

An authorized operator must verify the exact intended Clerk organization ID in the intended environment before binding. A real binding has not been configured by this PR. Database access is privileged; no self-service binding API is provided.

Example parameterized update for the approved legacy organization (bind the exact verified ID as a parameter; do not paste credentials into source control):

```sql
UPDATE locations
   SET clerk_organization_id = $1
 WHERE slug = 'science-express'
   AND status = 'legacy'
   AND clerk_organization_id IS NULL
RETURNING id, slug;
```

An authorized operator must confirm exactly one row changed; stop if an existing mapping is unexpected. Do not overwrite existing mappings casually. For approved revocation use a parameterized update to NULL matching the original verified ID. Do not delete the location. Document all binding changes in operational change logs. In-flight requests may finish; subsequent protected requests query the current mapping.

## 4. Request context and compatibility mode

`server/src/middleware/tenantContext.js` is invoked by existing staff/admin role checks after Clerk verifies identity, active organization and allowed role. It reads the active organization ID only from verified Clerk auth, never from a body, URL, header, or frontend state.

| TENANT_CONTEXT_ENFORCED | Behavior |
| --- | --- |
| Unset or literal false | Temporary legacy-only compatibility; existing role middleware behavior retained; no request.tenant populated |
| Literal true | Require verified legacy organization mapping on every staff/admin request; attach immutable request.tenant |
| Any other value | Fail closed with HTTP 503 on protected requests |

When enabled, an unmapped organization or absent binding is denied with 403, a database failure fails closed via the existing error handler, and an ordinary staff role still cannot perform admin operations. The context contains lossless bigint locationId (string), slug and verified organizationId. Platform administrators are separate; the platform registry and public visitor flows retain their own existing authorization. The Clerk `/api/auth/me` endpoint remains an identity endpoint rather than proof of operational location access.

Compatibility mode is for the existing single-location application only. It retains the old policy that any authenticated organization with an accepted role may reach legacy operational endpoints. **Do not use it with independently managed organizations.** The database prevents draft data writes regardless of this flag, but the guard does not yet inject a location predicate into every service query. 7C must do that, including public and background-worker flows, before any draft may activate.

## 5. Release procedure (no live changes made)

1. Review this PR and CI. Confirm migration 004 applied, database backup is verified, and the source database really has one operational location.
2. Rehearse migration 005 on an isolated environment with representative existing records, including notifications with NULL booking_id. Snapshot data and counts before and after. It adds table constraints and indexes, so assess lock duration and migration timing on production-sized data; schedule a maintenance window if needed. The versioned migration runner uses a transaction to roll back on failure.
3. Deploy the application with the existing compatibility behavior only if needed to preserve the original deployment. No other organization may be invited during this period.
4. Only after explicit operator approval and verification of the existing Clerk organization, bind the legacy location and configure TENANT_CONTEXT_ENFORCED=true in the intended environment. Do not change the Clerk instance, revoke users, or introduce new organizations during this step. Test existing staff/admin workflows, unmapped organization denial and role enforcement in staging before considering production.
5. Ensure public booking, reschedule, QR flow, occupancy, exports, notification delivery/requeue and ML predictions still work as a single-location system. Do not send real test emails without recipient approval.
6. Complete Module 7C before removing legacy-only CHECK constraints, changing per-location uniqueness, binding drafts, adding multi-location public operations or removing compatibility mode.

If migration fails, stop release and diagnose. If an application rollback is required before activation, the prior app can continue writing with legacy defaults; retain migration 005 and data unless a reviewed forward repair or restore is necessary. If enabling strict mode denies the intended organization, verify the mapping and environment rather than weakening access or creating a new organization; temporarily reverting the flag (only with operator approval) restores the prior legacy policy and is unsafe for multi-organization deployment.

## 6. Verification

Local tests use disposable PostgreSQL only. `tenantArchitecture.test.js` covers all six table defaults, non-null and draft-write constraints, draft binding denial, real Clerk middleware with mocked identities, mapped versus unmapped role authorization, untrusted header rejection, role separation, missing mappings and invalid flag values. `tenantMigration.test.js` rehearses 001–005 transactionally in a disposable schema, deliberately uses legacy ID 42 and checks all original values, timestamps, orphan notifications and old writer defaults.

To run locally from server with a disposable DATABASE_URL and NODE_ENV=test:
```bash
npm run migrate
npm run migrate
npm test
```

The first run should apply missing migrations and the second should report no additional migrations. Never run the regression suite on staging or production data.

### Verification record

- 30 Jest/Supertest suites, 174 tests passed against disposable local PostgreSQL.
- Fresh migrations 001–005 succeeded; second migration run applied none.
- Rehearsed an actual upgrade from 004 with legacy slot, visitor, school group, booking, scan and linked/orphan notification fixtures. All six tables received location IDs; every pre-existing field, including timestamps, was unchanged; legacy organization mapping remained NULL.
- Transaction-scoped migration test verified a non-default legacy ID (42). The reference schema was applied twice successfully in a separate disposable schema.
- Frontend lint completed with existing unrelated warnings; Vite production build passed. No live Clerk, Neon or Render settings were changed. CI and staging verification are still required.

## 7. Module 7C next

- Resolve tenant context for each protected operation and scope database queries at the service boundary.
- Resolve public booking/ticket location server-side with verified tokens; prevent cross-tenant booking and reschedule.
- Add composite same-location foreign keys and replace global slot/email uniqueness only after all related write paths have been migrated. Define visitor-account model explicitly first.
- Scope analytics, exports, predictions, notification delivery/requeue and scan transitions, including fallbacks.
- Add two-location isolation and concurrency tests, audit operational role changes and verify no data leakage.
- Remove compatibility mode and temporary legacy-only constraints only under a reviewed, tested activation migration. No draft organizations or actual tenant bookings until this gate passes.
