# 7E.6 — Controlled staging verification

**No hosted staging, provisioning, live delivery, RLS switch, or activation is
performed by these tools.** A passing local rehearsal is not release approval.

## Prerequisites (operator review before setup)

Use only a dedicated disposable local staging API and PostgreSQL database; no
production data, tunnels, proxies or live credentials. Separately approve any
Clerk test-instance setup or binding first. Prepare:

- Clerk test instance (server `sk_test_`), legacy test organization and verified
  but unbound draft organization. Two distinct accounts per organization:
  admin and staff; a fifth, separately allowlisted platform admin with no active organization.
- Set staging API configuration: `PLATFORM_PROVIDER_ENVIRONMENT=staging`,
  `PLATFORM_PROVIDER_WRITES_ENABLED=false`, `TENANT_CONTEXT_ENFORCED=true`,
  `NOTIFICATION_WORKER_ENABLED=false`, `FORECAST_SCHEDULER_ENABLED=false`.
  Stop any other delivery/scheduler processes separately. These flags only
  describe the process configuration, not the actual state of external workers.
- A synthetic legacy booking with an active confirmation code and an existing
  entry event; no real recipients. The draft remains inactive and cannot
  receive an operational binding. Do not perform fixture scans or test bookings
  against a real service. Existing [7E.5 rehearsal](MODULE7E5_STAGING_READINESS.md)
  verifies lifecycle writes in disposable DB tests.

## 1. Read-only HTTP matrix

Set these variables in a temporary terminal process; use your approved local
Clerk test-session token acquisition method. Tokens expire; obtain fresh ones as
needed. Never print/copy them into logs, commit them, or share them in chat.

| Variable | Value |
|---|---|
| `CROWDCAST_STAGING_VERIFY` | `1` (explicit confirmation) |
| `CROWDCAST_STAGING_API_URL` | `http://127.0.0.1:5000` (example; numeric loopback only) |
| `CROWDCAST_STAGING_LEGACY_ADMIN_TOKEN`, `CROWDCAST_STAGING_LEGACY_STAFF_TOKEN` | Two legacy test session JWTs |
| `CROWDCAST_STAGING_DRAFT_ADMIN_TOKEN`, `CROWDCAST_STAGING_DRAFT_STAFF_TOKEN` | Two draft test session JWTs |
| `CROWDCAST_STAGING_PLATFORM_TOKEN` | Fifth test session JWT |
| `CROWDCAST_STAGING_DRAFT_SLUG` | Verified draft fixture slug |
| `CROWDCAST_STAGING_FIXTURE_CODE`, `CROWDCAST_STAGING_FIXTURE_REF` | Synthetic ticket code/reference |

Run `node scripts/verify-staging.mjs`. The preflight checks the platform report
before probing tenant accounts; failures exit nonzero. It uses fixed localhost
paths and does not follow redirects. Except for the read-only ticket lookup POST,
all requests are GET. It checks recognized distinct identities, verified draft
candidate, public discovery, legacy crowd/attendance/forecasts, wrong venue QR,
foreign draft access, and notification/administrative boundaries. Outputs only
check labels and status, not response bodies. The test confirms draft denial,
not positive multi-venue operation. Clear the temporary variables or close the
terminal afterward.

## 2. Read-only runtime role rehearsal

In a separate reviewed disposable PostgreSQL database named
`crowdcast_staging_<fixture>`, apply the existing review-only role template
and separately provision four distinct non-owner LOGIN identities (not the
template NOLOGIN groups). Do not apply this to an existing live database. No
login or grants are created by the verifier.

Set `CROWDCAST_STAGING_ROLE_VERIFY=1` and the four connection variables
`CROWDCAST_STAGING_API_DATABASE_URL`, `CROWDCAST_STAGING_WORKER_DATABASE_URL`,
`CROWDCAST_STAGING_ML_DATABASE_URL`, `CROWDCAST_STAGING_PLATFORM_DATABASE_URL`
to those local login URLs, with numeric loopback and matching database name.
Run `node scripts/verify-runtime-roles.mjs` after installing server dependencies.
It checks effective representative privilege boundaries, no privileged role
membership/ownership, distinct logins, no activation grants, and rollback scope
cleanup on reused pool connections. It never writes data or changes RLS.
The real service pool wiring/hosted logins and forced RLS still need independent
verification; these checks do not prove full role compatibility. Clear URLs
from the terminal afterward.

## 3. Provider reconciliation and release evidence

The legacy admin notification dashboard exposes a paginated metadata-only
review list for the same uncertain-outcome predicate as the aggregate count.
Use `GET /api/notifications/reconciliation/items?page=1&limit=50` for the
read-only list. It omits recipients, message bodies, raw claims and idempotency
keys. Match provider message IDs (where known) with independently reviewed
test-provider evidence. If there is no provider ID, treat the outcome as
unconfirmed; do not clear, requeue, or infer that the notification was not sent.
Any provider calls or manual resolution require separate approval.

Record the commit, time, PASS/FAIL summaries, isolated environment, and reviewer
for each verification. Keep sensitive identifiers and provider evidence outside
the repository. Complete backup/rollback checks and real prospective accuracy
evidence separately. The platform report remains `ready: false` even if all
local checks pass. No approval or activation endpoint is added.
