# Module 11.2 — Advanced analytics and reporting

## Scope
- Daily, Monday-start weekly and calendar-month trends aggregate only reported dates within the selected range. Partial periods are not extrapolated; missing dates are not fabricated. Ratios are recalculated from summed counts, not averaged.
- On-demand comparison with the immediately preceding equal-length calendar period. Both responses use the existing authorized analytics summary API. Empty periods or zero percentage baselines are explicitly unavailable.
- Cancellation count and share use cancelled / (non-cancelled + cancelled) bookings by scheduled visit date, not cancellation date.
- Hourly utilization groups listed slots by scheduled start hour, not scan time or simultaneous occupancy. Counts may exceed capacity; ratios are not clipped.
- On-demand saved forecast accuracy uses the existing protected prediction accuracy API. Observed coverage, model MAE/RMSE and booking-baseline MAE share a scale. Missing or inconsistent evidence is withheld, and a model's observed sample does not guarantee future performance.
- Grouped CSV uses selected date range and grouping with explicit counts/rates and empty undefined percentages. Existing daily and slot exports retained. Pending secondary requests abort when the current report or verified session/organization changes.

## Verification
PR #70 merged at `9909b684`; CI run 52576305529 passed on `8f63f77`. User-confirmed Windows tests on that prior code: 29 UI, 275 backend (49 suites), 31 ML, 101 script tests, 12 migrations and replay, disposable backup/restore and restored replay, frontend build and 6 lint warnings/0 errors. Report b4cd3763e7714a21bc1a8178bf105dd6. Browser/mobile not confirmed.

Module 11.2 snapshot: 36/36 UI tests (7 new), frontend lint 6 existing warnings/0 errors, build passed. Full local PostgreSQL regression and actual browser verification remain pending; scratch has no PostgreSQL CLI. No new backend routes, DB changes, dependencies, cloud writes or tenant activation.

## Local verification
Run `npm --prefix client run test:ui`, lint, build, and full disposable local regression as documented. In /admin/analytics under verified legacy admin, generate a synthetic report with records in two periods. Switch day/week/month, compare prior period, inspect cancellation and hour totals, evaluate accuracy, download grouped CSV. Use sparse/empty data and zero baseline, edit dates while comparisons load, and confirm member/draft access remains denied. Check chart and table scrolling on mobile. Hosted release remains blocked by Module 7E.12.11.
