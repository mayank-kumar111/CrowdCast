# CrowdCast — project state

As of 2026-12-22; baseline main `e19615d`, PR #47 merged. Confirm current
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
non-delivering staff invitation preview. Verify PR/CI before treating as merged.
Next: provider operations and 7E release gates only after explicit approval;
no live organization creation, invitations, operational binding or activation.

## Release gates
Keep venues inactive and RLS disabled in production. Before activation:
session-affine worker locks or durable claims, runtime scoped transactions
and non-owner roles, per-location ML, two-tenant end-to-end checks, backup
and approved release. See [7C.4 security](MODULE7C4_TENANT_DATABASE_SECURITY.md).
