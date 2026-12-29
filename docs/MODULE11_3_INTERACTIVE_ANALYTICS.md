# Module 11.3 — Interactive analytics and business intelligence

## Scope
- Date presets for last 7, 30 and 90 inclusive local calendar days; selecting a preset clears the previous report until Generate report is pressed. Existing validation and request cancellation remain.
- Current trend chart switches between visitor counts and capacity utilization across day/week/month groups. Ratios are weighted by listed capacity; zero capacity is unavailable, and values above 100% remain visible on an expanded common scale.
- Weekday and scheduled start-hour heatmap offers recorded entries, booked visitors, entry utilization and booked utilization. Cells aggregate listed slots within the selected report; missing slots are not zeros, zero denominators are unavailable, and selectable keyboard-operable cells expose counts, capacity and ratios. Intensity is relative to the selected metric, not a live crowd measurement.
- Previous-period comparisons retain the existing table and add paired bars with separate shared scales for each metric. All data comes from existing protected report responses. No new endpoints, dependencies, permissions or database changes.

## Evidence
PR #71 merged at `96a4da98`; code head `da9a6c7` CI run 52578899832 passed. User-confirmed Windows regression: 36 UI, 275 backend (49 suites), 31 ML, 101 script tests, 12 migrations and replay, disposable backup/restore with migration ledger and synthetic marker, restored replay, build and 6 lint warnings/0 errors. Report 9fa5c2107c99477993209d068e487394. This is prior-code local evidence, not hosted or new-code evidence.

Module 11.3 snapshot: 42 UI tests (6 new), frontend build and lint passed (6 existing warnings, 0 errors). Full local regression and browser/mobile interaction pending; no PostgreSQL CLI in scratch. No cloud changes, deployment, RLS toggle or tenant activation.

## Local verification
Run UI tests, lint, build, full local disposable regression. Open /admin/analytics as a verified legacy admin. Generate a synthetic report containing multiple weekdays/hours, measured zeros and zero capacity; switch chart view and grouping, verify proportions and no missing-as-zero values, select heatmap cells using keyboard and mouse, compare previous period, validate presets and mobile horizontal scrolling. Check draft/member denial and stale-response cancellation. No real attendance or hosted release claim.
