# Reusable AI task prompt

Copy only the applicable lines:

> Task: [module / bug / requested outcome]
> Read AGENTS.md and docs/PROJECT_STATE.md; verify actual branch, prior PR and CI.
> Use project-context, code-index --counts and project-health; inspect relevant files only.
> Scope: [features / files]; preserve existing behavior and tenant boundaries.
> Constraints: no secrets; no merge, deployment, live provider calls, Neon changes,
> venue activation or production RLS. Reuse the compatible working branch.
> Tests: dry-run changed-file selection, targeted checks, full regression and CI;
> report exact results and any checks not run.
> Output: concise changes, commit, PR, tests, blockers and next step.

For bug fixes, include a minimal sanitized reproduction and failing test excerpt.
For architecture changes, link the relevant ADR instead of copying background.
