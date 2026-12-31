# Module 15.2 — Dependency vulnerability assessment

## Evidence (2026-12-31)

Base: main `c296fc92` (PR #77). Verified Git blob hashes of both package
manifests, lockfiles and ML requirements. Lockfile contains 456 server and
112 client entries (excluding root; includes development/optional entries).
ML has seven directly pinned requirements; transitive versions are not locked.
Both full npm audit attempts returned DNS errors (EAI_AGAIN); pip-audit
was not installed in the executor. No vulnerability totals, clean scan,
or safe upgrade can be inferred. No dependency files changed.

Five offline checker tests passed. The checker rejects malformed, error,
empty, skipped and internally inconsistent reports. An incomplete scan
blocks assessment even when other reports are clean.

## Collect fresh evidence locally (Windows PowerShell)

Run from a clean checkout of the reviewed commit. Use a fresh temporary
directory; reports stay outside Git. Inspect package manifests and registry
configuration first; never send private package metadata or secrets to an
unapproved registry. npm audit transmits dependency metadata, and pip-audit
can resolve/download packages. Use approved public registries, not live
service credentials. No database or hosted service is needed.

```powershell
cd D:\Project\CrowdCast
git status --short
git log -1 --oneline

$report = Join-Path $env:TEMP ("crowdcast-audit-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $report | Out-Null

npm --prefix server audit --package-lock-only --include=dev --include=optional --include=peer --audit-level=info --json |
    Set-Content -Encoding utf8 (Join-Path $report "server-all.json")
Write-Host "server all exit: $LASTEXITCODE"

npm --prefix server audit --package-lock-only --omit=dev --include=optional --include=peer --audit-level=info --json |
    Set-Content -Encoding utf8 (Join-Path $report "server-runtime.json")
Write-Host "server runtime exit: $LASTEXITCODE"

npm --prefix client audit --package-lock-only --include=dev --include=optional --include=peer --audit-level=info --json |
    Set-Content -Encoding utf8 (Join-Path $report "client-all.json")
Write-Host "client all exit: $LASTEXITCODE"

npm --prefix client audit --package-lock-only --omit=dev --include=optional --include=peer --audit-level=info --json |
    Set-Content -Encoding utf8 (Join-Path $report "client-runtime.json")
Write-Host "client runtime exit: $LASTEXITCODE"

& .\.venv-ml-test\Scripts\python.exe -m venv (Join-Path $report "audit-venv")
$auditPython = Join-Path $report "audit-venv\Scripts\python.exe"
& $auditPython -m pip install pip-audit
if ($LASTEXITCODE -ne 0) { throw "Audit tool install failed" }
& $auditPython -m pip_audit --strict -r ml/requirements.txt --format json --output (Join-Path $report "ml.json")
Write-Host "ML audit exit: $LASTEXITCODE"

node scripts/review-dependency-audits.mjs `
    (Join-Path $report "server-all.json") `
    (Join-Path $report "server-runtime.json") `
    (Join-Path $report "client-all.json") `
    (Join-Path $report "client-runtime.json") `
    (Join-Path $report "ml.json")

Write-Host "Review exit: $LASTEXITCODE"
git status --short
```

Audit commands may exit nonzero for findings or errors; inspect actual
exit codes and stderr, not only JSON. Stop if registry or resolution fails.
For deployment-specific evidence, separately audit the exact installed ML
runtime environment and its dependency inventory; a requirement resolution
is not a deployment inventory. Confirm interpreter/platform versions.
If using another approved index/registry, record it with the evidence.

The offline checker accepts five distinct report paths in the documented
order. Exit 0 = no reported findings in structurally valid reports, 1 =
findings, 2 = incomplete. It does not verify commit, timestamps, registry,
installed runtime, scope, completeness of advisory databases, or authenticity.
Review fresh reports against the checked-out inventories and tool exit codes.
Never submit raw reports containing secrets. Share aggregate output and
sanitized package/advisory IDs, affected and fixed versions for triage.

## Remediation review

- Review critical/high runtime findings first, including authentication,
  HTTP, database and ML input paths. Review development findings separately
  for build and CI exposure; do not disregard them.
- Check advisory affected versions, direct/transitive paths, exploit
  prerequisites, fix availability and compatibility. Python reports do not
  necessarily provide severity; consult cited primary advisory records.
- Use the smallest supported upgrade, review lockfile changes, and rerun both
  full/runtime npm audits or Python requirements and runtime audits as relevant.
  Do not use forced audit fixes, ignore lists or blanket upgrades.
- Run targeted tests plus the full disposable local regression with backup
  rehearsal, frontend bundle budgets and CI. Record evidence and any remaining
  risks; unresolved critical/high runtime issues or incomplete scans block
  security sign-off. No automatic release authorization.

References: [npm audit](https://docs.npmjs.com/cli/commands/npm-audit),
[pip-audit](https://github.com/pypa/pip-audit).

## Module 15.2.1 — Windows findings and remediation (2026-12-31)

User-supplied Windows reports on audit code head ab5e08e: server all 18
moderate affected-package entries, server runtime zero, client all/runtime
one high affected-package entry (Axios; these two scans overlap). npm
counts affected entries, not distinct advisories. Jest and its glob/minimatch
coverage/test dependency chain are development-only in the supplied runtime
comparison. The ML scan reported two records for the same python-dotenv
advisory (PYSEC-2026-2270 / CVE-2026-28684 / GHSA-mf9w-mj56-hr94), with
the same fix and aliases but different descriptions: one distinct advisory.
The original offline validator correctly refused duplicate IDs rather than
silently reporting clean. The updated validator deduplicates only identical
fix/alias evidence for a given package and advisory ID; conflicts, skipped
dependencies and malformed reports still fail closed.

Remediation:
- Python: pin python-dotenv 1.2.2 (was 1.1.1). Upstream advisory:
  https://github.com/advisories/GHSA-mf9w-mj56-hr94.
- Frontend: Axios lock currently 1.20.0; candidate 1.22.0 addresses both
  reported advisories:
  https://github.com/advisories/GHSA-6746-99mh-37fc and
  https://github.com/advisories/GHSA-26pv-57r2-4g6r.
- Backend dev: Jest lock currently 30.5.2; the local npm report proposes
  30.2.0. Treat this exact downgrade as a candidate, not a verified clean
  resolution. Review glob/minimatch and all transitive findings again after
  generating the lock.

Executor npm registry requests for both candidates failed (EAI_AGAIN).
Do not invent a lockfile or integrity digest. Seven offline report-review
tests passed; installed python-dotenv 1.2.2 passed an isolated temporary-file
parsing smoke. Full ML tests, clean installs, audit and full regression remain
pending.

From a clean Windows checkout of this PR, generate the npm changes using the
approved registry (no lifecycle scripts during lock resolution):

```powershell
npm --prefix client install axios@1.22.0 --save-exact --package-lock-only --ignore-scripts --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw "Axios lock resolution failed" }

npm --prefix server install jest@30.2.0 --save-dev --save-exact --package-lock-only --ignore-scripts --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw "Jest lock resolution failed" }

git diff --stat
git diff -- client/package.json server/package.json
```

Inspect the full lockfile diff locally before committing. Rerun the five
fresh audit commands above (including Python resolution), record results,
and review residual findings. Then perform trusted clean installs and the
full disposable regression (including backup/restore rehearsal). Do not
merge, release or claim vulnerability clearance until evidence is reviewed.
