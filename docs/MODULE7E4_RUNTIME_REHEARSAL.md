# Module 7E.4 — runtime rehearsal and prospective evaluation

- Staff QR verification uses `POST /api/visit-events/verify-ticket` with
  confirmation code and optional venue slug. Verified staff tenant context
  controls lookup; entry/exit optionally recheck the code under the booking lock.
  Manual booking-reference entry remains available.
- Worker batches pin one registry scope from selection through durable claim.
  Explicit draft scopes cannot select, quarantine or claim notifications.
  Existing claims, idempotency, management links and uncertain-outcome handling
  remain unchanged. No draft delivery or Clerk mapping is enabled.
- Staff can explicitly save the first pre-start slot prediction using
  `POST /api/predictions/slots/:slotId/snapshot` (dashboard button). Capture
  uses server-derived features, validates upstream provenance, and rechecks
  schedule/capacity and absence of entry scans before inserting; subsequent captures return the original.
  Uses the existing legacy UTC slot timestamp convention, not a new venue timezone.
- `GET /api/predictions/accuracy?from=YYYY-MM-DD&to=YYYY-MM-DD` compares model
  MAE/RMSE and booking baseline MAE for completed, unchanged slots with observed
  entry scans. First entry per booking counts; no-scan slots are unobserved,
  not zero. Partial scans, late entries or low samples can bias metrics;
  this is prospective observed-attendance evaluation, not calibrated safety
  forecasting. No automatic snapshot scheduler or real-world accuracy claim.
- Migration 012 adds a legacy-write gate and prepared policy; production RLS
  stays disabled. Runtime grant template is review-only. Verify in a disposable
  PostgreSQL database with the existing local test runner. Rehearse two
  organizations with mocked identity/provider, then require separately approved
  staging, backup/restore, durable-worker cutover and activation.
