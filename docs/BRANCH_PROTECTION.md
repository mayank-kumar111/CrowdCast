# Branch protection and access — maintainer review only

Review dated 2026-12-28. This is a recommendation, not a settings change.

## Existing GitHub state (read-only inspection)

- Default branch: `main` (lowercase); repository visibility: public.
- Active ruleset [Branch Protection](https://github.com/mayank-kumar111/CrowdCast/rules/29920004)
  has an empty include list and one required approval, deletion/force-push
  blocks; confirm its actual scope in GitHub.
- Active ruleset [Main](https://github.com/mayank-kumar111/CrowdCast/rules/29921466)
  includes `refs/heads/Main` (uppercase), not the actual default branch.
  It has a status-check rule with no named checks. The branch metadata for
  lowercase main reported protected=false; do not assume protection is effective.
- Existing CI is scoped to PRs into main, main pushes and manual dispatch.
  No workflows or live settings changed as part of this proposal.

## Proposed configuration (owner applies only after review)

In [Settings > Rules > Rulesets](https://github.com/mayank-kumar111/CrowdCast/settings/rules),
review the current rulesets before editing or replacing them. Target the
default branch (or exact `refs/heads/main`) and confirm the effective rules
on main. Do not create overlapping rules blindly.

| Rule | Recommendation |
| --- | --- |
| Enforcement | Active; verify target and effect after saving |
| Pull request | Required; one independent approving review |
| Review hygiene | Dismiss stale approvals; require conversation resolution |
| Branch integrity | Block force pushes and deletion |
| Status checks | Require the actual checks emitted by the existing CI workflow (below); require current base where practical |
| Bypass | None by default; owner-controlled emergency procedure separately agreed |
| Code owner approval | Initially advisory; enforce only once there are at least two eligible trusted reviewers who can approve one another's PRs |

Select the exact check names from a recent successful PR run, not guessed
contexts. Existing [.github/workflows/ci.yml](../.github/workflows/ci.yml)
defines these four job display names:

- Backend tests
- Frontend lint and build
- ML bootstrap tests
- Deployment smoke-test script (script unit tests, no live deploy)

Do not choose a check that is never emitted, or add path filters that prevent
required checks from completing. Open a harmless test PR and confirm the merge
box blocks unreviewed/failing changes. Avoid testing by pushing to main.

For a shared `feature/module7-platform-foundation` integration branch, consider
a separate ruleset requiring PRs, one independent review and no force pushes or
deletion. **Do not require the main-only CI checks on that branch** until CI is
explicitly reviewed and configured to run there; otherwise PRs may be blocked
indefinitely. Reassess when that temporary module branch is retired.

[CODEOWNERS](../.github/CODEOWNERS) requests the repository owner's review on
changes once present on the relevant base branch. It does not grant permission
or enforce review by itself. Never require only the author's own approval.
If there is no independent reviewer available, leave the PR unmerged rather
than weakening rules without a deliberate decision. Use the owner's judgment
about eventual stricter code-owner enforcement and avoid a two-person deadlock.

## Collaborator and service access

- Prefer fork + PR for a new/untrusted contributor; use direct collaborator
  write access only for a trusted teammate after verifying their username,
  with individual account and two-factor authentication.
- On a personal repository, collaborator access is write-capable; CODEOWNERS
  and path conventions do not create path-level permission boundaries.
  A trusted writer can propose changes to workflows and may be able to run
  workflows that reference repository secrets. Review Actions permissions,
  secrets, environments and external auto-deploy integrations before inviting.
  Keep production deployment credentials behind separate protected approval
  gates; never share owner tokens or keys. No settings are changed here.
- Give contributors only isolated local/test services they need. Do not grant
  production Neon/database, Clerk, Render, Resend, deployment, platform-admin
  or tenant activation access merely because they are GitHub collaborators.
- Review open PRs and pending release gates before merging. Confirm external
  deployment integrations will not auto-deploy the relevant branch without
  approval. Merge permission is not permission to deploy, enable production RLS
  or activate a venue.
- Offboard by revoking repository access and separate service credentials as
  appropriate; review access periodically.

GitHub references for the owner:
[About rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets),
[CODEOWNERS](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners),
[inviting collaborators](https://docs.github.com/en/account-and-profile/setting-up-and-managing-your-personal-account-on-github/managing-access-to-your-personal-repositories/inviting-collaborators-to-a-personal-repository).
