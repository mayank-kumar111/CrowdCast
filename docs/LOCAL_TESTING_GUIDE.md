# Local testing — CrowdCast

Run the same regression commands as CI with a single command. No hosted
service, venue activation, live email delivery or production migration is
needed. Share only the small Markdown report and failing test excerpts with
your collaborator; do not paste credentials or full logs.

## 1. Prerequisites (once)

- Node.js 24 (CI version), npm and Python 3.13.5 (CI version).
- A **dedicated, disposable local PostgreSQL 16 installation** listening on
  numeric loopback, either 127.0.0.1 or ::1, on an explicit port.
  PostgreSQL 15+ is accepted because migration 007 uses column-specific
  SET NULL. Use a separate cluster from any valuable data. The test account
  must be able to create/drop databases and create a temporary role for the
  rollback-only RLS rehearsal (e.g. an administrator of that test cluster
  only). Never use a production administrator or shared database.
- Install dependencies from the repository root:

```bash
npm --prefix server ci
npm --prefix client ci
```

Create the root virtual environment with Python 3.13.5 (`py -3.13 -m venv .venv` on Windows or `python3.13 -m venv .venv` on Linux).

Windows PowerShell:

```powershell
.\.venv\Scripts\python.exe -m pip install -r ml/requirements.txt
$env:CROWDCAST_TEST_PYTHON = (Resolve-Path .\.venv\Scripts\python.exe).Path
```

Linux Bash:

```bash
.venv/bin/python -m pip install -r ml/requirements.txt
export CROWDCAST_TEST_PYTHON="$PWD/.venv/bin/python"
```

Reinstall dependencies when lockfiles or requirements change. If you use an
existing Python environment instead, pass its absolute interpreter path or
use the default python (Windows) / python3 (Linux).

## 2. Run every check

From the repository root, configure only your dedicated local PostgreSQL
connection. Replace the example account/password/port with your local test
cluster values; URL-encode reserved characters in credentials. The URL must
end in /postgres, not an existing application database. Set the confirmation
flag only after verifying that this is a disposable local cluster.
Do not use an SSH tunnel, database proxy, port-forward to a hosted database,
Neon connection string, or production credentials. The server must itself
report a loopback TCP address; ordinary Docker port mapping may not qualify.

Windows PowerShell:

```powershell
$env:CROWDCAST_TEST_PYTHON = (Resolve-Path .\.venv\Scripts\python.exe).Path
$secure = Read-Host "Enter local PostgreSQL password" -AsSecureString
$plain = [System.Net.NetworkCredential]::new("", $secure).Password
$encoded = [uri]::EscapeDataString($plain)
# Replace postgres with your dedicated local test account if different.
$env:CROWDCAST_LOCAL_POSTGRES_URL = "postgresql://postgres:${encoded}@127.0.0.1:5432/postgres"
Remove-Variable secure, plain, encoded
$env:CROWDCAST_LOCAL_TEST_CLUSTER = '1'
try {
    .\scripts\test-all.ps1
} finally {
    Remove-Item Env:CROWDCAST_LOCAL_POSTGRES_URL -ErrorAction SilentlyContinue
    Remove-Item Env:CROWDCAST_LOCAL_TEST_CLUSTER -ErrorAction SilentlyContinue
    Remove-Item Env:CROWDCAST_TEST_PYTHON -ErrorAction SilentlyContinue
}
```

Linux:

```bash
export CROWDCAST_LOCAL_POSTGRES_URL='postgresql://test_admin:LOCAL_TEST_PASSWORD@127.0.0.1:5432/postgres'
export CROWDCAST_LOCAL_TEST_CLUSTER=1
./scripts/test-all.sh
```

The shared Node runner is also callable directly with
`node scripts/test-all.mjs` (including when PowerShell execution policy
blocks scripts). Do not put the connection value in Git, a shared report,
or a reusable shell profile.

## 3. What runs

| Check | Command |
|---|---|
| Backend migration | `cd server && npm run migrate` |
| Idempotency | Repeat `npm run migrate`; must report up to date |
| Backend regression | `cd server && npm test` |
| ML regression | `python -m unittest discover -s ml/tests -p "test_*.py" -v` |
| Frontend lint | `cd client && npm run lint` |
| Frontend build | `cd client && npm run build` |
| Deployment script unit tests (no live probes) | `node --test "scripts/tests/*.test.mjs"` |

