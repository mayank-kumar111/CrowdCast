# ADR 0001 — Local-first AI development and full CI gate

Status: Accepted for development workflow, 2026-12-22.

## Context
Repeated repository reads, long logs and unnecessary CI retries slow development.
Production and multi-tenant safety cannot be traded for shorter test runs.

## Decision
Use the committed project state and bounded path index for navigation, compact
local health and test reports, and conservative changed-area suite selection
for iteration. The existing disposable runner remains the only local DB path.
Unknown changes or missing Git bases select all suites. PR and main CI retain
all four existing jobs; no path exclusions for required checks. Keep dependency
caching, stale-run cancellation, read-only tokens, finite job timeouts and
no persisted checkout credentials. No external AI service or new dependencies.

## Consequences
Targeted passes are not release evidence; full checks remain necessary. The
path index is deliberately not a symbol/dependency graph and health reports
are not live monitoring. Public standard runner compute is free at the time
of this decision; avoid needless runs and review plan limits if visibility
changes. See [local testing guide](../LOCAL_TESTING_GUIDE.md) for commands.
