# Contributing to CrowdCast / VenueDrishti

Start with [developer onboarding](docs/DEVELOPER_ONBOARDING.md),
[AGENTS.md](AGENTS.md) and [project state](docs/PROJECT_STATE.md). The latter is
a dated handoff, not live PR or deployment status.

## Work assignment and branches

1. Open or claim an issue; agree on scope, acceptance criteria and the base
   branch with the maintainer. Check open PRs first.
2. Prefer a short-lived branch from current `main` for independent changes.
   If your task depends on an open module, branch from its agreed integration
   branch and target that branch with your PR; do not include unrelated modules.
3. Use `feature/<issue>-<topic>`, `fix/<issue>-<topic>` or
   `docs/<issue>-<topic>`. Never work directly on `main` or a shared module
   branch. Keep commits small and descriptive (e.g. `fix: validate slot date`).
4. Sync your base before starting and before review; resolve conflicts locally.
   Avoid force pushes, and never rewrite a shared branch.
5. Open a PR with the assigned issue, verification evidence and risks. For a
   stacked PR, reference the parent issue rather than auto-closing it early.
   Use the existing [PR template](.github/pull_request_template.md).
6. Request review from the maintainer; resolve comments and wait for the
   appropriate checks and explicit merge approval. The author cannot approve
   their own PR. No contributor should merge, deploy or activate tenants
   without the maintainer's express approval.

## Implementation and verification

- Extend existing patterns; avoid unrelated refactors and dependencies.
- Follow the tenant/auth, capacity, outbox and migration invariants in AGENTS.md.
- Add relevant tests (including error paths and tenant denial if applicable).
  Run `node scripts/test-changed.mjs` for the plan, then `--run` when appropriate.
  For docs-only work, check links, templates and examples; state which runtime
  tests were not run. Follow the [local testing guide](docs/LOCAL_TESTING_GUIDE.md)
  for full regression and check CI on the actual PR head.
- Share only sanitized, compact verification evidence. If the module or
  verified baseline changes, update PROJECT_STATE.md with dated evidence,
  not predictions or duplicated history.
- For AI-assisted work, reuse the [AI task template](docs/AI_TASK_TEMPLATE.md).
  Review generated code yourself; never paste credentials or personal data.

## Safety and access

This repository is public. Report reproducible non-sensitive issues using
the issue templates; if you discover a vulnerability or exposed secret,
contact the maintainer privately instead of opening a public issue or PR.
Never commit .env files, credentials, real visitor data, QR codes, session
tokens, production logs, exported databases or generated models with real data.

Use individual GitHub accounts, synthetic data and isolated local services.
Do not run cloud migrations, provider invitations, notification delivery,
load tests, enabling RLS, model publication or tenant activation without
separate authorization. A code review or merge is not release approval.

For independent changes, a fork and PR can be sufficient. Write access
requires maintainer approval; review the
[branch and access recommendations](docs/BRANCH_PROTECTION.md) first.
