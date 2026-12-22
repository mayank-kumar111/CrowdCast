# Module 7E.2 — Public directory and booking
Public discovery at `/venues` lists only eligible venues. The API exposes
slug, name, city and country code, never organization IDs or onboarding data.
`/venues/:slug` provides slots, individual/school bookings, tickets and secure
booking management. API counterparts under `/api/venues/:slug` reuse the
existing validated controllers and tenant-scoped services. Scope comes from the
server-resolved slug, never headers or request data. Closed slots are excluded.
Unlisted, invalid and disabled venues return 404. Booking reference alone does
not authorize management; the existing signed version-bound token is required.

Migration 011 defaults all venues to non-public and explicitly permits only
Science Express (legacy). Existing constraints, RLS state and worker scope are
unchanged. Old URLs remain legacy-compatible, including email management links.
The public flag is not a legacy shutdown switch. No platform write operation
can enable another venue via this module.

## Verification
Run `scripts/test-all.ps1` (Windows) or `bash scripts/test-all.sh` (Linux)
using the disposable local PostgreSQL setup in LOCAL_TESTING_GUIDE.md.
The new Supertest suite builds a disposable schema, checks migration constraints
and simulates two venues there only. It checks directory metadata, slot scope,
registration rollback, ticket isolation, management token and reschedule scope,
and outbox branding; no emails are delivered.

## Before enabling a second venue
Approval and separate migration are required to relax legacy constraints.
Verify non-owner database roles, stage tenant-aware notification delivery
(including management URLs and scanner lookup), venue-specific ML and timezone
handling, and recheck venue eligibility inside write transactions when dynamic
activation/closure is introduced. Perform two-organization end-to-end tests.
Never enable RLS or venues as part of this change.
