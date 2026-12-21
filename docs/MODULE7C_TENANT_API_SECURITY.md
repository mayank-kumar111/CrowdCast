# Module 7C — Tenant API security

## 7C.1: slot and notification boundary

This is the first security increment after Module 7B. It is intentionally
**not a multi-tenant launch**. Migration 005 still requires every operational
row to belong to Science Express and forbids organization binding for drafts.
No new migration, live organization mapping, worker execution or activation
is required by this change.

### Trust boundary

- Verified Clerk organization and role are checked by the existing role
  middleware. With `TENANT_CONTEXT_ENFORCED=true`, the server resolves the
  existing legacy location binding and supplies an immutable tenant context.
  Missing/unmapped organizations are rejected with 403.
- Controller code passes only `req.tenant.locationId` to administrative
  slot and notification operations. Client-provided IDs in headers, query
  parameters and bodies are not used as the authorization scope.
- The shared SQL helper binds a PostgreSQL bigint (not a JavaScript Number).
  Missing context chooses the unique Science Express legacy registry record
  with a scalar subquery, not ID 1 or an unfiltered query. No legacy record
  means no matching reads/updates and a NOT NULL failure on inserts.
- Public slot endpoints always use the legacy scope, even if a request
  contains another location ID. No public location selection exists yet.
- Compatibility mode still permits organization roles under the pre-existing
  policy, but the updated queries target only legacy data. This mode is
  **not a substitute for verified organization authorization**.

### Updated operations

| Existing route or service | Scope |
| --- | --- |
| GET /api/slots and GET /api/slots/:id | Legacy venue, existing date/status options |
| POST /api/slots | Admin organization context or transitional legacy fallback, explicit location on insert |
| PATCH /api/slots/:id/status | Admin scope in UPDATE; foreign IDs return 404 |
| Slot status refresh | Scope on both lookup and update (current booking callers use legacy fallback) |
| GET /api/notifications | Scope before status/provider filtering and pagination; same-location booking join |
| GET /api/notifications/stats | Scoped counters |
| GET /api/notifications/health | Scoped queue counters; existing worker/process health remains **global**, legacy-only |
| POST /api/notifications/:notificationId/requeue | Same scope on SELECT FOR UPDATE and UPDATE; foreign IDs return 404; failed-only transition and original key preserved |
| Booking notification enqueue | Scope on booking lookup, same-location joins to slot/visitor/school, persist booking location on outbox |

Notification outbox retries preserve prior behavior, including resetting delivery
attempts and retaining the idempotency key. No new endpoint, permissions,
client design or external email behavior is introduced. Existing public
availability and admin dashboard contracts are retained.

### Verification

Run only against a disposable PostgreSQL database:

```sh
cd server
npm run migrate
npm run migrate
npm test
```

`tenantScopedApis.test.js` uses PostgreSQL session-local temporary copies of
tables on one dedicated connection, containing two synthetic location IDs
beyond JavaScript's safe integer limit. This simulates foreign rows without
disabling production constraints or altering existing organization mappings.
No real email is sent. It covers public query/header spoofing, direct-ID
access, admin write scope, notification list/filter/stats, scoped joins,
failed requeue, unmapped organization/staff rejection and compatibility
fallback. Existing concurrency tests verify one successful retry and
preserved idempotency. Existing 7B tests continue to enforce draft-only
database constraints.

### Remaining 7C isolation work / release gate

1. Implemented in [7C.2 — booking and visitor isolation](./MODULE7C2_BOOKING_VISITOR_ISOLATION.md): scoped booking creation, management links/token verification, cancellation/reschedule, visitor/school-group access and same-location owner/slot checks.
2. [7C.3](./MODULE7C3_SCANNING_ANALYTICS_ML_ISOLATION.md) scopes scans, visit events, dashboards, analytics and legacy ML queries. Remaining: worker delivery/management-token queries, independent location models, and separation of global health diagnostics before multiple tenants exist.
3. Add composite foreign keys and location-scoped uniqueness where required;
   retain global uniqueness for opaque references when justified. Review
   PostgreSQL RLS as defense in depth with a non-bypass role, local transaction
   scope and pool-leakage tests.
4. Complete two-location end-to-end testing with real scoped organizations in
   isolated staging; audit all operational queries and ML/Python access.
5. Only then build provisioning/invitations and activation under 7D/7E.

Do not remove migration 005's legacy-only checks, enable additional Clerk
organization bindings, or represent this slice as complete tenant isolation.
No live environment changes, deployment or merging are part of this work.

### 7C.1 verification record

Disposable local PostgreSQL: five migrations applied, repeat run up to date.
Jest/Supertest: **31 suites, 181 tests passed**, including seven new tests.
Frontend lint exited successfully (13 existing warnings); Vite production
build passed. Real Clerk and hosted staging were not exercised, and GitHub
CI remains a separate review gate.
