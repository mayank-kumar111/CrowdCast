# Module 7 — Multi-location architecture and platform administration

**Status:** 7A and 7B implemented; new locations remain draft-only. Organization mapping for the legacy location is supported but has not been provisioned; enforcement is opt-in until reviewed cutover. Multi-location booking is not yet enabled.
**Baseline:** main `54956e40bac97dadd02b90002ea5f0624a6d68f3` (Modules 1–6, including notification monitoring and worker hardening).
**Audience:** maintainers, developers, database operators and reviewers.

## 1. Product goal and decisions

CrowdCast should serve multiple independently operated tourist destinations, museums and venues. A platform administrator manages the registry; destination administrators manage their own location and staff; tourists discover destinations and book visits without receiving operational privileges.

Choose one tenant per location initially. A verified Clerk Organization maps to at most one location, with no implicit trust based on an organization name or a client-supplied ID. If later a customer owns multiple venues, introduce an explicit customer-to-location relation rather than silently sharing data. PostgreSQL is authoritative for the location-to-organization mapping and platform-administrator allowlist. Clerk is authoritative for user identity and organization membership. Do not store passwords or Clerk tokens in PostgreSQL.

A platform administrator is not an organization administrator, and is not automatically a destination operator. The platform-admin capability is explicitly provisioned by a trusted database operator, not inherited from Clerk's `org:admin` or editable user metadata. Existing public booking-management token flows remain separate from staff authentication; signed-in visitors may be introduced later.

## 2. Original architecture audit (before 7B)

| Existing area | Finding | Multi-tenant requirement |
| --- | --- | --- |
| Slots | One global schedule; unique (date, start_time) | Location ID; unique (location_id, date, start_time); location-local time zone; capacity updates scoped |
| Bookings | Global reference and slot relation | Location-scoped booking operations; composite foreign key prevents rescheduling to another location |
| Visitor and school records | Shared profiles and global visitor email uniqueness | Define global customer identity vs tenant-specific profile access; restrict PII to an authorized booking/location, avoid exposing global lookup |
| QR tickets and management tokens | Booking references and signed time-limited management tokens | Resolve references and tokens server-side; include/verify location context; never trust route parameter alone |
| Visit events | Linked to booking; entry/exit deduplication | Scope scans and occupancy by location; ensure booking belongs to scanner's authorized tenant |
| Notifications | Global outbox and admin log | Derive location from booking; retain location even if booking is deleted; isolate recipient/log/requeue reads; preserve original notification idempotency |
| Dashboard/analytics | Global aggregates | Filter all joins, counters, exports and reports by authorized tenant |
| ML | Global model/dataset pipeline | Label training/serve records by location, avoid tenant leakage, report sparse-history uncertainty |
| Clerk RBAC | Existing staff/admin roles require an active organization, but operational queries are not tenant-scoped | Enforce mapped location on backend; deny unmapped, suspended and cross-tenant requests before query; re-audit legacy policy |

**Important:** the current shared operational APIs cannot safely serve multiple independent Clerk organizations. Do not invite another destination's employees into a live CrowdCast environment until the location-scoping cutover is tested and enabled. The foundation does not fix existing shared operational data access. Legacy organization access must be audited before opening enrollment.

## 3. Target authorization matrix

| Capability | Platform admin | Location admin | Location staff | Visitor |
| --- | --- | --- | --- | --- |
| Register draft destination | Yes | No | No | No |
| Activate/suspend destination | Planned, after isolation gate | No | No | No |
| Invite location admin | Planned, approved organization mapping | No | No | No |
| Invite local staff | No by default | Own location only | No | No |
| Manage slots and capacity | No implicit access | Own location | As explicitly granted | No |
| View analytics and notification logs | Approved aggregates only by default | Own location | Limited occupancy | No |
| Scan tickets | No implicit access | Own location | Own location | No |
| Browse published destinations | Yes | Yes | Yes | Yes |
| Create/manage booking | Public visitor flow; own booking | Authorized local operations | Authorized local operations | Own booking |

Only the platform-admin registry abilities in the first row are implemented in 7A. 7B adds legacy location scoping and optional organization enforcement. Remaining tenant-specific capabilities are design targets, not claims of existing features.

## 4. Phase 7A: historical implementation and schema

The new numbered migration `database/migrations/004_platform_location_foundation.sql` creates:

