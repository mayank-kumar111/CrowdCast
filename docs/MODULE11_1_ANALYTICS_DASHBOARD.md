# Module 11.1 — Advanced analytics dashboard

## Scope
Reuse the existing admin-only GET /api/analytics/summary and tenant-scoped
operational transaction. No new chart dependencies, endpoints, schema, role
or release-policy changes. Calendar date projections use explicit SQL
YYYY-MM-DD text to avoid PostgreSQL driver/host timezone shifts. No change to
scope predicates or parameter binding.

- Responsive eight-KPI overview: non-cancelled bookings, booked visitors,
  recorded entry counts, recorded attendance rate, booked/actual utilization,
  cancellations and listed capacity.
- Daily paired bars use a common maximum across booked and recorded series.
  Values may exceed bookings or capacity; no clipping, invented values or
  missing-day interpolation. Peak day/hour and slot ranking require recorded
  entries. Recorded entry counts are not unique visitors, no-show evidence,
  or live crowd. Rates have no value when their denominator is zero.
- Date range is limited in the UI to 366 inclusive calendar days. Editing it
  clears the previous report; cancellation and query identity prevent stale
  results and mismatched CSV dates. Existing AdminRoute remounts per verified
  session/organization. Malformed reports and inconsistent summary counts
  are rejected. CSV exports use only the loaded report, with empty percentages
  for zero denominators, and retain the existing columns and filenames.
- Loading, error/retry, no records and no recorded attendance are distinct.
  Existing VenueDrishti visual tokens and chart primitives are reused.
- Mobbin web analytics dashboard searches returned INVALID_ARGUMENT twice;
  no external reference was retrieved or copied.

## Evidence (2026-12-29)
PR #67 merged; its code-head CI 52264507836 passed. Reused the existing
branch from current main, preserving branding and governance changes.
Snapshot: 29 UI tests passed (8 new), frontend build passed, lint 6 existing
warnings and zero errors. Targeted mocked backend contract test 1/1 passed
(scope, lossless bound ID, calendar projections and entry ratio).
Existing protected routes and server scope retained; no DB integration
or real attendance claims from mock data.

Full local regression, actual browser/mobile smoke and latest PR CI pending.
Local PostgreSQL binaries unavailable in the scratch environment. No Neon,
Render, credential, deployment, production RLS or tenant activation changes.

## Local verification
Run `npm --prefix client run test:ui`, `npm --prefix client run lint`,
`npm --prefix client run build`, and the existing full local runner with an
explicit disposable cluster. With local backend and Clerk test org, open
`/admin/analytics` as verified legacy admin. Select a range containing
synthetic slots and recorded entries; confirm bars/ratios/export range.
Check empty range, invalid range, refresh, fast date switches, and admin vs
member/draft access. Confirm mobile dates, wrapping and chart/table scrolling.
Hosted release remains blocked by Module 7E.12.11.
