# Module 15.3 — Monitoring and observability

This release adds bounded, local-first operational evidence without a new
service, telemetry dependency, scheduled request, credential, deployment
or change to tenant authorization. Existing readiness and ML responses
are unchanged.

## Signals and limitations

| Signal | Evidence | Interpretation |
| --- | --- | --- |
| HTTP | Completed status classes, duration and premature disconnects | An abort has no response status; 4xx is not automatically an outage. |
| Database | /api/ready success/failure and duration | Only checks actually made; no background probe or proof of tenant isolation. |
| ML | Prediction/peak-period client response, unavailable or failed | Response received is not a validated forecast, accuracy or service-wide uptime. |
| Worker | Existing completed nonempty batches and heartbeat/run/shutdown errors | No events may mean idle, no traffic, or missing evidence. Check existing notification dashboard heartbeat for freshness. |

An illustrative slow threshold of 1,000 ms is a review prompt, not an SLO.
Counts reflect recorded events, not unique incidents; one upstream failure
may also cause an HTTP failure. No new raw URL, database connection string,
tenant ID, forecast features, error text, or payload is emitted by the added
signals. Existing request IDs correlate readiness and HTTP completion.

## Local verification

From a clean reviewed checkout:

```powershell
node --test scripts/tests/operational-log-review.test.mjs
```

For an existing, approved local API/worker log snapshot (plain JSON lines
without outer timestamp prefixes), not an active log or live stream:

```powershell
node scripts/review-operational-logs.mjs "D:\Logs\crowdcast-local.jsonl"
Write-Host "Review exit: $LASTEXITCODE"
```

The example path is illustrative. No log files are checked in. Export only
approved logs outside the repository; avoid sharing raw logs or identifiers.
The reviewer accepts one regular file up to 16 MiB, refuses oversized lines
(over 64 KiB), and reports aggregate counts only. Unknown events and
non-JSON lines are ignored and counted; malformed supported events block
assessment. Exit 0 = no flagged observations in the supplied records,
1 = review required, 2 = incomplete or unreadable. Missing event types
remain unobserved, not healthy. A copied or incomplete log cannot establish
freshness, scope, authenticity, availability, or coverage.

For a disposable local environment, use the existing /api/health and
/api/ready endpoints and the staff dashboard. Use the local test runner
with backup rehearsal for regression. Do not deliberately interrupt hosted
services or trigger delivery. Confirm local failure behavior via mock tests.

## Triage

- HTTP 5xx/aborts: correlate request IDs within approved logs; review
  readiness, dependency status and recent changes before retrying.
- DB unavailable: verify the environment and connection configuration
  without exposing credentials. Do not reset or migrate a live database.
- ML unavailable/failed: review configured service and existing model
  reliability coverage. Do not substitute estimates for actual counts.
- Worker failures: inspect existing heartbeat and queue metrics; do not
  enable delivery, retry notifications, or change worker settings without
  separate approval.
- Missing or malformed evidence: obtain a fresh, authorized snapshot and
  record capture window, source scope, and commit independently.

No hosted monitoring, alert delivery, uptime target, external monitoring
account, or production release is verified or authorized by this module.
