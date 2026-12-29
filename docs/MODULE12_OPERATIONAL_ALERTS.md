# Module 12 — Intelligent alerts and operational recommendations

## Scope
Staff dashboard contains a directly accessible, filterable operational advisory panel using the existing scoped summary and prediction endpoints. The verified staff role and session/organization remount gate all reads. No new endpoints, persistence, outgoing delivery, autonomous action, or dependencies.

- Separate booking pressure (upcoming non-closed slots), scan-based checked-in counts (selected current local date, including closed slots if visitors remain), and reviewed upcoming ML forecasts. Attention starts at 80% of listed capacity, high pressure at 100%; thresholds are planning cues, not certified safety limits. No clipping of measured ratios. Forecasts must match date, slot/time, capacity, booking count, model provenance, reviewed baseline status and future schedule. Unavailable coverage is explicit; no all-clear from absent evidence.
- Advice is for human review of arrival flow/coverage, never automatic capacity, booking or admission changes. Alternative open upcoming slots use remaining booking seats, below 80% booked, excluding known high scan or reviewed forecast pressure; unknown forecasts remain unknown.
- Dashboard polling is sequential, abortable, scoped by date and verified identity; failures withhold stale data. Forecast requests are separately keyed to upcoming slot inputs, refreshed at 60 seconds, so ordinary 10-second dashboard polling does not repeatedly abort slow forecasts. Date changes, input changes and scope unmount cancel requests. Forecasts are revalidated at render time. Server-side authorization is authoritative.
- Dashboard and slot prediction SQL project calendar dates as YYYY-MM-DD text; scope filters, parameters, legacy gate and snapshot behavior unchanged.

## Evidence
PR #72 merged at `89734b92`; code-head CI 52590941729 passed. User-confirmed Windows regression on `32f213c`: 42 UI tests, 275 backend/49 suites, 31 ML, 101 scripts, 12 migrations/replay, disposable backup/restore with ledger and synthetic marker, restored replay, frontend build, 6 lint warnings/0 errors. Local report 620d178e86b745749b5cbc7b94662852.

Module 12 snapshot: 49/49 UI tests (7 new), one focused mocked backend date/scope contract passed, lint 6 warnings/0 errors, build passed. Full new-code local PostgreSQL regression and browser/mobile verification pending (scratch has no psql). No real crowd assessment, model accuracy, hosted or safety certification claimed. No cloud changes, deployment, credentials, production RLS, or tenant activation.

## Local verification
Run UI tests, lint, build and full disposable regression. Sign in as verified legacy member/admin, open /staff/dashboard and Operational alerts. For synthetic fixtures compare booking pressure, scan counts and reviewed forecasts, thresholds and alternatives; confirm wrong-slot/unavailable predictions do not produce forecast alerts. Switch dates/session during requests, simulate API error, confirm no stale alerts, member/direct draft denial and mobile layout. Review guidance against on-site procedures; no admission automation.
