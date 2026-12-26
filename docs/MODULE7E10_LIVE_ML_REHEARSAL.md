# 7E.10 — Local live ML HTTP and prospective accuracy rehearsal

This one-shot rehearsal connects the actual Python ML HTTP handlers and Node
forecast service through a temporary loopback server. It uses the dedicated
ML and API database logins, not the owner. No dependency changes, migration,
production configuration, RLS switch or tenant activation.

## Prerequisites

Use the existing synthetic database `crowdcast_staging_roles` from 7E.7–7E.9,
with exactly one historical slot, visitor, booking `STAGING001`, and
one-person entry, no preexisting forecast snapshots, and the single inactive
`crowdcast-draft-staging` venue. The historical slot must be on a **completed
UTC calendar day**; the training implementation excludes today's rows.
If it is not historical yet, wait until the next UTC day instead of backdating.
The existing synthetic notification can remain; no worker is started.

Stop local API, ML, frontend, workers and schedulers during this rehearsal.
Use the four dedicated runtime login URLs from 7E.7/7E.8 and set:

- `CROWDCAST_STAGING_ROLE_VERIFY=1`
- `CROWDCAST_STAGING_LIVE_ML_VERIFY=1`
- `CROWDCAST_TEST_PYTHON` to the interpreter with the installed ML
  dependencies (Windows: `.venv-ml-test/Scripts/python.exe`).

No Clerk or provider credentials are required. The launcher creates a
per-run ML internal key and passes only loopback configuration and interpreter
essentials to the child. No key appears in output. Never run this against
real visitor data.

```sh
node scripts/verify-live-ml.mjs
```

## Expected seven reported checks

1. Four-login preflight.
2. Actual loopback ML HTTP health, scoped prediction, API-key denial and
   invalid/nonlegacy scope denial.
3. Sparse-history peak forecast gate remains closed.
4. API-role live forecast capture and immutable repeat.
5. Premature accuracy withheld.
6. After the actual clock reaches the new synthetic slot end, observed
   prospective metrics: **MAE 1, RMSE 1, booked baseline MAE 0**.
7. Rollback removes the synthetic slot, booking, entry and snapshot.

The ML process trains on the original one historical observed row into a
temporary directory; it runs the existing FastAPI routes with bootstrap and
refresh disabled, serves no external interface, and shuts down at the end.
A one-row model predicts one visitor, with insufficient holdout history.
The temporary future slot has two booked visitors. The API uses the real
scoped feature query and live ML HTTP call before the slot starts. The
synthetic entry of two visitors is inserted using the actual database
clock after slot start, not backdated. Accuracy is evaluated after slot end.
The rehearsal waits approximately 25 seconds for the short test slot,
with bounded polling. The model deliberately loses to the booked baseline;
these metrics verify computation, **not production prediction quality**.
If the slot would cross UTC midnight, retry away from the boundary.

All API-side fixture writes occur inside one rollback-only transaction,
with service savepoints and explicit synthetic IDs (no sequence increments).
There is no real booking or staff scan request. The API service's optional
internal database adapter is used only for the rollback rehearsal; defaults
are unchanged. A forced shutdown can leave a temporary ML folder under the
OS temp directory, but no repository/production artifact is written.

Real prospective accuracy requires naturally occurring held-out attendance
and multiple snapshots; hosted staging, two-active-tenant service flows,
provider reconciliation and release approval remain separate gates.
