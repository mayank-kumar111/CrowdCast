# Module 13 — AI model intelligence and offline MLOps review

## Scope
- Existing staff forecast page includes a reliability coverage panel: matching upcoming reviewed vs unreviewed vs missing estimates, observed training-row range and explicit coverage vs accuracy distinction. Current booking count must match the returned forecast in addition to slot/date/capacity/provenance. Existing observed historical MAE/RMSE/baseline analytics and protected endpoints remain unchanged. Coverage does not verify runtime model version or real attendance accuracy.
- New `ml/scripts/audit_model.py` is an offline, standard-library-only, read-only CLI. Requires an explicit local CSV and exact expected location ID; optional JSON metadata and model file. No database connections, dotenv loading, joblib/pickle deserialization, training, output writes, network or publication. Mixed or unknown location input is refused; only aggregate quality counts are emitted. Raw rows, IDs, paths and model contents are not printed. Size limits: CSV 32 MiB, metadata 1 MiB and model hash 256 MiB.
- Quality checks: required unique headers, slot identity/duplicates, calendar/time consistency, integer counts, capacity and occupancy consistency, observed/fallback target provenance, excluded current/future UTC dates. Actual entry counts above capacity counted without clipping; booked-over-capacity blocks review. Only completed observed rows count toward the existing 30-row review floor. No training authorization.
- Drift screen uses two consecutive 30-day UTC windows before cutoff, each needing >=10 completed observed rows. Reports descriptive mean shifts for capacity, booking count, booked visitors, booked occupancy and observed target. >=20% absolute relative mean change is a review heuristic (not a statistical drift test); zero baseline has no relative percent and a nonzero recent value triggers review. Sparse windows explicitly unavailable; invalid/duplicate/overbooked datasets block the drift screen.
- Metadata checks single-location identity, existing feature order/target, row counts, chronological holdout, nonnegative finite MAE/RMSE, and consistency of baseline decision. Optional SHA-256 fingerprints identify input bytes, not a loaded model version or cryptographically verified dataset/model/metadata pair. Dataset reviewability is separate from evaluation or drift evidence; it never approves retraining or publication.

## Windows local usage
Test: `& .\.venv-ml-test\Scripts\python.exe -m unittest ml.tests.test_model_audit`.

With an explicitly authorized **existing local synthetic** CSV and its location ID (substitute actual paths/ID; do not use production extracts):
```powershell
& .\.venv-ml-test\Scripts\python.exe ml/scripts/audit_model.py --dataset "path/to/synthetic.csv" --location-id "1"
```
Optionally add `--metadata "path/to/model_metadata.json" --model "path/to/model.joblib"` to inspect metadata and hash model bytes only. `--as-of YYYY-MM-DD` selects historical cutoff, not future; default current UTC date. Exit 0 means dataset reviewable only, 1 quality/row-floor blocked, 2 refused input. Do not treat zero exit as approval. No training command is called. View /staff/predictions with existing verified staff auth and synthetic slots for reliability coverage.

## Evidence
PR #73 merged at `9fcf3edb`; code-head CI 52603495664 passed. User-confirmed Windows regression on `ad06e38`: 49 UI, 276 backend/50 suites, 31 ML, 101 scripts, 12 migrations/replay, disposable backup/restore and restored replay, build, 6 lint warnings/0 errors. Report 40bf9fd6c5eb46adb982e1b033558cf6.
Module 13 snapshot: 52 UI tests (3 new), 8 new Python offline audit tests, build passed, 6 lint warnings/0 errors. Python audit tests use synthetic fixtures only; no real dataset reviewed or model loaded. Full regression, browser/mobile and hosted verification pending. No production RLS, cloud, runtime retraining or model publication changes.
