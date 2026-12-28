# Developer onboarding — CrowdCast / VenueDrishti

## 1. Get access and choose a task

Read [CONTRIBUTING.md](../CONTRIBUTING.md), [AGENTS.md](../AGENTS.md),
[PROJECT_STATE.md](PROJECT_STATE.md) and the product [readme](../Readme.md).
Confirm the actual open PRs and module dependencies in GitHub.

The repository is public, so a contributor can fork it and open PRs without
write access. For direct branch collaboration, the owner may invite a specific
GitHub username via repository Settings > Collaborators after reviewing
[branch protection](BRANCH_PROTECTION.md); the invitee accepts using their own
account. No shared passwords or personal access tokens.

With direct write access, run these commands in PowerShell or Bash:

```sh
git clone https://github.com/mayank-kumar111/CrowdCast.git
cd CrowdCast
git fetch origin main
git switch main
git pull --ff-only origin main
git switch -c feature/123-short-description
node scripts/project-context.mjs
```

Replace 123 with your assigned issue. If the issue depends on an open module,
fetch and branch from that explicitly agreed branch instead of main; the
maintainer will confirm the PR target. For fork workflow, clone your fork
instead, add the original as `upstream`, fetch `upstream main`, create your task
branch from `upstream/main` and push to your fork.

## 2. Install local dependencies

Use Git, Node.js 24 (repository pin in [.node-version](../.node-version)),
Python 3.13.5 and a dedicated PostgreSQL 16 local cluster. Follow the
[local testing guide](LOCAL_TESTING_GUIDE.md#1-prerequisites-once) for test
cluster setup and Python environment on Windows/Linux.

From the repository root:

```sh
npm --prefix server ci
npm --prefix client ci
```

For an ML or full regression task, create the Python virtual environment and
install requirements as in the local testing guide. No hosted keys or cloud
services are needed for the isolated test runner. For a first offline check:

```sh
node scripts/code-index.mjs --counts
node --test scripts/tests/project-context.test.mjs
```

## 3. Optional application smoke test (isolated local only)

Ask the maintainer for the synthetic local setup relevant to your task, not
their .env or production data. Create a new local app database (separate
from the disposable test runner's databases) and use your own Clerk development
instance/test accounts. Copy tracked example files only if the destination
.env does not already exist.

| File | Local configuration |
| --- | --- |
| [server/.env.example](../server/.env.example) | Copy to server/.env; use only your local DATABASE_URL; use a fresh local BOOKING_MANAGEMENT_SECRET, test-instance Clerk key, CLIENT_URL matching the frontend and local API port. |
| [client/.env.example](../client/.env.example) | Copy to client/.env; use VITE_API_URL=http://localhost:5000 (or agreed port) and the matching Clerk test publishable key. |

Before launching, explicitly set NOTIFICATION_WORKER_ENABLED=false,
FORECAST_SCHEDULER_ENABLED=false, PLATFORM_PROVIDER_WRITES_ENABLED=false,
PLATFORM_ORGANIZATION_VERIFICATION_ENABLED=false and ARCJET_ENABLED=false in
your local server/.env. Leave real delivery and hosted service credentials
unset. Ensure inherited shell variables do not override the safe local
settings. Keep hosted-staging flags and runtime credentials absent. Confirm
the database is a dedicated local database, not a tunnel, shared DB or Neon
endpoint; never start a worker or run provider operations.

From the repository root, apply migrations **only after** confirming the local
app database target. Use separate terminals for the two development servers:

```sh
npm --prefix server run migrate
npm --prefix server run dev
```

```sh
npm --prefix client run dev
```

Check the printed local Vite URL (normally http://localhost:5173), and the API
http://localhost:5000/api/health and /api/ready. Do not expose development
ports publicly. Staff access needs synthetic organization/venue mappings and
test identities; use the approved local rehearsal instructions in
[Module 7E.6](MODULE7E6_CONTROLLED_STAGING_VERIFICATION.md). An empty database
may lack demo bookings. Do not bypass auth to make a UI appear functional.
Leave ML disconnected unless the task requires it; for ML use the local
synthetic rehearsal in [Module 7E.10](MODULE7E10_LIVE_ML_REHEARSAL.md).

## 4. Tests and submit

```sh
git status --short
node scripts/test-changed.mjs
# After configuring the isolated test environment where required:
node scripts/test-changed.mjs --run
git diff --check
```

Use `--base <local-base-ref>` when working against a module branch or fork.
The [local testing guide](LOCAL_TESTING_GUIDE.md) covers full regression,
the optional opt-in hook, and compact reports. Never point the full runner at
your app database. Unclassified changes select broad checks. For non-runtime
changes, record targeted document checks and any unrun suites honestly.

Stage only intended files (avoid adding everything blindly), inspect the
staged diff locally for secrets, commit and push:

```sh
git add -- path/to/changed-file
git diff --cached --check
git commit -m "feat: implement assigned task"
git push -u origin feature/123-short-description
```

Replace the example path and branch with your actual values. Open a PR
to the agreed base, link the issue and request maintainer review. The existing
CI runs on PRs targeting main. For other base branches, local tests and the
final main PR's checks still matter; do not treat absent checks as success.

## 5. First-task checklist

- [ ] Access accepted (or fork created); issue and base agreed.
- [ ] Local branch and context checked; dependencies installed as needed.
- [ ] Local-only credentials and synthetic data; safe worker settings verified.
- [ ] Targeted checks recorded; full regression or reason not run documented.
- [ ] PR opened and reviewed; no unauthorized merge or release.
