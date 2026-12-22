# 7E.5 — Staging rehearsal and release readiness

All new mechanisms are opt-in or read-only. Nonlegacy public booking, delivery and
inference remain blocked; production RLS and activation are unchanged.

## Disposable local rehearsal

- Run the existing local regression runner on a dedicated loopback PostgreSQL 15+
  cluster. To include a backup/restore rehearsal, ensure `pg_dump` and
  `pg_restore` are on PATH and set `CROWDCAST_LOCAL_BACKUP_REHEARSAL=1` before
  `node scripts/test-all.mjs`. It archives only its generated backend database,
  restores into a separate generated database, checks the migration ledger and
  synthetic marker, and replays migrations. Temporary archive and databases are
  removed; no production data or provider calls. Unset the flag afterward.
- The forced-RLS integration fixture exercises two synthetic tenants, scoped
  booking/entry/exit, cross-tenant QR rejection, worker delivery, forecast
  selection and snapshot visibility. Role grants are tested in a rolled-back
  transaction. These are not evidence of real Clerk organizations or hosted roles.
- Optional separate worker in a **local/staging rehearsal only**:
  set `FORECAST_SCHEDULER_ENABLED=true` with a disposable database and test ML
  service, then run `npm run forecast-worker` from server. Defaults: five-minute
  interval, 60-minute lead, 10 slots per batch. Legacy-only, future slots, first
  snapshot only; no fallback snapshot, no notification sends. Stop with Ctrl+C.
  Default disabled; no deployment configuration or automatic startup changes.

## Evidence required before a separately approved cutover

1. Verify two actual Clerk test organizations with distinct admins/staff; repeat
   positive and negative public, QR, booking lifecycle, notification and forecast
   checks without real recipients. Keep draft venue gates in place.
2. Verify separate API, worker, ML and platform non-owner logins with least
   privilege, actual pooling and denied unscoped/cross-tenant access in disposable
   staging. Never apply the role template or enable RLS on production as a test.
3. Pause delivery before cutover; the tenant admin notification dashboard shows
   quarantined, in-flight, expired and previously attempted unsent records.
   Reconcile each uncertain outcome with provider records. Preserve claims and
   idempotency keys; do not automatically clear or resend. Counts are overlapping
   and zero does not prove safe cutover.
4. Record successful restore and migration replay, verify actual staging data
   completeness and recovery objectives separately. Keep a verified prior
   application release and backup; rehearse stopping workers, restoring into a
   new database and validating before switching connections. Never overwrite a
   live database or reverse migrations automatically.
5. Collect prospective forecasts and completed observed attendance per venue;
   compare MAE/RMSE and booked-visitors baseline (7E.4). Synthetic tests do not
   establish real accuracy. Review the platform readiness report and independent
   evidence; obtain explicit approval before any activation, production RLS,
   deployment, or provider cutover.

The readiness response always returns `ready: false`; external evidence and
approval cannot be supplied via environment flags or client requests.
