# Module 15.4 — Release readiness and operator checklist

**2027-01-02 decision: local regression passed; hosted release is NO-GO.**
This is a documentation-only handoff. It neither authorizes nor executes a
deployment, migration, credential change, provider delivery, tenant activation,
or production RLS change. The current candidate baseline is main
`359f23d12c4f868803aadc07a695c296660a7cef` (PR #79 merge); recheck the exact
candidate and all evidence before any future release.

## 1. Evidence matrix

| Gate | Latest evidence | Status / remaining work |
| --- | --- | --- |
| Code and CI | PR #79 code `8d54ab1`, CI 53015985978; documentation head `3e61e52`, CI 53324093296; merged at `359f23d` | Passed for those heads; verify intended release commit and required checks again |
| Local regression | User Windows report d32b1a71f54c46489b77edbd6d1bc8e7: 289 backend (51 suites), 39 ML, 60 UI, 121 script tests (509 total) | Passed for code head; rerun for any behavior/dependency change |
| Database recovery | 12 migrations, local replay, disposable backup/restore with ledger and marker, restored replay | Local only; hosted backup and isolated recovery unverified |
| Frontend build | Build and bundle budgets passed, six lint warnings and zero errors | Browser/device, accessibility and representative performance evidence incomplete |
| Dependency assessment | Module 15.2 user Windows npm all/runtime and strict Python requirements audits reported no findings after remediation | Refresh against exact release inventories; separate client runtime JSON and actual deployed ML inventory still not supplied |
| Observability | Seven targeted tests, readiness assertions and full regression passed | Hosted service health, monitoring freshness and ownership unverified |
| Strict runtime database isolation | Prior isolated Neon review: provider-owned postgres and template1 grant PUBLIC CONNECT; no supported customer remediation identified | **BLOCKED**; preserve strict CONNECT policy and disabled runtime credentials |
| Hosted configuration and staging | Existing isolated staging preparations and offline packet; no current successful hosted release evidence | **BLOCKED** pending isolation, scoped role/login verification, approved provisioning and synthetic end-to-end checks |
| Tenant activation | Existing legacy gate, RLS deliberately disabled in production | **NOT AUTHORIZED**; independent activation review |
| Deployment authorization | No separate owner decision or approved release window | **NOT AUTHORIZED** |

The previously reviewed provider restrictions are recorded in
[the provider risk decision](MODULE7E12_11_PROVIDER_RISK_DECISION.md).
Do not turn historical local or cloud evidence into a live status claim.

## 2. Local demo and browser smoke (synthetic data only)

Use the [local testing guide](LOCAL_TESTING_GUIDE.md) and
[disposable staging rehearsal](MODULE7E5_STAGING_READINESS.md).
Confirm API, ML, database and Clerk configuration point only to the approved
local/test environment before starting; do not reuse production credentials,
copy real visitor data or enable provider delivery. If this cannot be
established, stop. For a clean review checkout, use the existing test runner
with backup rehearsal; existing equivalent code-head evidence may be reused
for documentation-only changes.

Record observed result and an opaque evidence reference for each case:

- Public home, venue discovery, available slots, individual/group booking and
  ticket lookup. Test sold-out/closed slot and invalid input states.
- Synthetic QR ticket entry/exit, duplicate scan refusal, operator access and
  attendance/dashboard consistency.
- Staff/admin authorization; denied foreign tenant and unauthenticated access;
  draft/inactive venue not visible. Use only documented test identities.
- Slot management, analytics, CSV export, forecast unavailable states and
  notification dashboard; no live sends, worker activation or unapproved retry.
- Narrow viewport, keyboard focus/navigation, readable controls, empty/error
  states, offline/reconnect and camera permission handling on a test device.
- Verify local readiness and observability; review saved approved log snapshot
  with [Module 15.3](MODULE15_3_MONITORING_OBSERVABILITY.md).
  A successful probe or clean log summary is not proof of full uptime.

## 3. Ordered release gates (future, separately authorized)

1. Freeze intended commit; establish clean checkout, current required CI,
   local regression, fresh [dependency audits](MODULE15_2_DEPENDENCY_ASSESSMENT.md)
   and completed browser evidence. Review outstanding findings.
2. Resolve the strict database isolation blocker without weakening guards.
   Follow the provider decision; either supported strict isolation or a
   separate owner-reviewed architecture decision. No blanket system database
   exception. Reverify target identity, effective grants and negative access.
3. Follow [controlled provisioning](MODULE7E12_3_CONTROLLED_PROVISIONING_READINESS.md)
   and its existing offline reviewer, with independent approval at each
   stage. Verify exact project/branch/service inventory, cost and quota,
   disabled auto-deploy, non-owner identities and verified TLS. Unknown costs
   or incomplete evidence block progression; no credentials in review records.
4. Obtain a separately approved backup and recovery rehearsal against an
   isolated synthetic hosted target. Verify restore integrity, migration
   ledger/checksums, recovery time and rollback ownership. No production
   data, destructive reset or unreviewed migrations.
5. Review service configuration, secrets management (names only), startup,
   readiness, ML scope, worker/delivery disabled state and rollback artifacts.
   Obtain explicit owner approval for any staged deployment. Observe health,
   logs and tenant-scoped nonmutating checks before a separately authorized
   synthetic functional rehearsal.
6. Treat multi-tenant activation and production RLS as a separate gate:
   [tenant database security](MODULE7C4_TENANT_DATABASE_SECURITY.md).
   Require actual scoped connections and negative authorization checks,
   durable worker claim/reconciliation evidence, per-location ML and
   two-tenant verification. Keep legacy-only behavior until approved.

This document does not replace any existing gate, review packet or approval.

## 4. Stop/rollback plan (review only)

Stop before proceeding if the identity, commit, quota, isolation, migration
ledger, restore verification, scope, credentials or evidence differs from the
approved plan. After any separately authorized future deployment, a readiness
failure, unexpected schema change, authorization regression, cross-tenant
data, worker/provider delivery or unexplained recurring error is a stop
condition. Preserve redacted evidence, keep writes/delivery disabled as
applicable, notify the designated operator, and obtain approval for recovery.
Use the reviewed last-known-good artifact only after proving schema
compatibility. Database recovery or a forward corrective migration requires
its own plan and approval; no automatic restore, reset, destructive DDL or
reversal of applied migrations.

## 5. Release review record (fill outside Git)

Use only opaque references, approved environment aliases and commit IDs;
never include connection strings, tokens, org/user IDs, raw logs or PII.
An empty field is pending, not passed. Keep the record private.

| Field | Required evidence |
| --- | --- |
| Candidate | Full commit SHA, CI run and reviewed source diff |
| Environment | Approved alias; verified isolation and configuration record |
| Local quality | Regression report ID; fresh dependency and browser records |
| Cloud isolation and quota | Existing provisioning review packet plus independent evidence |
| Recovery | Backup/restore record, compatible rollback artifact, recovery owner |
| Operational verification | Readiness and tenant-scoped evidence, monitoring owner |
| Decision | Explicit owner decision and approved window, recorded separately |

**Current disposition:** continue local/synthetic development or review
provider compatibility. Do not deploy, enable hosted credentials, enable RLS
or activate tenants on the strength of this checklist.
