# CrowdCast — project state

As of 2026-12-26; baseline main `b64efc83`, PR #58 merged. Confirm current
branch, PRs and CI before edits; this document is not live status.

## Completed
- Modules 1–6: booking, scanning, crowd analytics, ML, auth and notifications.
- 7A–7C.4: platform registry, tenant foundation and legacy-scoped operational
  APIs; migration 007 integrity and worker isolation. RLS policies prepared,
  not enabled. See [architecture](MODULE7_MULTI_TENANT_ARCHITECTURE.md).
- PR #44: Windows/Linux local test runner; PR #45: dependency remediation and
  Windows verification documentation.

- PR #46: compact AI context, agent instructions and state handoff; full CI
  run 51013084983 passed.
- Phase 2: changed-area tests, committed path index, local health report,
  opt-in hook, PR/prompt templates and [workflow ADR](adr/0001-safe-local-first-ci.md).
  PR #47 CI run 51016163333 passed.

## Last verified baseline
- User's Windows report on 2026-12-22 (lockfiles `39fd5f8`): 205 backend
  tests / 37 suites, 18 ML tests, 15 script tests = 238 passed; migrations
  001–007 and replay passed; frontend build passed; 13 lint warnings, no
  errors; zero disposable databases remained.
- PR #45 head `721dcd3`: GitHub CI run 51010954325 succeeded.
- Both production npm audits and full frontend audit reported zero issues;
  backend full audit reported 18 moderate dev-only findings. See
  [local testing guide](LOCAL_TESTING_GUIDE.md). Counts are historical,
  not claims about later commits.

## Next
Module 7D: [staged platform onboarding](MODULE7D_PLATFORM_ONBOARDING.md) adds
platform dashboard, migration 008, verified candidates, audit, suspension and
non-delivering staff invitation preview. PR #48 CI run 51018886648 passed (215 backend, 18 ML, 28 script tests, migrations 001–008 and replay).
7D.2: [controlled test-instance provisioning](MODULE7D2_CONTROLLED_CLERK_OPERATIONS.md) adds migration 009, durable claims, admin/staff invitations, read-only reconciliation and pending revocation. Verify PR/CI before treating as merged.
PR #49 merged; preceding CI passed 230 backend tests / 41 suites, 18 ML,
28 script tests, 9 migrations and replay; frontend build passed, 13 lint
warnings and no errors.
7E: [readiness report, durable outbox claims and isolation rehearsal](MODULE7E_ACTIVATION_READINESS.md).
PR #50 CI run 51024258432 passed (239 backend tests / 41 suites, 18 ML,
28 scripts, 10 migrations and replay; frontend build passed, 13 lint warnings).
7E.1: [transaction scope and role readiness](MODULE7E1_TENANT_TRANSACTIONS.md);
Node operational and Python legacy reads now bind context within transactions.
Role template is review-only. PR #51 CI passed: 242 backend tests / 42 suites,
21 ML, 28 script tests, 10 migrations and replay; frontend build passed, 13 lint warnings.

7E.2: [public venue directory and booking](MODULE7E2_PUBLIC_VENUES.md); migration 011 gates discovery to legacy Science Express. No new activation. PR #52 CI passed (247 backend / 43 suites, 21 ML, 28 scripts, 11 migrations and replay, frontend build passed). No new activation.