- `platform_admins`: explicit allowlist keyed by verified Clerk user ID, with grant timestamp. Empty on installation. Revocation uses deletion, checked on the next request.
- `locations`: bigint ID, canonical unique slug, display name, city, country code, registry status, reserved Clerk organization ID, creation actor and timestamp. All new locations are drafts; no activation or organization mapping is allowed at this stage (database check constraints enforce this).
- One `science-express` legacy marker; no invented location metadata or organization mapping. No historical operational records are reassigned. No existing operational table is altered.

The schema snapshot is updated for reference; numbered migrations are the deployment source of truth. Do not edit migrations 001–004 once applied. Use subsequent migrations.

### API contract

Every endpoint requires a genuinely authenticated Clerk session, then a database lookup for explicit platform access. No active Clerk organization is required. No email-based shortcuts, client role headers, or org-role fallback. Responses carry `Cache-Control: no-store`. Auth is server-side and no public location APIs are introduced.

| Method | Route | Response |
| --- | --- | --- |
| GET | /api/platform/me | 200, `{"success":true,"data":{"role":"platform_admin"}}` |
| GET | /api/platform/locations?page=1&limit=25 | 200, `data` array and `pagination:{page,limit,hasNext}`; sorted by ascending ID |
| POST | /api/platform/locations | 201, created draft; 409 if slug already exists |

POST accepts only:
```json
{
  "slug": "example-museum",
  "name": "Example Museum",
  "city": "Example City",
  "countryCode": "IN"
}
```

Slug: lowercase ASCII letters/digits with single hyphens, 1–80 chars. Name: 1–160, city: 1–100, both trimmed. Country code: two uppercase letters (syntax validation only; ISO membership validation deferred). Page defaults to 1, max 100000; limit defaults to 25, range 1–100. Invalid inputs return 422; unauthenticated 401; authenticated but not allowlisted 403; missing Clerk config 503. Database failures fail closed with existing error handling. IDs are PostgreSQL bigint strings in JSON. Creation is atomic by unique slug; no provider or organization API calls occur. Actor is the authenticated user, not client input. The registry stores creator identity internally but does not return it in list responses.

No PATCH, DELETE, organization binding, invitation, activation, public listing, location bookings, or platform-wide PII access in this increment. The legacy marker is not a selectable new destination.

### Bootstrap and revocation (operator-only, after approval)

1. Verify the intended platform owner's exact immutable Clerk user ID in the intended Clerk instance. Never infer from email, username or organization role.
2. Verify the target database/environment and backup; run numbered migrations. Do not grant access by applying this migration alone.
3. An authorized database operator uses a parameterized SQL client to insert the verified ID: `INSERT INTO platform_admins(clerk_user_id) VALUES ($1) ON CONFLICT DO NOTHING`. Bind the ID separately. Do not commit it, passwords or tokens to source control.
4. Sign in as the owner and use the authenticated API to read the registry and create an approved draft. Confirm a separate ordinary Clerk organization administrator receives 403.
5. To revoke the role, use a parameterized delete: `DELETE FROM platform_admins WHERE clerk_user_id = $1`. An already in-flight request may finish; all subsequent requests recheck membership.
6. Record grants/revocations in restricted operational change logs. A dedicated audited privilege-management UI is deferred; never permit self-grant via API.

Use a local or isolated staging test database only for regression tests. No production administrator is provisioned by this pull request.

## 5. Incremental migration and release plan

