# Module 10 — Intelligent crowd forecasting and visitor planning

## Scope and data contracts

- Public date/venue slot browser recommends up to three upcoming open slots
  with the most remaining booking seats using existing public slot data.
  The ranking is availability, not a quiet-time or attendance prediction.
  It excludes closed/full and already-started slots using the existing UTC
  scheduling convention. No public access to staff forecasts.
- Staff forecasts compare booked visitors and estimated attendance with
  capacity-normalized bars. Only validated schedule/slot and provenance
  matches are shown; unvalidated estimates are explicitly labeled. Ranked
  peak periods require the existing server/ML readiness and holdout
  baseline-beating evidence, plus matching upcoming slots. No missing
  forecast is converted to zero or used to invent a quiet period.
- Historical date range uses the existing staff-only accuracy GET with
  366-day maximum span, observed/completed/missing coverage, MAE, RMSE and
  booking baseline comparison. Observed sample performance is not a
  claim of real-world or future model performance.
- Date/refresh/Clerk identity/organization changes invalidate old displayed
  forecast requests; read requests cancel on cleanup. Existing explicit
  save-first-forecast action remains server-authorized; no automatic writes.
  Backend staff authorization and legacy-only scope are authoritative.

No new dependency, endpoint, model training/publication, database schema,
provider, role, credential, RLS, tenant activation or deployment change.
Public AI recommendations remain blocked pending separately reviewed
public data contract and release evidence.

## Verification (2026-12-28)

PR #64 merged at 48b7a0c: code-head da5826a CI 52252260330 passed.
User local Windows report showed 11 UI tests, frontend build and nine lint
warnings/zero errors; screenshots confirmed desktop home, venue directory
and staff dashboard rendering. Mobile and detailed interaction checks
were not independently confirmed.

Module 10 frontend snapshot: 18 UI tests passed (7 new), build passed,
lint eight historical warnings/zero errors. New tests cover upcoming
availability ranking, malformed/mismatched forecasts, peak readiness
and duplicate/closed/past slots, historical range validation, missing
attendance and observed evidence markup. Full local regression and
interactive browser/service smoke not run for this increment; latest
PR CI must be checked before merge.

## Local smoke

Use the existing isolated local PostgreSQL database, Clerk test instance
and local ML service. Disable notification/provider writes and scheduler;
never enable hosted runtime for these checks.

- Run `npm --prefix client run test:ui`, `npm --prefix client run lint`,
  `npm --prefix client run build`.
- Open `/venues/science-express`, pick a date with future synthetic slots;
  check remaining-seat recommendations, closed/full exclusion, date
  switching and booking links. No real visitor bookings solely for testing.
- As an authorized test staff account open `/staff/predictions`; compare
  booking/forecast bars when a local model responds. A missing ML service
  or insufficient observed history should withhold unavailable evidence.
  Change date and test organization changes; confirm stale output disappears.
- Evaluate a historical range with saved synthetic observations and another
  with no entries; check observed counts and null/missing metrics. Do not
  assert model accuracy from synthetic fixtures.
- Retain 7E.12.11 hosted release blockers.