7E.3: [tenant-aware forecasting and offline model rehearsal](../ml/scripts/README.md#module-7e3-offline-per-location-rehearsal).
Tenant-labeled training, identity-bound artifacts, scoped internal requests and
unvalidated forecast labels. Targeted local checks: 17 backend tests passed;
23 ML tests passed, 3 disposable PostgreSQL checks skipped; frontend lint/build
passed. User-confirmed Windows Python 3.13.5/PostgreSQL 16.16 regression
on 2026-12-22: 26/26 ML tests passed, including all 3 PostgreSQL tests; synthetic
MAE 0.05 vs baseline 21.25, not production accuracy. PR #53 merged.
Draft inference remains blocked.

7E.4: [runtime rehearsal and prospective evaluation](MODULE7E4_RUNTIME_REHEARSAL.md);
migration 012 prepares scoped first-forecast snapshots, staff QR verification
and pinned worker batches. Targeted local: 33 backend tests / 5 suites passed;
frontend lint 9 warnings, no errors; build passed. Disposable PostgreSQL
integration and migration replay pending CI; no activation.

7E.5: [staging rehearsal and controlled readiness](MODULE7E5_STAGING_READINESS.md).
User-confirmed Windows full regression for 7E.4 head `53ed174` on 2026-12-22:
255 backend / 44 suites, 26 ML, 28 script tests (309 passed); 12 migrations and
replay, frontend build passed; 9 lint warnings, zero errors. PR #54 CI run
51124527976 passed for that head. 7E.5 adds opt-in bounded legacy forecast
scheduling, tenant reconciliation inventory, external evidence gates,
disposable backup/restore rehearsal and expanded isolation/role checks.
User-confirmed Windows full regression for 7E.5 head `bae9913` on 2026-12-22:
260 backend / 45 suites, 26 ML, 29 script tests (315 passed); PostgreSQL
16.16, Python 3.13.5, all 12 migrations and replay, disposable backup/restore
(marker and migration ledger verified), restored database migration replay,
frontend build passed; 9 lint warnings, zero errors. PR #54 CI run
51127403212 passed for that head. Evidence is local/synthetic, not hosted staging.
Hosted staging, provider reconciliation, real accuracy and activation approval
remain outstanding; no production change.

7E.6: [controlled staging verification](MODULE7E6_CONTROLLED_STAGING_VERIFICATION.md).
Read-only test-session identity/tenant access matrix, dedicated runtime login
and pooled scope rehearsal, paginated metadata-only provider review inventory.
User-confirmed Windows full regression for 7E.6 head `0e9ea7e` on 2026-12-22:
265 backend / 46 suites, 26 ML, 35 script tests (326 passed); all 12 migrations,
migration replay, disposable backup/restore (marker and migration ledger verified),
restored database migration replay and frontend build passed; 9 lint warnings,
zero errors. Backup rehearsal passed on rerun after adding PostgreSQL 16.16
binaries to PATH. PR #54 CI run 51131017757 passed for this head.
Staging settings are not trusted as approval. PR #54 CI also passed for
documentation head `debf51d` (run 51132594952).

User-confirmed Windows local staging rehearsal, 2026-12-24, head `debf51d`:
- Separate Clerk development/test instance, two synthetic organizations and
  five test accounts; optional organization membership permits the platform
  administrator to remain unbound. Legacy organization mapped locally;
  draft candidate verified through the platform UI, still inactive/unbound.
- Local API/frontend connected to a synthetic staging database; all 12
  migrations and replay passed. Readiness UI showed 12/13 checks passing
  (API still used the PostgreSQL owner; runtime role isolation pending there).
- Five session accounts passed 40/40 manual HTTP status checks (8 per
  account): crowd, attendance, platform, reconciliation, review list,
  forecast history, ticket lookup and wrong-venue rejection. Live ML
  intentionally disconnected. No new scan or delivery performed.
- Separate local runtime-role database: all 12 migrations and replay passed;
  `verify-runtime-roles.mjs` passed 8/8 (four dedicated non-owner login
  privilege checks and four pooled scope rollback/cleanup checks).

This is user-confirmed synthetic local evidence, not the full
`verify-staging.mjs` identity/payload/public-discovery matrix or proof of
actual least-privilege service wiring, forced RLS, hosted staging, provider
resolution, real forecast accuracy or release approval. Production remains
unchanged; no activation.

PR #54 merged at `8815110`; latest PR CI passed (51550769453).
7E.7: [runtime role rehearsal](MODULE7E7_RUNTIME_ROLE_REHEARSAL.md).
Opt-in local split API/platform pools with verified four-login preflight,
rollback-only RLS rehearsal on an empty dedicated role database, and
collision-safe disposable grant tests. Targeted local checks: 13 backend tests
in four suites and 10 script tests passed. PR #55 CI run 51554043516 passed for code head `8a726a7`.
User-confirmed Windows local verification on 2026-12-25:
- Rollback-only forced RLS rehearsal: 12/12 passed, including restored disabled
  RLS and empty slots. Local API/platform split-pool rehearsal: health and
  database readiness, draft registration and candidate verification passed;
  readiness UI 13/13 passed, activation remained blocked.
- Five-account manual authorization retest: 40/40 passed (user-confirmed).
- Full regression: 269 backend / 48 suites, 26 ML, 39 script tests (334 passed);
  12 migrations and replay, disposable backup/restore (marker and migration
  ledger verified), restored database migration replay, frontend build passed;
  9 lint warnings, zero errors. A PowerShell cleanup typo occurred after all
  checks completed; it did not affect the test results.
Actual worker/ML service-role wiring, complete automated identity/payload
matrix, hosted staging, provider reconciliation, real forecast accuracy and
release approval remain outstanding. Production unchanged, no activation.

7E.8: [local worker and ML runtime rehearsal](MODULE7E8_SERVICE_RUNTIME_REHEARSAL.md).
Guarded four-login preflight, actual worker batch/claim/heartbeat with fake
provider and rollback-only savepoints, and read-only ML dataset extraction
with a temporary artifact and draft denial. No deployment/default changes.
Targeted development checks: 8 script tests and 1 Python guard test passed.
PR #55 CI run 51821962683 passed for code head `4c3250f`.
User-confirmed Windows local verification for this head:
- Service rehearsal 7/7 passed: four-login preflight, dedicated worker login,
  simulated claim/finalization, duplicate and foreign scope denial, heartbeat,
  restored queued fixture after rollback, and scoped ML extraction/draft denial.
  Initial credential errors were resolved locally; no credential values recorded.
- Full regression: 269 backend / 48 suites, 27 ML, 43 script tests (339 passed);
  all 12 migrations and replay, disposable backup/restore (synthetic marker and
  migration ledger verified), restored database migration replay, frontend build
  passed; 9 lint warnings, zero errors.
Worker/ML service-path evidence is synthetic and local only. Live delivery,
ML HTTP inference/real accuracy, complete automated identity/payload matrix,
hosted staging, provider reconciliation and explicit release approval remain
outstanding. No production change, RLS switch or activation. PR #55 may be
reviewed for code merge independently of activation after latest CI passes.

PR #55 merged at `b133d08`; documentation head CI run 51824355393 passed.
7E.9: [sequential local identity and payload verification](MODULE7E9_SESSION_ISOLATION_VERIFICATION.md).
Dev-only explicit loopback browser verifier reuses one current Clerk test session
at a time, checks all 13 readiness flags, exact synthetic attendance/crowd
payloads, accuracy semantics, reconciliation metadata, public/draft denials,
and distinct-user/organization/candidate linkage, without persisting tokens or
raw identities. Targeted checks: 13 script tests passed (7 new), targeted lint
clean. PR #56 CI run 51825186439 passed for code head `c1c3f54`.
User-confirmed Windows verification for this head:
- Sequential browser rehearsal: all 49 session probes plus the cross-session
  identity/organization/candidate linkage check passed (50/50, operator reported).
- Full regression: 269 backend / 48 suites, 27 ML, 50 script tests (346 passed);
  12 migrations and replay, disposable backup/restore (synthetic marker and
  migration ledger verified), restored database migration replay and frontend
  build passed; 9 lint warnings, zero errors.
Local synthetic evidence only; no production bundle import, deployment or
activation. Actual live ML HTTP inference, real prospective accuracy, hosted
staging role/pool verification, positive two-active-tenant service flows,
provider reconciliation and explicit release approval remain separate gates.
PR #56 may be reviewed for code merge after latest CI passes; a code merge
is not tenant activation or production release approval.

PR #56 merged at `405e257`; documentation head CI run 51825738466 passed.
7E.10: [local live ML HTTP and prospective rehearsal](MODULE7E10_LIVE_ML_REHEARSAL.md).
Guarded actual ML HTTP handlers using a dedicated read-only ML login and
temporary single-observation model; real API-role forecast capture, immutable
repeat, withheld premature accuracy, real-clock synthetic entry and completed
slot evaluation. All synthetic API writes roll back; no sequence increments.
Internal service adapter defaults unchanged. Targeted checks: 25 backend tests
in four suites, eight script tests, two Python guard tests passed. Actual live
HTTP/PostgreSQL user run on code head `eaaf0ad`: first five checks passed
(actual ML HTTP health/prediction, scoped denial, sparse peak gate, API-role
snapshot/immutability and premature accuracy withholding); failed later in
synthetic attendance/evaluation. Separated bigint event and integer booking
SQL placeholders and added sanitized stage/SQLSTATE/metric diagnostics;
10 targeted script tests passed. User-confirmed rerun on `cf30840` passed
all seven live ML rehearsal checks, including post-slot synthetic accuracy
and rollback of slot, booking, entry and snapshot. Synthetic MAE 1, RMSE 1,
booked baseline MAE 0; the model did not beat the baseline (expected).
PR #57 CI run 51827270749 passed for this code head.
User-confirmed Windows full regression on `cf30840`: 270 backend / 48 suites,
28 ML, 56 script tests (354 passed); 12 migrations and replay, disposable
backup/restore (marker and migration ledger verified), restored database
migration replay and frontend build passed; 9 lint warnings, zero errors.
Actual local ML HTTP and prospective computation verified with synthetic data;
real forecast accuracy, hosted staging, positive two-active-tenant service
flows, provider reconciliation and explicit release approval remain open.
No production artifact, deployment, RLS switch or activation. PR #57 may be
reviewed for code merge after latest CI passes.

PR #57 merged at `fb4639c`; documentation head CI run 51827891286 passed.
7E.11: [hosted staging readiness](MODULE7E11_HOSTED_STAGING_READINESS.md).
Read-only, explicit opt-in hosted API verifier with reviewed staging origin,
separate Clerk test session, all 13 readiness flags and blocked activation,
verified identity, health and public/authorization checks. No redirects,
mutations, deployment or raw credential/payload output. Targeted mocked checks:
12 script tests passed (6 new). Hosted service inventory and actual hosted
probes not verified; Render workspace not selected. Existing blueprint is
not isolated staging and split pools remain local-only. Independent hosted
role wiring, two-active-tenant flows, provider reconciliation, backup/rollback,
real forecast accuracy and release approval remain open. No activation.

PR #58 merged at `b64efc83`; code-head CI run 51905111800 passed.
User-confirmed Windows targeted 7E.11 checks on `5428eb9`: 12/12 passed.
7E.12.1: [isolated cloud staging database preparation](MODULE7E12_1_CLOUD_STAGING_PREPARATION.md).
Read-only Render/Neon metadata review found existing manually deployed staging
services and a production-derived Neon staging branch; the two audited
endpoints are explicitly denied. Repository-only standalone offline plan and
separately approved initialization path check exact direct TLS target,
dedicated owner, empty catalog and no role collisions; atomic migrations,
synthetic legacy fixture and least-privilege disabled role identities, with
catalog postflight and rollback on failure. No credentials, Clerk binding,
provider delivery, RLS switch or tenant activation. Targeted local: 19 mocked
script tests passed (7 new), offline plan reports 12 migrations; all migration
and grant files match merged main. No cloud write path executed. Real Neon
PostgreSQL 18 SQL compatibility, approved new empty environment, role/login
credentials, hosted runtime wiring and release evidence remain unverified.
User-confirmed Windows on code head `e980336` (2026-12-26): offline plan
reported 12 migrations, synthetic fixture, four grant groups and four disabled
login roles; all 19 targeted script tests passed, zero failures or skips.
PR #59 CI run 51907183113 passed on `e980336`. Full Windows regression on
this head remains unreported. PR #59 is for code review only; no cloud
provisioning, deployment, role activation or tenant release is authorized.
Next: 7E.12.2 secure hosted runtime configuration (repository-only).

PR #59 documentation-head CI run 51911793219 passed on `5d42fee`.
7E.12.2: [secure hosted runtime configuration](MODULE7E12_2_HOSTED_RUNTIME_CONFIGURATION.md).
Opt-in direct verified TLS role config, denied audited endpoints/owner/ambient
credentials, separate API/platform pools after read-only catalog/scope
preflight, hosted Clerk authorized parties, no ML redirect, dual-pool readiness.
Dedicated API launcher starts no migrations or embedded worker; per-role
verifier may check worker without starting it. Dedicated ML launcher uses
verified read-only libpq connection and deliberately absent synthetic model,
without training/bootstrap/refresh. Default production/local paths unchanged
with hosted settings absent; Render startup configuration remains untouched.
Targeted: 24 script tests passed (5 new), 19 backend tests / 4 suites passed,
3 Python configuration/catalog mock tests passed. Offline plan passed. No
actual cloud connection, provider changes, provisioning, delivery, deployment,
model publication, RLS switch or activation. User-confirmed Windows on `58d1d23` (2026-12-26): offline plan returned no
connection; 24/24 targeted script tests and 3/3 Python guard tests passed,
zero failures/skips. PR #59 CI run 51912657908 passed on the same code head.
Full Windows regression on this head remains unreported. Real PostgreSQL 18
privileges/role enablement, model validation, hosted connections and complete
release evidence still require approval. Next: 7E.12.3 controlled staging
provisioning readiness; no cloud provisioning or activation approved.

PR #59 documentation-head CI run 51913072619 passed on `dacefa6`.
7E.12.3: [controlled staging provisioning readiness](MODULE7E12_3_CONTROLLED_PROVISIONING_READINESS.md).
Offline-only review packet and blank example for five cumulative stages:
target creation, initialization, credential enablement, deployment and
hosted verification. Exact clean Git commit, distinct fresh evidence refs,
zero incremental/one-time USD cost ceiling, quota attestation, denied
existing Neon targets, exact audited Render service IDs and auto-deploy off.
Completeness is never live evidence or approval; no apply mode. Operator
runbook covers independent quota review, secure credential rotation,
synthetic backup/restore and rollback, separately authorized deployment.
Targeted script tests 33/33 passed (9 new including disposable local Git CLI
checks); offline plan passed. User-confirmed Windows on `5dadbe0` (2026-12-26):
offline plan listed five stages with four evidence entries each, zero
incremental-cost ceiling and no cloud requests; all 33 targeted script tests
passed, zero failures/skips. PR #59 CI run 51913760085 passed on `5dadbe0`.
User-confirmed full Windows regression on `1ecf81e`: 270 backend / 48 suites,
31 ML, 83 script tests, 12 migrations, replay, disposable backup restore,
frontend build and lint (9 warnings, 0 errors) passed. PR #59 merged at
`ab2b8e1`; documentation-head CI passed (51914587346).
Actual cloud backup and hosted evidence remain unverified. No cloud requests, provisioning, SQL,
credentials, deployment, delivery, RLS switch or activation in this phase.
7E.12.4: user-approved free independent Neon staging project created (no parent,
PostgreSQL 18, 0.25 CU). No production clone or Render changes. User-confirmed
free plan and current $0 billing; Render has no attached payment method.
7E.12.5 read-only catalog probe: correct database and empty schema, no role
collisions or sessions; managed initial owner has BYPASSRLS and REPLICATION,
and two cloud_admin default ACLs. Initialization correctly blocked.
7E.12.5A: [Neon compatibility and security hardening](MODULE7E12_5A_NEON_COMPATIBILITY.md).
Repository-only restricted migrator path, exact provider ACL pattern, distinct
read-only check token and transactional rollback, preserved runtime gates.
37 targeted script tests passed (4 new); 87/87 broader script tests passed in
scratch snapshot after restoring missing tracked UI dependency; offline plan passed. Actual PostgreSQL
18 owner transfer/credential preparation and catalog checks, full Windows
regression, cloud backup, initialization and hosted evidence remain open.
Next: review this PR, separately authorize restricted owner preparation, then
verify actual read-only preflight before any separately approved initialization.

7E.12.5–7E.12.7: PR #60 merged at `679aad9`. User-confirmed full Windows
regression: 270 backend / 48 suites, 31 ML, 87 script tests, 12 migrations,
replay, disposable backup/restore, frontend build and lint (9 warnings,
0 errors). Restricted staging migrator provisioned with separate approval;
verified TLS and all seven empty-database preflight checks passed after
idle pooled sessions cleared. User-approved synthetic initialization
succeeded. Independent read-only Neon 7E.12.7 audit: 12 migrations, 13
tables, 7 scoped policies, 15 validated FKs, exactly one synthetic booking
chain, no binding/admin/delivery/provider operations/forecasts, four
disabled logins and four disabled groups, correct effective role matrix.
RLS remains disabled. Ledger hashes match Windows CRLF but not GitHub LF;
all four disabled runtime logins have effective CONNECT to sibling postgres.
7E.12.8: [cloud staging security hardening](MODULE7E12_8_CLOUD_STAGING_SECURITY_HARDENING.md).
Repository-only uniform LF/CRLF immutable checksum compatibility, guarded
read-only pre-credential CONNECT audit and fail-closed hosted Node/Python
runtime checks. Targeted offline snapshot: 44 Node script tests and 3
Python guard tests passed; both offline plans passed. PR #61 code head
`7acc5d8` GitHub CI run 51970605666 completed successfully (verified
2026-12-28). User-confirmed Windows regression for that code head:
270 backend tests / 48 suites, 31 ML tests, 94 script tests (395 total);
two fresh disposable databases, all 12 migrations and idempotent replay,
frontend build, 9 lint warnings and zero errors. Targeted Windows checks:
44 script and 3 Python tests passed; offline CONNECT plan passed.
The optional disposable backup/restore rehearsal was not enabled/reported
in this run; earlier successful rehearsal evidence is historical only.
Repeat with `CROWDCAST_LOCAL_BACKUP_REHEARSAL=1` on the dedicated local
cluster, with pg_dump and pg_restore on PATH; require restored ledger,
synthetic marker and restored migration replay (see 7E.5 runbook).
Actual cloud recovery and CONNECT remediation/verification remain separate
gates. PR #61 was open and mergeable, one commit ahead and none behind
main before this documentation-only update; verify CI on the new head
before merge. No live ledger or migration file edits, Neon changes,
credentials, deployment or activation. Next: confirm local backup rehearsal
and latest PR CI; independently authorize isolated CONNECT ACL remediation
only after inventory/review, then repeat checks before separately
authorizing credentials.

7E.12.8: user-confirmed Windows regression on documentation head `93be1c2`
(2026-12-28): 270 backend / 48 suites, 31 ML, 94 scripts, 12 migrations,
replay, disposable backup restore (ledger and synthetic marker), restored
replay, frontend build, 9 lint warnings and zero errors. PR #61 merged at
`c942a59`; feature branch synchronized with main. This is local backup
evidence only, not hosted recovery.

7E.12.9–7E.12.10: [Neon system isolation review](MODULE7E12_10_NEON_SYSTEM_ISOLATION_REVIEW.md).
Read-only isolated-project audit confirmed cloud_admin-owned postgres and
template1 grant PUBLIC CONNECT; template0 is not connectable. Neither the
managed admin nor restricted migrator has CONNECT grant option there.
All four runtime logins and groups remain NOLOGIN. Sibling catalog SELECTs
found provider-owned objects and no persistent runtime CREATE; postgres
still exposes TEMP, provider monitoring relations and callable functions.
Explicit exact-target review-only CLI, no runtime exception or authorization;
Node/Python strict guards unchanged. Targeted scratch snapshot checks:
51 Node script tests (7 new), 3 Python guards and offline plan passed.
Restricted-migrator live CLI, full Windows regression and hosted backup
remain unverified. Next: review provider-supported restrictions and
residual-risk policy before a separately approved exception/credentials.
No Neon grants, roles, data, credentials, deployments, RLS or activation
changed.

7E.12.10 user-confirmed Windows regression on `3a627f8` (2026-12-28):
51 targeted script tests, 3 Python guards, offline plan; full 270 backend /
48 suites, 31 ML, 101 script tests (402 total), 12 migrations, replay,
disposable backup/restore with ledger and marker, restored replay,
frontend build and 9 lint warnings / zero errors. PR #62 code-head CI
52244700598 passed and merged at `9c42aacf`; feature branch matches main.
Local backup evidence only; restricted-migrator live CLI still unverified.

7E.12.11: [provider compatibility and runtime risk decision](MODULE7E12_11_PROVIDER_RISK_DECISION.md).
Official Neon documentation confirms managed system-object PUBLIC grants
cannot be revoked by customer admin roles; network restrictions do not
satisfy database-level isolation and are paid features. No compatible
customer-controlled remediation identified; no provider support contact,
risk acceptance, exception, cloud writes or costs. Preserve strict hosted
release gate and disabled credentials. Proceed with local/synthetic
Module 8 design-system development while retaining Module 7E hosted
release blockers. Do not claim multi-tenant activation or hosted recovery.
Documentation-only; reuse prior verified code-head regression evidence.

Module 8 first visual increment: [design system and visitor UX](MODULE8_DESIGN_SYSTEM.md).
PR #63 merged at `a295666`. Original slate/teal visual system, system
typography, responsive grouped navigation, existing fail-closed platform
link, legacy Science Express home, venue cards, shared forms/metrics/table
styling, skip link, keyboard Escape, reduced motion and print. Existing
routes, API, auth, publication, booking and scanner semantics unchanged;
no extra dependencies. Snapshot: three rendered-markup tests, lint
(9 historical warnings, 0 errors) and frontend build passed. Local browser
smoke blocked by missing Chromium binary; interaction/layout verification
pending on Windows. Frontend CI runs the three new tests in its existing
job. No hosted runtime/deployment/tenant changes. Next: browser feedback
and refinement; then Module 9 published venue discovery.

Module 8 follow-up and Module 9: [smart venue discovery](MODULE9_VENUE_DISCOVERY.md).
PR #64 extends the existing branch; Module 8 follow-up code head
`1228da6` CI passed (run 52250042507) before Module 9.
Published-only search/location filters, sort/reset, scoped venue
navigation and date-specific booking-capacity summary/open-only filter.
No new public forecast, fake venue, server/API or release-policy change.
Frontend snapshot: 11 UI tests (8 new), production build and lint
(9 historical warnings, zero errors) passed. Latest GitHub CI, browser
interaction/visual smoke and full local regression pending. Hosted release
remains blocked; no Neon, Render, RLS, credential or activation changes.

Module 9 completion (2026-12-28): PR #64 merged at `48b7a0c`;
code-head `da5826a` CI 52252260330 passed. Windows user report:
11 UI tests, frontend build, 9 lint warnings/zero errors. User screenshots
confirmed desktop home, venue directory and staff dashboard render after
initial blank screen; root cause not established. Full interaction/mobile
and full regression not confirmed.

Module 10: [intelligent crowd forecasting and visitor planning](MODULE10_CROWD_FORECASTING.md).
Public upcoming-slot recommendations by booking seats only; staff-only
forecast visualization, reviewed peak periods, independent historical
accuracy date range and fail-closed missing/mismatched evidence. Existing
staff-only endpoints, snapshot write action and legacy gate preserved;
no public ML API or changes to cloud/tenant release policy.
Frontend snapshot: 18 UI tests (7 new), build, lint 8 historical warnings
and zero errors; latest PR CI, full local regression and live browser/ML
smoke pending. Hosted release remains blocked.

VenueDrishti rebrand (2026-12-28): product-facing shell, metadata, logo/favicon,
CSV filenames, new notification template signature and README updated on the
existing Module 10 branch. See [brand/migration plan](VENUEDRISHTI_BRAND.md).
Repository and runtime identifiers retained; no cloud/provider changes, merge,
deployment, domain registration, RLS or tenant activation. Snapshot checks passed: four isolated notification templates, three JS syntax
checks, SVG parse and metadata check. Full frontend/Jest checks could not run
locally (dependencies not cached); new SSR and Jest tests await CI. Prior
Module 10 code-head CI 52256562964 passed, not evidence for this rebrand.

Module 10 navigation follow-up (2026-12-28): user Windows regression on
`6e4c268` confirmed 18 UI tests, 8 lint warnings/zero errors and build;
code-head CI 52256562964 passed. Local screenshots show two open slots
with 125 remaining seats ranked 75 then 50; duplicate-slot protection
responded and unavailable ML service was truthfully flagged. Forecast
date input was squeezed by a shared checkbox CSS rule; staff shortcuts
were absent. Follow-up retains VenueDrishti branding, adds forecasting
to the Staff menu and direct staff/admin dashboard shortcuts with the
existing verified role and current identity checks. Forecast/accuracy
date controls now have separate responsive styling. Frontend snapshot
21 UI tests (2 new plus rebrand test), build and lint (8 existing
warnings/0 errors) passed. Latest PR CI and local visual confirmation
pending; actual ML service and full regression not verified. No
authorization, hosted runtime or release-gate changes.

Module 11.1 (2026-12-29): [advanced analytics dashboard](MODULE11_1_ANALYTICS_DASHBOARD.md).
PR #67 merged; prior CI 52264507836 passed. Current main preserved.
Existing authorized summary API/operational scope; eight KPIs, common-scale
booked/recorded daily bars, truthful missing evidence, date-scoped loading
and export, responsive report layout, timezone-safe calendar projections.
Snapshot: 29 UI tests (8 new), 1 mocked backend contract test, frontend build,
6 existing lint warnings/0 errors. Mobbin returned invalid-argument errors;
existing design system retained. Full local regression, browser smoke and
latest CI pending; no cloud or tenant release changes.

Module 11.1 completion: PR #70 merged at `9909b684`; code-head CI 52576305529 passed.
User-confirmed Windows regression on prior code `8f63f77`: 29 UI, 275 backend/49 suites,
31 ML, 101 scripts, 12 migrations/replay, disposable backup/restore and restored
replay, frontend build and 6 lint warnings/0 errors. Local report b4cd3763e7714a21bc1a8178bf105dd6.
Browser/mobile not confirmed; no hosted evidence.

Module 11.2: [advanced reporting](MODULE11_2_ADVANCED_REPORTING.md).
Daily/weekly/monthly groupings, equal-length previous-period comparison, cancellations,
slot-hour utilization, observed forecast error chart and grouped CSV. Existing scoped APIs,
authorization, and release gates unchanged. Snapshot: 36 UI tests (7 new), build passed,
6 lint warnings/0 errors; full local regression, browser and latest PR CI pending.

Module 11.2 completion: PR #71 merged at `96a4da98`; code-head CI 52578899832 passed.
User-confirmed Windows regression on `da9a6c7`: 36 UI, 275 backend/49 suites,
31 ML, 101 scripts, 12 migrations and replay, disposable backup/restore and restored
replay, frontend build, 6 lint warnings/0 errors. Local report 9fa5c2107c99477993209d068e487394.
Browser/mobile not confirmed.

Module 11.3 (2026-12-30): [interactive analytics](MODULE11_3_INTERACTIVE_ANALYTICS.md).
Date presets, count/utilization trend selector, weekday/slot-hour heatmap with cell
details, and per-metric comparison bars. All derived from existing authorized data.
Snapshot: 42 UI tests (6 new), frontend build passed, 6 lint warnings/0 errors;
full local regression, visual smoke and latest PR CI pending. Release gates unchanged.

Module 11.3 completion: PR #72 merged at `89734b92`; code-head CI 52590941729 passed.
User-confirmed Windows regression on `32f213c`: 42 UI, 275 backend/49 suites, 31 ML,
101 scripts, 12 migrations/replay, disposable backup/restore and restored replay,
frontend build and 6 lint warnings/0 errors. Local report 620d178e86b745749b5cbc7b94662852.
Visual/browser verification not confirmed.

Module 12 (2026-12-30): [operational alerts and recommendations](MODULE12_OPERATIONAL_ALERTS.md).
Separate scan, booking and reviewed forecast threshold signals; advisory actions,
alternative booking slots, coverage indicators, fail-closed summary validation and
abortable scoped polling; calendar date projections on existing queries.
Snapshot: 49 UI tests (7 new), 1 mocked backend contract, build passed,
6 lint warnings/0 errors. Full regression, browser and latest CI pending.
No automated operations, cloud changes or release-gate changes.

Module 12 completion: PR #73 merged at `9fcf3edb`; code-head CI 52603495664 passed.
User-confirmed Windows regression on `ad06e38`: 49 UI, 276 backend/50 suites, 31 ML,
101 scripts, 12 migrations/replay, disposable backup/restore and restored replay,
frontend build, 6 lint warnings/0 errors. Local report 40bf9fd6c5eb46adb982e1b033558cf6.
Browser/mobile not confirmed.

Module 13 (2026-12-30): [offline MLOps and model reliability](MODULE13_MODEL_INTELLIGENCE.md).
Staff reliability coverage and matching booking counts; read-only scoped CSV/metadata
audit, descriptive drift comparison, optional SHA-256 identifiers and dataset review floor.
No model load, training, publication or live dataset audit executed. Snapshot: 52 UI tests
(3 new), 8 Python audit tests, build passed, 6 lint warnings/0 errors. Full regression,
browser and latest PR CI pending. Existing hosted release gates unchanged.

Module 13 completion: PR #74 merged at `535950ef`; code-head CI 52605747695 passed.
User-confirmed Windows regression on `9470b09`: 52 UI, 276 backend/50 suites,
39 ML, 101 script tests, 12 migrations/replay, disposable backup/restore and restored
replay, frontend build, 6 lint warnings/0 errors.
Local report 5c06eae179074e42911cc53d757c66a9. No real-data model accuracy verified.

Module 14 (2026-12-30): [PWA and mobile experience](MODULE14_PWA_MOBILE.md).
Production-only worker, install manifest and brand icons, static offline fallback
(no runtime caching or queued writes), connectivity warning, mobile scanner and
ticket layout. Snapshot: 60 UI tests (8 new), frontend build passed, 6 existing
lint warnings/0 errors. Browser launch unavailable in executor; full regression,
real device install/camera and PR CI pending. Hosted release gates unchanged.

Module 14 completion: PR #75 merged at `e53480ce`; code-head CI 52607693411 passed.
Windows logs confirmed 60 UI tests and build on the working branch; user subsequently
confirmed all remaining checks passed. Exact full-regression counts/report ID and
device/browser details were not supplied for Module 14.

Module 15 (2026-12-30): [production readiness and optimization](MODULE15_PRODUCTION_READINESS.md).
Frontend bundle budgets enforced in local runner and CI, local UI test coverage
added to full regression, artifact guards and readiness checklist. Snapshot:
60 UI tests, 12 targeted script tests, frontend-only isolated runner, budget and
build passed; 6 lint warnings/0 errors. Full local regression and latest PR CI
pending. No live dependency audit, hosted monitoring or release authorization.

Module 15 completion: PR #76 merged at `dd690056`; code-head CI 52792867684 passed.
User-confirmed Windows regression on `82b228e`: 276 backend/50 suites, 39 ML,
60 UI, 107 scripts, 12 migrations/replay, disposable backup/restore and restored
replay, frontend build and all four bundle budgets, 6 lint warnings/0 errors.
Local report e812455af4f74b6690112e48ae471cf7.

Module 15.1 (2026-12-31): [API hardening and dependency audit preparation](MODULE15_1_SECURITY_AUDIT.md).
No-store and request IDs before JSON parser, safe error responses/log metadata,
no upstream ML failure payload parsing, dependency audit instructions.
27 targeted Jest tests/4 suites passed (13 new); full regression, actual PR CI and
external registry advisory assessment pending. Existing authorization and hosted
release gates unchanged.

Module 15.1 completion: PR #77 merged at `c296fc92`; code-head CI
52932353677 passed. Full Windows regression for this module not confirmed.

Module 15.2 (2026-12-31): [dependency vulnerability assessment](MODULE15_2_DEPENDENCY_ASSESSMENT.md).
Verified exact main lock snapshots (456 server and 112 client package entries,
seven direct Python pins). Both npm advisory requests failed with DNS resolution
errors; pip-audit unavailable in executor. No clean audit or vulnerability count
claimed; no dependency upgrades attempted. Offline report review (five targeted
tests passed) distinguishes findings, incomplete reports and no reported findings.
Actual full/runtime npm and Python scans, advisory triage, any necessary fixes,
full regression and latest PR CI pending. Hosted release gates unchanged.

Module 15.2.1 (2026-12-31): user Windows reports on ab5e08e confirmed
18 moderate server development affected-package entries, zero server runtime,
one overlapping high client all/runtime entry (Axios), and two Python records
for one distinct python-dotenv advisory. PR #78 original CI 52933730409 passed.
Python pin updated to 1.2.2; report validator deduplicates matching fix/alias
evidence only. Seven targeted tests and isolated dotenv parsing smoke passed.
Axios 1.22.0 and npm-suggested Jest 30.2.0 are candidates; executor registry
resolution failed (DNS), so npm lock generation on Windows, fresh scans,
clean installs, full regression and updated PR CI remain pending.
See [remediation instructions](MODULE15_2_DEPENDENCY_ASSESSMENT.md).
No hosted release authorization.

Module 15.2 completion evidence (2026-12-31): dependency commit `cad0298`
on PR #78; code-head CI 53012510884 passed. Axios 1.22.0, Jest 30.2.0,
scoped Jest glob 15.0.14/minimatch 11.0.31, python-dotenv 1.2.2.
User Windows post-remediation full npm client and server all/runtime audits
reported zero findings; strict Python requirements audit found none and
pip check passed. Clean npm installs and full disposable local regression:
289 backend/51 suites, 39 ML, 60 UI, 114 scripts (502 tests total),
12 migrations/replay, backup/restore/restored replay, frontend build and
bundle budgets, 6 lint warnings/0 errors. Report 7efe9e553fe44bbcb5f84c597dbb3dfd.
Deprecated dev-only glob 7 and inflight remain; monitor upstream and remove
override when compatible patched Jest chain exists. Final separate client
runtime JSON scan and deployed ML inventory audit not supplied; no hosted
release approval. PR #78 merged at `ac5f6bee`; docs-head CI 53012911265 passed.

Module 15.3 (2026-12-31): [monitoring and observability](MODULE15_3_MONITORING_OBSERVABILITY.md).
Structured HTTP abort, database readiness duration and ML client outcome
signals; bounded offline aggregate log reviewer with explicit incomplete
evidence, operational triage and existing worker event support.
Seven targeted Node tests passed in executor and user Windows checkout.
Module 15.3 completion evidence (2027-01-02): PR #79 code head `8d54ab1`,
CI 53015985978 passed. User-confirmed Windows full disposable regression:
289 backend/51 suites, 39 ML, 60 UI, 121 scripts (509 tests total),
12 migrations/replay, disposable backup/restore and restored replay,
frontend build and bundle budgets, 6 lint warnings/0 errors.
Local report d32b1a71f54c46489b77edbd6d1bc8e7. PR #79 merged at `359f23d`;
documentation-head CI 53324093296 passed. No hosted monitoring, service
configuration, tenant activation or release authorization.

Module 15.4 (2027-01-02): [release readiness and operator checklist](MODULE15_4_RELEASE_READINESS.md).
Documentation-only evidence matrix, synthetic browser smoke, ordered release
and recovery gates, and private review record. Reuses verified Module 15.3
code-head regression; current hosted release remains NO-GO because strict
Neon CONNECT isolation is unresolved. Browser/device evidence, fresh exact
release audits, hosted recovery and actual scoped role checks remain pending.
No production or cloud changes, deployment authorization or gate exceptions.

Module 15.5: [local end-to-end and user acceptance testing](MODULE15_5_LOCAL_UAT.md).
PR #80 Module 15.4 documentation head `2d56902` CI 53324699983 passed;
PR remained open at review. Extended the same release-readiness PR with
16 manual local synthetic cases and an offline exact-commit evidence reviewer.
Eight targeted Node tests passed in executor and Windows. On `9255b91`,
PR #80 CI 53327226582 passed. User-confirmed Windows full disposable regression:
289 backend/51 suites, 39 ML, 60 UI, 129 scripts (517 tests total),
12 migrations/replay, disposable backup/restore and restored replay,
frontend build and bundle budgets, 6 lint warnings/0 errors.
Local report 4e01cc9ae573419481ded46d1abca8da. Actual browser/device UAT
(16 manual cases) remains pending; no new hosted evidence or release authorization.
PR open; documentation-head CI pending. Next: Module 15.6 final project
documentation and demo preparation after owner review.

## Release gates
Keep venues inactive and RLS disabled in production. Before activation:
durable claim cutover and historical reconciliation, runtime scoped transactions
and non-owner roles, per-location ML, two-tenant end-to-end checks, backup
and approved release. See [7C.4 security](MODULE7C4_TENANT_DATABASE_SECURITY.md).
