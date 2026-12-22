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
python -m venv .venv
```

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
$env:CROWDCAST_LOCAL_POSTGRES_URL = 'postgresql://test_admin:LOCAL_TEST_PASSWORD@127.0.0.1:5432/postgres'
$env:CROWDCAST_LOCAL_TEST_CLUSTER = '1'
.\scripts\test-all.ps1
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
| Deployment script unit tests (no live probes) | `node --test scripts/tests/render-deployment-smoke-test.test.mjs scripts/tests/booking-capacity-load-test.test.mjs scripts/tests/local-test-runner.test.mjs` |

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
