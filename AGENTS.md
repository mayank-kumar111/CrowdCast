# CrowdCast agent guide

Start with [docs/PROJECT_STATE.md](docs/PROJECT_STATE.md) and run
`node scripts/project-context.mjs` from the repository root. Inspect the actual
branch/head, open PRs and relevant files before editing. Treat the state file as
a dated handoff, not a live GitHub or deployment status.

## Scope and safety

- Reuse the existing working branch where it is compatible with main. Preserve
  user changes; do not force-push, merge or deploy without explicit approval.
- Keep new venues inactive, production RLS disabled and production untouched.
  Never run migrations, load tests, email delivery or Clerk invitations against
  real services without separate approval. No secrets in source, logs or reports.
- Backend authorization is authoritative: derive tenant scope from verified
  Clerk identity/organization and server mappings, not request headers.
  Platform admins are explicitly allowlisted; platform access does not imply
  venue access. Preserve the legacy-only operational gate and fail closed.
- Preserve capacity transactions, same-location constraints and outbox
  idempotency. Use parameterized SQL, lossless bigint IDs and reviewed
  forward-only migrations. Do not edit already-applied migrations.

## Where to look

- `server/src/`: Express routes, controllers, middleware, services and database
  helpers; `server/tests/`: Jest/Supertest.
- `client/src/`: React/Vite UI; extend existing routes and design patterns.
- `database/migrations/` and `database/schema.sql`: database constraints.
- `ml/`: FastAPI, inference and training; `ml/tests/`: Python unittest.
- [Architecture and roadmap](docs/MODULE7_MULTI_TENANT_ARCHITECTURE.md);
  [tenant integrity and RLS release gates](docs/MODULE7C4_TENANT_DATABASE_SECURITY.md).
- [Local test commands and audit baseline](docs/LOCAL_TESTING_GUIDE.md);
  [CI workflow](.github/workflows/ci.yml). Read only task-relevant sections,
  rather than whole lockfiles, historical reports or unrelated modules.

## Development loop

1. Identify the smallest relevant set of files and preserve existing behavior.
2. Implement a bounded change, with tests for errors, authorization and
   concurrency where applicable. Avoid new dependencies unless justified.
3. Use `node scripts/test-changed.mjs` (dry run) then `--run` for targeted checks during development. For DB tests use only the isolated
   runner or an explicitly disposable test database; never reuse app .env.
4. Before a PR, use the local testing guide's full runner and verify CI on the
   actual PR head. Report exact pass/fail counts, skipped checks and blockers.
5. Update the project state with dated evidence and next step; link detailed
   documentation rather than copying it. Share a concise summary and PR link.

Use `code-index.mjs --counts` and `project-health.mjs` under scripts/ for compact navigation and historical local status. See [AI task template](docs/AI_TASK_TEMPLATE.md) and [workflow ADR](docs/adr/0001-safe-local-first-ci.md).

Use existing test reports and CI evidence instead of repeating successful checks
on unchanged code. Docs-only changes need appropriate targeted validation;
never claim unexecuted tests passed. Keep responses and context compact.
