# Module 15.5 — Local end-to-end and user acceptance testing

This module supplies a repeatable operator test plan and offline evidence
reviewer. **All manual cases are pending until actually observed.**
Automated integration and UI tests support, but do not replace, browser
interaction, actual test identities, mobile hardware or operator acceptance.
Hosted release remains blocked by the [release checklist](MODULE15_4_RELEASE_READINESS.md).

## 1. Preconditions

- Clean reviewed checkout of the exact candidate. Follow
  [local testing](LOCAL_TESTING_GUIDE.md) and
  [isolated rehearsal](MODULE7E5_STAGING_READINESS.md).
- Use a disposable dedicated loopback PostgreSQL cluster and only synthetic
  fixtures. Confirm both API and ML attach to that database; do not start
  the application with an unreviewed existing .env, shared/production URL,
  tunnel or proxy. Use the separately approved Clerk test instance and
  matching isolated identities only; without these, mark affected cases blocked.
- Provider sends, notification workers and forecast scheduler must remain
  disabled. No delivery, retry, actual visitor data, RLS change or tenant
  activation is part of this exercise. Do not alter authorization to gain access.
- Use separate browser profiles for visitor, legacy staff/admin and draft
  test identities; clear test profiles afterward. Record only opaque evidence
  references, not raw tokens, QR values, account identifiers or PII.

Run existing full local regression with backup rehearsal from the local guide
when implementation changes. The prior user-confirmed baseline was 509 tests;
the added reviewer has its own eight targeted tests.

## 2. Manual acceptance matrix

Perform each case in the disposable environment. Use the application's normal
navigation and supported controls, not invented routes or direct database edits.

| Case ID | Action and expected result |
| --- | --- |
| public_discovery | Browse and filter published venues, select the synthetic legacy venue. Only published records appear; missing data is not fabricated. |
| individual_booking | Choose an open future synthetic slot; submit a single visitor booking. Confirmation and capacity change agree with the submitted booking. |
| group_booking | Book a school group within remaining capacity. Group count and capacity reflect actual accepted visitors. |
| capacity_refusal | Attempt an invalid or unavailable booking (closed/full slot or excessive count). Clear refusal; no extra booking or capacity decrement. |
| ticket_lookup | Retrieve a synthetic ticket using its valid credentials in the normal lookup view; invalid credentials must not expose ticket details. |
| entry_exit_duplicate | Authorized scanner checks a synthetic booking in and out; repeat entry/exit is refused or handled idempotently; attendance is not double counted. |
| staff_access | Legacy staff sees authorized operational views; management/administrative controls follow verified role; signed-out access does not expose staff data. |
| foreign_tenant_denial | With separately prepared draft/foreign test identity, attempt to access a legacy ticket/operational view; no data or write succeeds. If identities are unavailable, mark blocked. |
| draft_venue_denial | Draft venue is absent from public discovery and direct booking/operational access fails closed. Do not publish or activate it. |
| slot_management | Authorized legacy admin creates a new nonoverlapping synthetic slot; duplicate start-time is refused and availability agrees with accepted data. |
| analytics_export | Compare date-scoped dashboard counts and exported report against synthetic bookings/scans; no inconsistent or fabricated metrics. |
| forecast_unavailable | In isolated local rehearsal with unavailable/unready ML, UI indicates missing forecast and does not label absence as zero or actual occupancy. Do not interrupt a hosted service. |
| notification_readonly | Authorized admin opens notification status/metrics; unauthorized access is denied. No retry, actual provider send or worker startup. |
| mobile_keyboard | At narrow viewports (320–390px), verify navigation, focus, form input, scanner/manual entry and QR readability on a test device. Record device/browser coverage; camera unavailable means blocked, not pass. |
| offline_reconnect | Use disposable browser profile and local production preview per [PWA guide](MODULE14_PWA_MOBILE.md). Offline navigation shows generic failure; no ticket/cache data or queued write; reconnect and reload. |
| readiness_observation | Local readiness responds as expected; review approved saved local logs per [observability guide](MODULE15_3_MONITORING_OBSERVABILITY.md). Do not infer uptime from one probe. |

For additional authorized local read-only tenant probes, use the existing
[controlled staging verification guide](MODULE7E6_CONTROLLED_STAGING_VERIFICATION.md)
and its guarded verifier. Do not supply production credentials. Missing
required setup is a blocker, not permission to improvise a new environment.

## 3. Private evidence record (Windows PowerShell)

From a clean reviewed checkout, create the template outside the repository:

```powershell
node --test scripts/tests/local-uat-review.test.mjs
$packet = Join-Path $env:TEMP ("crowdcast-uat-" + [guid]::NewGuid().ToString("N") + ".json")
node scripts/review-local-uat.mjs --template | Set-Content -Encoding utf8 $packet
if ($LASTEXITCODE -ne 0) { throw "UAT template generation failed" }
notepad $packet
```

Record every case as `pass`, `fail`, `blocked`, or leave `pending`.
For observed results use a short opaque identifier such as `EV-UAT-01`
that maps to a private local record of the actual action, expected and
observed behavior, tester, time and device. Pending cases retain null
references. Do not invent evidence or paste private data into the packet.
Use a new template when the commit changes.

```powershell
node scripts/review-local-uat.mjs --review $packet
Write-Host "Review exit: $LASTEXITCODE"
```

The reviewer accepts one local regular packet up to 32 KiB, checks clean Git
status and exact current HEAD, fixed scope, exact case inventory and opaque
reference syntax. Exit 0 on review means all 16 cases have recorded pass
assertions, **not independent verification or deployment approval**. Exit 1
means failed/blocked cases; exit 2 means pending, invalid or incomplete
evidence. Template generation exit 0 only means a template was emitted.
Output contains counts and fixed case IDs, not raw evidence. It cannot
verify tester identity, capture freshness, device coverage, actual local
configuration or the truth of an assertion. Keep evidence outside Git;
share only aggregate summary and sanitized failure description.

## 4. Evidence and next action

Eight offline reviewer tests passed in an isolated source snapshot,
including a temporary Git fixture. The existing automated regression
baseline is not a new full run. No live browser, test accounts, database
writes, provider sends or hosted operations were exercised in this module.
Manual local UAT, full Windows regression, and latest PR CI remain pending.
Record actual manual outcomes, triage any failures without weakening guards,
then obtain separately approved release review. Hosted CONNECT isolation
and all existing release/activation constraints remain unchanged.
