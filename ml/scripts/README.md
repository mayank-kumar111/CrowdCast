# Module 3 dataset pipeline

`build_dataset.py` reads the existing PostgreSQL booking, slot, and visit-event tables and creates one training row per slot.

## Target definition

- If a slot has recorded entry events, `target_visitors` is the observed number of visitors entering that slot.
- If a slot has no entry scans yet, `target_visitors` falls back to `booked_visitors` so the dataset remains usable while the system is collecting real attendance history.
- `target_source` identifies which target was used: `observed` or `booking_fallback`.

## Run

From the repository root:

```powershell
cd ml
python -m pip install -r requirements.txt
cd ..
python ml/scripts/build_dataset.py
```

The default output is:

```text
ml/data/visitor_flow_dataset.csv
```

The generated CSV is intentionally ignored by Git because it may contain project data. Do not commit real visitor PII or production database extracts.

## Deployment behavior

The ML web service build installs dependencies only; it does not query PostgreSQL or train a model as part of the image build. At runtime, `ml.runtime_model` starts a background bootstrap task that retries dataset extraction and model training at the interval configured by `ML_BOOTSTRAP_RETRY_INTERVAL_SECONDS` (default 60 seconds). This allows the HTTP service to start while PostgreSQL is temporarily unavailable or while no observed attendance rows have been collected yet.

The `/health` response reports `model_loaded: false` and a degraded model status until training succeeds. Prediction requests return HTTP 503 while no model artifact exists; the application does not fabricate predictions or silently train from booking-fallback targets. The bootstrap task retries until a first model can be trained, and a separate background task retrains every six hours by default (`ML_MODEL_REFRESH_INTERVAL_SECONDS`) so newer attendance data can be included without a manual redeploy.

## Evaluation and baseline

Only rows with `target_source=observed` are used for model fitting or evaluation. Once there are at least 30 observed slot rows, training sorts by slot date/time and holds out the latest 20% of rows. The Random Forest is compared on that chronological holdout against a transparent baseline that predicts `booked_visitors` as the actual attendance. Metadata records MAE, RMSE, Random Forest R², the holdout period, and whether the Random Forest beats the baseline on MAE. With fewer than 30 observed rows, evaluation is skipped rather than reporting an unstable score.

## Peak-period forecasts

The authenticated `GET /peak-periods` endpoint ranks slots in the next seven days by predicted attendance. It returns `available: false` until there are at least 30 observed training rows and the Random Forest's chronological-holdout MAE is lower than the booked-visitors baseline. When a model is not sufficiently evaluated, the endpoint explains why it is unavailable instead of displaying unverified peak forecasts. Requests can optionally specify a date and a `limit` from 1 to 20; send `X-ML-API-Key` matching the configured `ML_API_KEY`. Both prediction endpoints require it; health remains public.

## Module 7E.3: offline per-location rehearsal

Use only an approved isolated database and local trusted artifacts. The same commands
work in PowerShell and Bash (replace the example ID with the disposable fixture ID).
For the existing legacy venue, the default runtime pipeline still refreshes its
identity-tagged model; old untagged artifacts are not served and are retrained at startup.

```shell
python ml/scripts/build_dataset.py --location-id 9007199254740995 --output ml/data/venue-b.csv
python ml/scripts/train_model.py --location-id 9007199254740995 --dataset ml/data/venue-b.csv
python ml/scripts/predict.py --location-id 9007199254740995 --capacity 100 --booking-count 5 --booked-visitors 20 --day-of-week 2 --slot-hour 10
```

Scoped CSVs carry lossless registry IDs; mixed/mismatched datasets are rejected.
Artifacts and evaluation metadata live under `ml/models/locations/<id>/`; no
foreign-artifact fallback. Only load locally generated joblib artifacts. Scoped training
excludes today's and future outcomes using the UTC calendar date. Retrospective booking
features are not historical point-in-time snapshots; holdout results are not a guarantee
of live prediction accuracy. Sparse models are labeled unvalidated; peak ranking remains
withheld unless the minimum observed history and baseline comparison pass.

Node obtains the location from its transaction, transmits it to the key-authenticated
ML service, and rejects missing or mismatched response IDs. The Python service verifies
the operational registry and the artifact's embedded identity; draft models can be
rehearsed offline only. No draft location can be served or activated through this module.
Set the same private `ML_API_KEY` in both services locally, without committing it.
