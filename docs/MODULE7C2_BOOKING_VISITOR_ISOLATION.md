# Module 7C.2 — Tenant-isolated booking and visitor management

## Purpose and release boundary

Builds on [7C.1](./MODULE7C_TENANT_API_SECURITY.md). All visitor, school,
booking-management and public ticket endpoints are still Science Express
legacy-only. No location can be selected by a header, request body, query
parameter, booking reference or confirmation code. PostgreSQL migration 005
continues to reject all operational records for draft locations and prevents
their Clerk organization binding. Internal service scope parameters are
reserved for trusted future server context; they are not public API inputs.

## Design and database changes

Migration `006_location_scoped_visitor_email.sql` creates a unique index on
`visitors(location_id, email)` before removing the original global email
unique constraint and redundant nonunique index. Existing rows are not
rewritten. The same normalized email can identify independent profiles at
separate locations in a future activation, while a local duplicate is still
rejected. Other global constraints, including booking reference, confirmation
code and slot time uniqueness, remain in place. The schema snapshot is updated.

Visitor inserts use explicit location IDs. Concurrent upsert uses
`INSERT ... ON CONFLICT (location_id, email) DO NOTHING` followed by a scoped
lookup, so a repeat booking does not overwrite the original profile. School
group inserts and ID lookup are also scoped.

Registration now runs **profile/group insert or reuse + booking + slot
capacity + notification enqueue in one database transaction**. Failed booking
attempts roll back new profile/group rows as well as capacity changes.
The transaction helper returns or discards its connection even on rollback
failure. No provider delivery occurs inside the transaction.

Booking creation locks a scoped slot and checks the referenced individual or
school owner belongs to that same location; writes explicitly use that
location. Cancellation and reschedule lock the scoped booking, verify the
management version again under lock, and alter only slots in that location.
Reschedule locks both slot rows in ascending ID order, preventing the
opposite-direction slot-lock cycle. Closed-slot behavior, capacity checks,
status refresh, notification keys and existing management-token format remain.

Booking details and ticket lookup constrain the booking and all related joins
by location. Management-token authorization first selects a legacy booking,
then carries its DB-resolved bigint location and management version as
immutable request context. GET rechecks that version in the scoped SELECT.
Existing signed tokens remain compatible because globally unique booking IDs
and references are still signed; a valid token for a foreign fixture cannot
select that booking through a public legacy endpoint.
The current token remains a bearer credential; this is not a change to the
token scheme or ticket confirmation-code policy.

## API impact

| Existing route | Change |
| --- | --- |
| POST /api/visitors | Local email deduplication, atomic profile and booking |
| POST /api/school-groups | Atomic group and booking; scoped owner |
| GET /api/bookings/:ref | Legacy scope before token check; scoped version-aware read |
| POST /api/bookings/:ref/management-link | Scoped lookup; same generic 202 for foreign/missing refs |
| PATCH /api/bookings/:ref/cancel | Scoped lock, version recheck, local capacity restoration |
| PATCH /api/bookings/:ref/reschedule | Scoped booking and both slots; no foreign slot transfer |
| GET /api/tickets/:confirmationCode | Legacy-only lookup; foreign confirmation code returns 404 |

The original response fields and route paths remain. A valid legacy booking
continues to work; the earlier response privacy whitelists remain. Public
routes have no implied Clerk tenant membership; no new admin access is added.
Ticket scanning/entry-exit mutations and analytics are separate 7C.3 work.

## Deployment and rollback

- Apply numbered migrations in the target environment before the new API code
  accepts registrations; 006 provides the index required by the upsert.
- Rehearse against a disposable database populated through 005, backup and
  verify before an approved staging/production rollout. Index creation and
  DDL run transactionally and may lock the visitor table; measure duration
  and coordinate a maintenance window if appropriate.
- Applying 006 does not activate a tenant or provision any organization.
- The previous API still works under 005's single-location constraint after
  migration 006. Do not edit a numbered migration or automatically drop
  data/constraints during application rollback. Restoring global email
  uniqueness would require a separately reviewed forward migration and an
  audit for duplicates across locations if future activation occurred.
- This change does not modify live deployment settings or database data.

## Tests and remaining gates

Run `npm run migrate` twice and `npm test` in server with a disposable
PostgreSQL database, plus client lint/build. Two-location fixture tests use
session-local temporary tables with synthetic IDs above JavaScript's safe
integer range; no real tenant mappings or live constraints are changed.
The migration rehearsal runs in a transaction-local schema and tests the
draft-only check before simulating removal solely in the throwaway schema.
Concurrency tests use actual PostgreSQL connections and reserved fake emails.
No real email or provider call is needed.

Remaining prior to multi-tenant activation: scoped scan/events, ticket
verification workflow, analytics, prediction/ML pipeline, notification
delivery worker, composite location foreign keys (including owner references),
location-aware slot uniqueness, database role/RLS design, provisioning and
end-to-end staging validation. The service-level scope checks are not a
substitute for those database and release gates. The earlier global worker
health diagnostics are also still legacy-only.

### Verification record

- Local isolated PostgreSQL: migrations 001–006 applied; second run up to date.
- Migration upgrade rehearsal preserved original visitor rows, rejected
  same-location duplicates and draft writes, and allowed separate profiles
  only after the test-local guard was removed.
- Full Jest/Supertest: **33 suites, 191 tests passed**, ten new tests including
  cross-location lookup, owner/slot join protection, rollback and concurrency.
- Frontend lint completed with 13 existing warnings; Vite production build
  passed.
- Hosted staging, real Clerk identities and GitHub CI are separate release
  verification gates. No live changes, real provider email, or deployment
  were performed.
