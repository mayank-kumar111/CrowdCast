# Module 7D — Super Admin dashboard and staged organization management

## Scope and safety

The platform administrator is the app owner/operator with a **verified Clerk user ID explicitly allowlisted** in `platform_admins`. Neither an organization's admin role nor a request header grants platform access. Existing venue staff/admin authorization and legacy-only APIs are unchanged.

`/platform` is a separate, lazy-loaded dashboard. It verifies the current session against `GET /api/platform/me`, displays a platform nav link only when authorized, discards authorization/data on identity changes, and fails closed on 401/403. The backend rechecks its allowlist on every request and locks the allowlist row within mutations.

The dashboard can create inactive drafts, filter and paginate the registry, view counts and audit history, verify an existing Clerk organization as a **candidate**, suspend/resume draft onboarding and preview a least-privilege staff invitation. The last action does not collect addresses, send email, create an invitation or enqueue a future send. No provider writes exist in this module.

## Migration 008

Apply only on a disposable database or an explicitly approved staging target. Existing migrations are unchanged. Migration 008 adds nullable candidate ID, verification timestamp and onboarding suspension timestamp on `locations`, plus an audit table. A unique expression index covering both the operational ID and candidate ID prevents cross-location duplicate reservations. DB checks keep all onboarding state draft-only. The legacy-only operational binding constraint and all tenant write gates stay intact. RLS remains disabled; no data activation or role provisioning.

Successful mutations and their audit events are committed in one transaction. The audit table records action, verified actor, venue and timestamp only; no invitation recipient, provider payload or credential. Foreign keys prevent deletion of audited locations. The application has no audit edit/delete route; database administrators are still trusted (not a tamper-proof audit store). Existing drafts have no retroactive audit event. A repeated identical candidate or suspension/resumption does not duplicate mutation events. Competing candidates are rejected rather than overwritten. Preview records the explicit request each time.

## API

All routes under `/api/platform` require Clerk authentication and platform allowlist; responses are no-store.

| Method / path | Behavior |
|---|---|
| GET /me | Verified platform role and user ID |
| GET /summary | Registry counts; verification flag |
| GET /locations?page=1&limit=25&state=verified | State: legacy, draft (unverified), verified, suspended |
| POST /locations | Existing strict draft creation |
| POST /locations/:id/organization | Exact JSON `{ "organizationId": "org_..." }`; read-only provider verification, then atomic candidate reservation |
| POST /locations/:id/suspend | Empty JSON; pause draft onboarding |
| POST /locations/:id/resume | Empty JSON; resume draft onboarding |
| POST /locations/:id/invitation-preview | Empty JSON; fixed `org:member` preview, delivery disabled |
| GET /audit?page=1&limit=25 | Paginated latest platform audit events |

IDs are validated lossless PostgreSQL bigint strings. 401/403: authentication/authorization; 404: missing record; 409: conflict, legacy/suspended/ineligible draft, duplicate reservation; 422: invalid inputs/unverified organization; 503: provider disabled/unavailable. No arbitrary role, operational status or binding inputs are accepted.

## Safe staging rehearsal

1. Use the [local testing guide](LOCAL_TESTING_GUIDE.md) to run all checks, including migration 008 and replay, on disposable databases. Tests mock Clerk calls.
2. For a separately authorized staging rehearsal, configure Clerk and explicitly provision a platform allowlist entry using approved database procedures. Do not use a production secret in a local .env. Leave the optional verification flag unset/false by default.
3. Sign in with the allowlisted account; open `/platform`; create a draft. An organization admin/staff account without the platform allowlist must be denied. Confirm the venue remains draft.
4. Only with permission to perform read-only calls in the correct Clerk test instance, set `PLATFORM_ORGANIZATION_VERIFICATION_ENABLED=true` there. The server uses Clerk's documented `clerkClient.organizations.getOrganization({ organizationId })` API, checks exact returned ID, bounds wait time and sanitizes provider errors. [Clerk reference](https://clerk.com/docs/reference/backend/organization/get-organization). Verify an existing test organization; duplicate reservation and replacement are blocked. Pause/resume onboarding, preview staff invitation and check audit.
5. Do not create organizations, send real test invitations, bind candidates operationally, activate venues or enable RLS. Candidate existence is a point-in-time provider check, not proof of ownership/membership or authorization. Explicit re-verification and independent binding approval are required at release. Compatibility mode from 7B still permits legacy org-role access and must not be used to onboard independent organizations. Draft suspension pauses onboarding only; it does not suspend an existing Clerk organization/user or legacy venue access.

## Module 7D.2 follow-up

See [controlled test-instance provisioning and invitations](MODULE7D2_CONTROLLED_CLERK_OPERATIONS.md) for migration 009 and separately gated provider writes. The 7D read-only candidate path remains non-operational. No real provider operation was performed in development.

## Remaining release gates

Provider organization creation/invitation delivery, venue administrator assignment, replacement or release of reservations, operational suspension/revocation, verified tenant binding and activation remain separate approved changes. They require idempotent provider operations, reconciliation/compensation for partial failures, least-privilege access, privacy/retention policy, authorization enforcement, two-location tests and explicit release approval. See [7C.4](MODULE7C4_TENANT_DATABASE_SECURITY.md).

Rollback application code only if required; keep additive migration and audit data. Do not drop a live registry/audit table or clear a reservation automatically. No live services were modified by this implementation.
