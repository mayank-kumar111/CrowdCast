# Module 15.1 — API hardening and dependency audit preparation

## Implemented
- Request IDs and API no-store policy precede CORS, JSON parsing and routes.
  Disable automatic Express ETags; expose request ID and retry guidance to
  existing CORS-approved browser clients. Unknown routes no longer reflect
  request paths. Existing authentication, authorization, CORS origins and
  tenant scope remain unchanged.
- Central HTTP errors validate status codes, replace parser failures and
  internal/upstream 5xx details with fixed messages, preserve known safe
  database constraint messages and application-controlled 4xx messages.
  Retry-After is bounded to 300 seconds. Development debugging stacks are
  removed from responses; request-error logs retain structured metadata,
  not raw exception messages, bodies or stack traces. This is not a claim
  that every controller, provider or log site has been audited.
- ML prediction client does not parse non-success upstream response payloads.
  Keeps the existing HTTP status mapping and rate-limit retry guidance.
  Readiness logs no longer carry raw database exception text.

## Dependency vulnerability review (pending)
No dependency, manifest or lockfile was changed. No registry audit was executed
in the restricted environment. A manifest review alone cannot establish that a
direct or transitive dependency is free of known vulnerabilities.
Run these separate read-only advisory checks after authorizing registry access
and confirming approved registries (npm sends dependency metadata; Python
requirements resolution may also download packages). Do not use audit fix,
force upgrades, production credentials or production service URLs.

From the working checkout on Windows:
```powershell
npm --prefix server audit
npm --prefix client audit
npm --prefix server audit --omit=dev
npm --prefix client audit --omit=dev
```
Review development and production findings separately. Do not treat an
unreachable registry, nonzero tool exit or malformed result as a clean audit.

Python: use a separate disposable audit virtual environment rather than altering
the existing ML test or production environment. Install the audit utility only
after approval, and audit the requirements (including resolved transitives).
For example, from the repository root with approved public package indexes:
```powershell
$auditEnv = Join-Path $env:TEMP ('crowdcast-audit-' + [guid]::NewGuid().ToString('N'))
py -3.13 -m venv $auditEnv
$auditPython = Join-Path $auditEnv 'Scripts\python.exe'
& $auditPython -m pip install pip-audit
& $auditPython -m pip_audit --strict -r ml/requirements.txt
```
This temporary environment is outside the repository; remove it when done.
Share only package names, versions, advisory IDs, severity if available,
fix versions, command exit codes and date. Do not paste tokens, raw logs or
registry credentials. Triage advisories by affected versions, exploitability,
runtime exposure, fix compatibility and test evidence; do not automatically
waive unresolved risks. Official guides:
- https://docs.npmjs.com/auditing-package-dependencies-for-security-vulnerabilities/
- https://github.com/pypa/pip-audit

## Verification and blockers
27 targeted Jest tests in four suites passed (13 new tests); mocked upstream
requests and isolated Express harness only. Actual application integration
assertions in health and Module 3 tests are updated but require full CI/local
regression. No real services contacted. Dependency advisories, comprehensive
authorization review and hosted security verification remain outstanding.
Do not enable roles, RLS, tenant activation, deployment or production changes.
