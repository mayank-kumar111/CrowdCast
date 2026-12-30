# Module 15 — Production readiness and optimization

This first increment adds repeatable frontend performance regression evidence and
closes the local/CI UI-test gap. It does not certify production readiness.

## Performance guardrails
From repository root:
```powershell
npm --prefix client run build
node scripts/check-frontend-build.mjs
node --test scripts/tests/frontend-build-budget.test.mjs scripts/tests/local-test-runner.test.mjs
```
The local frontend regression now runs lint, UI tests, build and bundle budget
in an isolated source copy. CI also checks the production build budget.
No dependency changes. The checker does not fetch URLs, load app configuration,
or print artifact contents. It rejects missing generated references, invalid assets,
and source maps in the root or flat assets directory. Gzip is computed locally
for comparison, not a claim about actual CDN compression, transfer time or
Core Web Vitals. Vite HTML module scripts/preloads/stylesheets are deduplicated;
lazy JavaScript is counted in total and largest-chunk figures.

| Metric | Module 15 snapshot | Budget |
|---|---:|---:|
| Initial JS | 115.6 KiB | 175 KiB |
| Initial CSS | 7.9 KiB | 24 KiB |
| Largest JS chunk | 123.8 KiB | 180 KiB |
| Total JS | 291.3 KiB | 450 KiB |

Budgets permit ordinary build variation; changes require review of measured
impact. The figures were obtained on the local frontend snapshot (not hosted).

## Readiness checklist (not a release authorization)
- [ ] Current exact commit CI green and full Windows local regression, including
  UI, disposable backup/restore and restored migration replay; record report ID.
- [ ] Review client/server lockfile and Python dependency advisories. Run
  dependency audits separately against trusted registries with explicit approval;
  inspect results and remediate individually. No dependency audit executed here.
- [ ] Browser smoke: public reservation, QR ticket, authenticated staff and
  admin routes, keyboard navigation, narrow screens, disconnect/reconnect,
  error/empty states. Use synthetic local data and separate test accounts only.
- [ ] Measure page performance and accessibility on representative devices;
  gzip budget is not a real user performance benchmark.
- [ ] Review existing request IDs, redacted error logging, health/readiness
  routes and monitoring/alert owner; prove failure handling in isolated staging.
- [ ] Verify tenant authorization, role isolation, worker idempotency, scoped ML,
  and two-tenant end-to-end rehearsal. Existing cloud CONNECT blocker and
  release-gate constraints remain unchanged. No production RLS/activation.
- [ ] Obtain explicit approval for any deployment, migration, external audit,
  credential enablement or tenant activation. Verify rollback and backups first.

## Evidence
Targeted: 60 UI tests, 12 script tests (6 new budget tests + 6 runner tests),
production frontend build and budget passed; 6 existing lint warnings/0 errors.
Frontend-only isolated runner passed; no database or ML suite rerun for this
increment. Full Windows regression and actual PR CI pending. No hosted
monitoring, load test, cloud change, deployment or merge performed.
