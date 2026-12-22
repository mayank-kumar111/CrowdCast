# Module 7E — activation readiness

This phase is a release rehearsal, **not activation approval**. Science Express
remains the only operational venue. Existing mapping constraints, public
booking scope, legacy-only notification/ML delivery and disabled production
RLS are unchanged.

## Evidence and verification

- Platform-only GET /api/platform/readiness reports catalog policy presence,
  legacy write guards, RLS/force flags, current runtime role ownership/bypass
  risk, durable claim columns, and mapping state (no user or provider IDs).
  The Super Admin dashboard displays the report. It always blocks activation
  until the following gates are completed; no mutation endpoint is introduced.
- Temporary-table Supertest fixtures simulate a second trusted tenant in test
  code only and exercise reverse-direction scanning, dashboard, analytics,
  notification filtering and mutations. Existing public booking and ML tests
  continue to reject cross-venue access. The actual middleware still denies
  draft organizations; no test-only bypass exists in application code.
- The rollback-only PostgreSQL policy rehearsal checks visibility and
  cross-tenant deletes for all six operational tables under a non-owner role.
  Composite foreign keys remain the integrity backstop.
- Migration 010 adds durable outbox claims with row-atomic acquisition and
  token-checked completion. No session advisory lock spans provider calls.
  Explicit provider rejection or preflight failure permits bounded retries.
  Unknown delivery outcomes and claims older than 15 minutes are quarantined;
  manual requeue is blocked. The original worker may complete using its token.
  The notification key is unchanged. No automated reconciliation or resend
  is provided. Resend's idempotency window is finite, so a stale provider call
  cannot be safely presumed unsent.

## Cutover checklist (separate approval)

1. Stop all old API/worker versions that can send or requeue notifications.
   Inventory existing queued/failed records with attempts > 0; reconcile
   ambiguous historical deliveries before restarting. A migration alone
   cannot establish whether earlier delivery attempts reached the provider.
2. Backup and restore into an explicitly disposable environment. Run both
   migration passes, full regression and worker crash/concurrency exercises.
   Verify operational role is non-owner/NOBYPASSRLS with scoped grants.
3. Refactor every protected/public operational transaction to set verified
   tenant ID within the transaction; validate missing context fails closed.
   Test PgBouncer/Neon transaction pooling and actual RLS using least-privilege
   credentials. Do not lift migration 005 gates until all paths are verified.
4. Implement venue-aware public booking, management links and ML model/data
   isolation. Rehearse two actual test Clerk organizations with distinct
   visitors, staff/admin identities, outbox records and model predictions.
5. Review ambiguous deliveries against provider records, document a controlled
   reconciliation path, rehearse rollback and obtain release approval.
   No production changes, new bindings, invitations, live email or RLS
   activation occur in this phase.

## Run

Use the [local testing guide](LOCAL_TESTING_GUIDE.md) for PowerShell and Bash
with disposable PostgreSQL databases. Run changed-file checks for fast
iteration; full CI remains mandatory for schema/security changes.

### 7E.1 follow-up

[Transaction-scoped context and role readiness](MODULE7E1_TENANT_TRANSACTIONS.md)
implements the Node/Python transaction binding and review-only role grant
template. Actual runtime credential rollout and real staging rehearsals remain
release gates.