The runner creates separate randomly named databases for backend and ML
tests and drops only databases it successfully created. A failed migration
skips dependent backend checks, but independent checks still run. A nonzero
exit status indicates any failure or cleanup failure. Each child has a
five-minute timeout. The ML integration tests must not be skipped.

## 4. Safety and limitations

- Numeric loopback URL, explicit port, maintenance database and no URL query
  parameters/fragments are mandatory. The server's address/version are checked
  before CREATE DATABASE. A local address is **not proof** that a connection
  is safe if a tunnel or proxy is configured; use a dedicated local cluster.
- Test source is copied to a temporary directory; .env files, generated ML
  artifacts, symlinked sources and local caches are excluded. Installed
  node_modules are linked for speed (Windows directory junctions). Code and
  dependencies are trusted; this is not an OS sandbox.
- Child environments are allowlisted, local URLs are supplied explicitly,
  provider secrets are not passed, and notification worker is disabled.
  Existing test fixtures may enable RLS solely inside their rollback-only
  schema or use fake provider functions. No live worker, load-test command,
  deployment smoke probe or production build deployment is executed.
  The frontend build is temporary; it does not overwrite your normal dist.
  GitHub CI is still the final gate.
- Normal completion and handled failures clean up test databases and the
  temporary source. A hard kill/power loss can leave generated databases or
  temporary files. On the dedicated cluster only, inspect names beginning
  crowdcast_localtest_backend_ or crowdcast_localtest_ml_ and remove only
  databases you have confirmed belong to an abandoned run.
- Reports contain summaries and failure log filenames, not environment values.
  Logs redact configured database credentials/URLs on a best-effort basis;
  inspect them before sharing. Never share full raw logs or secrets.

## 5. Compact report

Each run writes `.local-test-results/<run-id>/report.md` and per-step logs
(gitignored). Open the report path printed by the runner. Example baseline
for Module 7C.4: 37 Jest suites / 205 tests, 18 ML tests, 7 migrations, lint
with existing warnings and a successful frontend build. Counts may increase
as new modules are added; the runner does not hardcode the expected counts.

For token-efficient collaboration, paste only the Markdown report, followed
by a short, sanitized failure excerpt if any check failed. A passing report
does not authorize merging, deploying, enabling RLS or activating venues.

## 6. Verified Windows baseline and dependency audits

On 22 December 2026, Windows PowerShell with Node 24.14.1, npm 11.11.0, Python 3.13.5 and dedicated PostgreSQL 16.16 passed the full runner after clean npm installs from the updated lockfiles (commit `39fd5f8`). All 205 backend, 18 ML and 15 script tests passed (238 total); seven migrations and replay passed; frontend lint reported 13 warnings and zero errors; the production build passed. A separate database query confirmed zero remaining runner databases. If psql is not on PATH, use the full path to the local installation's bin/psql executable; restart VS Code after updating PATH.

To verify cleanup on the dedicated local cluster only:

```sql
SELECT datname FROM pg_database WHERE datname LIKE 'crowdcast_localtest_%';
```

Review dependency security from the repository root:

```powershell
npm --prefix server audit
npm --prefix client audit
npm --prefix server audit --omit=dev
npm --prefix client audit --omit=dev
```

At verification, both production-only audits and the full frontend audit reported zero vulnerabilities. The full backend audit reported 18 moderate findings in the development-only Jest/glob/minimatch dependency tree (GHSA-3g3m-2fjr-6pw4, GHSA-qxr8-q827-836c, GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4). These are not 18 independent root flaws. Treat them as residual risk: run tests on trusted source and patterns, review upstream compatible fixes, and rerun audits and regression after updates. Avoid forced upgrades or unverified overrides. Audit results are time-dependent and do not establish application security or production readiness.

## 7. Compact context for AI-assisted development

Start a new module conversation with [AGENTS.md](../AGENTS.md) and
[PROJECT_STATE.md](PROJECT_STATE.md). From the repository root, collect context
without reading application sources or secrets.

Windows PowerShell (copy to clipboard, review before sharing):

