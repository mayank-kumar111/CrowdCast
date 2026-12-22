# Module 7D.2 — Controlled Clerk provisioning and invitations

## Scope

The existing platform dashboard now supports a deliberately **test-instance-only**
workflow: create a Clerk organization for an inactive draft, invite one initial
venue administrator, verify their acceptance, then invite staff with the fixed
member role. Inspect/reconcile operation status and revoke pending invitations.
No provider operations are scheduled in the background. No venue is activated,
no operational mapping is changed, no RLS is enabled and no implicit membership
is assigned to the platform operator.

A 7D read-only verified candidate proves existence, not ownership; it cannot be
used for invitations in this workflow. Only an organization created and marked
by this workflow can be used. Accepted invitations establish membership in Clerk,
not authorization to CrowdCast operational APIs.

## Gates (all required; off by default)

- Verified Clerk user ID in the platform allowlist; no org-role shortcut.
- `PLATFORM_PROVIDER_WRITES_ENABLED=true` and
  `PLATFORM_PROVIDER_ENVIRONMENT=staging`.
- `CLERK_SECRET_KEY` must have the Clerk test-instance prefix; live keys are
  refused. Never paste or commit any key. The code calls the fixed Clerk Backend API.
- `TENANT_CONTEXT_ENFORCED=true` and an explicitly verified, non-null legacy
  operational organization binding must exist. Verify this on **all** API
  instances before enabling operations and never revert to compatibility mode
  while independent organizations/memberships exist.
- A securely generated, stable `PLATFORM_INVITATION_DEDUP_KEY` of at least 32
  characters, configured only in the approved staging secret store. Do not rotate
  without a reviewed migration/reconciliation plan: key-tag mismatch blocks new
  invitations and status verification rather than silently bypassing deduplication.
- Explicit confirmation per provider write; draft must be non-suspended for
  creation/invites. Status reconciliation and pending-invitation revocation may
  operate for a suspended draft. No real-provider operation was performed in
  development/CI tests.

Do not change live provider/deployment settings or apply a live migration without
separate approval. The test secret prefix and staging setting are safeguards,
not proof of the surrounding deployment environment. Use a dedicated test
Clerk instance and disposable test database for rehearsal.

## API (platform-only, no cache)

All routes are scoped to `/api/platform/locations/:id`; existing platform
routes remain in place.

| Method and suffix | Body / behavior |
|---|---|
| GET /provider-operations?page=1&limit=25 | Local operation ledger, pagination, eligibility |
| POST /provision-organization | `{"confirm":"create-test-organization"}` |
| POST /admin-invitation | email and `"confirm":"send-test-invitation"`; fixed org:admin |
| POST /staff-invitation | email and same confirmation; org:member, initial admin must be confirmed accepted |
| POST /provider-operations/:operationId/reconcile | Empty body for org/status; optional providerId for unknown invitation, GET only |
| POST /provider-operations/:operationId/revoke | `{"confirm":"revoke-test-invitation"}`; pending only |

The dashboard presents local operation state and separate provider invitation
status (pending/accepted/revoked/expired); an accepted invitation is not a new
operational venue permission. Email addresses are sent only in the explicitly
confirmed request to Clerk and never returned/stored in the local ledger or audit.
An unknown invitation can be reconciled by inspecting the exact invitation ID
in the authorized Clerk test dashboard. The API verifies the record's organization,
role, exact ID, private operation marker and keyed recipient digest.

## Durability and failure recovery

Migration 009 adds an operation ledger and extends audit action values. A claim
is committed with its audit before any network write. A unique reservation
permits one organization claim and one initial administrator claim per draft;
a keyed recipient digest deduplicates addresses across roles for that venue.
The fixed operation UUID is embedded in private provider metadata; organization
slug is derived from the UUID. Clerk organization slugs must be enabled in the
test instance. Creation omits created_by, so the platform admin is not implicitly
enrolled. Invitation expiry is seven days. Provider requests are bounded and
not automatically retried; redirects are refused. See the official [organization
creation](https://clerk.com/docs/reference/backend/organization/create-organization)
and [invitation creation](https://clerk.com/docs/reference/backend/organization/create-organization-invitation)
references.

The database serializes competing claims and blocks the existing manual candidate
verification path while a provisioning claim exists. Successful external results
are recorded atomically with local candidate/ledger state and audit. If the
provider response is lost, malformed, rejected, or the local commit fails,
the claim remains started or needs_review. Repeated requests return that claim,
not a second POST. In-progress claims have a 60-second reconciliation delay to
avoid racing an active request. Reconciliation only reads the original provider
record, never replays the POST. A mismatched/not-found record remains blocked;
an operator must investigate in the approved test instance. No automatic
provider deletion, replacement, re-invitation or membership removal. A revoke
claim follows the same no-replay rule; reconciliation records observed revocation.
An invitation that is already accepted is not revocable through this endpoint.

A claim authorizes the immediate attempt; later actor revocation cannot undo an
already dispatched external call. Finalization records the external fact; it
does not grant operational authorization. The ledger/audit are not tamper-proof
against a database administrator. The recipient HMAC and key tag are pseudonymous
data; restrict access, preserve the secret, approve retention and incident
handling before production. Raw provider payloads, recipient emails, dedup tags
and secrets are not emitted in local API results or audit history.

## Rehearsal and release

1. Run local regression checks against disposable databases; verify migrations
   001–009 and replay. All provider HTTP is mocked in CI.
2. Once specifically authorized, configure an isolated Clerk test instance with
   organization slugs, verified legacy binding, tenant enforcement, test key and
   dedup secret. Confirm old legacy authorization and cross-org rejection first.
3. Register an inactive draft. Provision and verify the private provider marker;
   send an invitation only to an approved test recipient. Accept the administrator
   invitation and use read-only status reconciliation. Then exercise staff invite
   and revoke on an approved test recipient. Verify the draft never grants
   operational access. Do not dry-run against a production Clerk instance.
4. Leave flags off on live services. Operational binding, creation with live keys,
   re-invitation/role changes, operational membership revocation, retention and
   release/activation remain separately approved work. Candidate reservations
   and the operation ledger survive app rollback. Never clear claims automatically.