1. **7A (this change):** registry, explicit platform authorization, draft registration, tests and documentation.
2. **7B (implemented):** introduce legacy-only location IDs, constraints, indexes and optional legacy Clerk organization enforcement. See [7B database cutover and tenant context](./MODULE7B_TENANT_DATABASE_ARCHITECTURE.md). No live binding has been made; compatibility mode must not be used to onboard independent organizations.
3. **7C (in progress):** [7C.1 slot and notification API scope](./MODULE7C_TENANT_API_SECURITY.md) adds explicit tenant predicates while retaining the legacy-only gate. [7C.2 booking and visitor isolation](./MODULE7C2_BOOKING_VISITOR_ISOLATION.md) scopes registrations, management links, tickets and booking mutations. [7C.3 scanning, analytics and ML](./MODULE7C3_SCANNING_ANALYTICS_ML_ISOLATION.md) scopes operational reports and restricts ML to legacy-only. [7C.4 database integrity, worker and RLS readiness](./MODULE7C4_TENANT_DATABASE_SECURITY.md) adds composite foreign keys, location-scoped slot schedules, legacy-only delivery and staged RLS policies. Remaining release gates: session-affine worker locking or durable claims, runtime scoped transactions and non-owner roles before enabling RLS, and per-location models. Do not rely on RLS alone or a database owner that bypasses RLS.
4. **7D:** [platform dashboard and staged organization management](./MODULE7D_PLATFORM_ONBOARDING.md) adds verified candidate reservations, draft suspension/resumption, audit and staff invitation previews. [7D.2 controlled provisioning and invitations](./MODULE7D2_CONTROLLED_CLERK_OPERATIONS.md) implements disabled-by-default test-instance provider operations and reconciliation. Operational binding, live provider operations and activation remain separately approved release work.
5. **7E:** switch on multi-tenant feature flag only after two-location end-to-end isolation tests, migration rehearsal, backup/restore verification, and explicit release approval. Implement public discovery with published-only locations, location-specific booking/availability and accessibility metadata. Preserve existing Science Express links or provide compatibility redirects.

Before making a column NOT NULL, prove every old row was backfilled; validate row counts, booking reference/confirmation code uniqueness, historical occupancy, queue idempotency and notification counts. Apply new constraints in small, reviewed increments. For a failed migration, stop writes and restore from a verified backup or use a reviewed forward corrective migration; do not destructively delete legacy data. For 7A, app rollback to the previous version leaves unused additive tables in place; do not drop or delete real registry records as an automatic rollback.

## 6. Testing and production release gates

- Fresh database: `cd server && npm run migrate`, repeat to verify migrations are idempotently tracked.
- Existing database: rehearse migration from 001–003 with representative records; compare those records before/after.
- Backend: `npm test` using only disposable PostgreSQL. New platform integration tests mock Clerk identity but exercise real middleware, PostgreSQL and Express. Test unauthorized/ordinary admin, staff, list validation, body mass assignment, duplicate concurrency, database activation constraints and role revocation.
- Frontend: from client, `npm run lint` and `npm run build` as CI regression checks. No frontend changes in this milestone.
- Before tenant activation: separate tenants A/B, verify cross-tenant list, direct-ID, booking token, QR, reschedule, analytics/export, ML and requeue attempts are denied; ensure root platform role does not imply tenant role; test staff permissions, revoked and suspended users.
- Use only fake recipients in tests. Do not send actual email, invite real users, modify live Clerk/Render/Neon configuration, or deploy automatically without approval.
- Monitor migration success, DB query latency and errors. Record the commit and verified CI run before approving merge. Use staging rehearsal and maintain a rollback decision.

### 7A verification record

Local, isolated PostgreSQL verification: all four migrations applied on a fresh database; the second run applied none. Starting from migrations 001–003, a fixture booking, visitor, slot, visit event and notification were created, then migration 004 was applied. JSON snapshots of all seven legacy tables were unchanged; the platform allowlist remained empty and the registry contained exactly one legacy marker. Full Jest/Supertest regression: 28 suites, 167 tests passed. Frontend lint completed with existing unrelated warnings; Vite production build passed. GitHub CI and the real Clerk/staging environment remain separate release checks.

## 7. Module 7B implementation

See [Module 7B — Tenant Database Architecture](./MODULE7B_TENANT_DATABASE_ARCHITECTURE.md) for migration 005, operational tables, compatibility defaults, verified legacy organization binding, enforcement flag, rollback and test record.

## 8. Subsequent product roadmap

After Module 7 isolation is complete: original professional UI/UX and design system (Module 8); public discovery and destination details (9); crowd forecasts and heatmaps with source/uncertainty labels (10); crowd-aware trip planner and grounded multilingual assistant (11); virtual queues and ticket wallet (12); optional paid tickets/passes and commercial operations (13); production verification, observability, privacy and resilience (14). Security/testing belongs in every increment. Add Redis, real-time infrastructure, geospatial indexing, and 3D assets only when measured requirements justify them. No claim of market uniqueness or prediction accuracy without research and validated data.

### Module 7E — activation readiness

See [activation readiness and cutover checklist](MODULE7E_ACTIVATION_READINESS.md).
Durable outbox claims and symmetric disposable tenant rehearsals do not lift
legacy constraints or enable RLS.