```powershell
node scripts/project-context.mjs
# Optional:
node scripts/project-context.mjs | Set-Clipboard
```

Linux Bash:

```bash
node scripts/project-context.mjs
```

No database, credentials, network, npm install or paid service is required.
The report includes branch/head, five recent commit hashes/dates (no subjects),
up to 25 allowlisted tracked changed paths, counts of withheld and untracked
entries, and the committed, size-limited project state. It does not include
diffs, remote URLs, file contents beyond the curated state, or runtime logs.
Untracked filenames are omitted. The committed state is intentionally public;
never put secrets there. Metadata can still be sensitive, so review before
sharing. GitHub PR/CI must be checked separately. Update the state at module
handoff, with evidence and links rather than copied history.

Targeted check: `node --test scripts/tests/project-context.test.mjs`.
The full local runner and GitHub CI also execute these tests.

## 8. Fast development checks (Windows and Linux)

From the root, after fetching the base you intend to compare against:

```sh
git fetch origin main
node scripts/test-changed.mjs
node scripts/test-changed.mjs --run
# Optional: compare against an explicit local commit/ref
node scripts/test-changed.mjs --base HEAD --run
node scripts/code-index.mjs --counts
node scripts/code-index.mjs
node scripts/project-health.mjs
```

Commands work in PowerShell and Bash. The default is a dry-run plan using the
merge base with local origin/main plus staged, unstaged and untracked changes
(including deletions). No paths/diffs are printed. An unavailable base or
unclassified change selects everything. Client changes select frontend;
ML changes select ML and backend; server/database changes also select frontend.
Docs and ordinary script changes select script tests; shared runners and CI
select all. These are conservative suite groups, not a precise dependency graph.

The execution uses the same isolated runner and reports its scope. Configure
the dedicated local database exactly as in section 2 if backend or ML is
selected. Script-only and frontend-only checks do not need PostgreSQL; frontend
needs client dependencies. Script-only needs Node/Git only. No app .env is used.
A targeted PASS (or no detected changes) is not full regression evidence.
Run the original full runner and verify CI before merging. The health command
shows counts and the most recent local report status, which is historical and
not proof of health at the current commit. No network/CI/production probe or
automatic dependency audit is performed. Review output before sharing.

Optional fast pre-commit check (Git for Windows includes the shell):

```sh
git config --get core.hooksPath
# Only if no custom hook path or existing pre-commit hook needs preserving:
git config --local core.hooksPath .githooks
# To undo this opt-in, if previously unset:
git config --local --unset core.hooksPath
```

The hook checks staged whitespace/conflict-marker errors only; it never runs
tests, installs packages, reads secrets or contacts services. It is not a
secret scanner. Do not replace existing hooks silently; integrate manually.

## 9. GitHub Actions usage

CrowdCast was public at verification. Standard GitHub-hosted runners are free
for public repositories; private-repo allowances and billing differ. See
[GitHub Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions)
and repository Actions/owner Settings → Billing and licensing for usage.
Runner minutes and GitHub API token permissions are different from ChatGPT
usage; this workflow has no LLM API calls.

- Run changed-area checks locally; push coherent tested commits instead of
  triggering CI for each small edit. Use draft PRs for review, not as a promise
  to skip checks. Avoid repeated manual dispatch and rerun only failed jobs
  after investigating transient failures.
- Keep existing lockfile/requirements caches and stale-run cancellation.
  Job timeouts bound runaway work; script unit tests share one invocation,
  followed by a compact repository health summary in the existing job.
- Keep all four full CI jobs on PRs and main pushes (no required-check path
  exclusions). Use the existing read-only GITHUB_TOKEN permissions and
  disable persisted checkout credentials. Do not put a PAT in the workflow.
- No scheduled runs, extra AI services, or production credentials are needed.
  Avoid large artifacts and logs. Do not switch to self-hosted runners on
  a personal workstation for public/untrusted PRs merely to save minutes.

See [ADR 0001](adr/0001-safe-local-first-ci.md) and
[AI task template](AI_TASK_TEMPLATE.md). Savings depend on actual runs and
cache hits; no measured billing reduction is claimed.

For the optional disposable backup/restore check and 7E.5 release evidence, see
[staging rehearsal](MODULE7E5_STAGING_READINESS.md).
