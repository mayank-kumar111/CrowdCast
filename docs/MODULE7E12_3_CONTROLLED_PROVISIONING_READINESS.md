# Module 7E.12.3 — controlled staging provisioning readiness

Repository-only, offline review workflow. No cloud calls, provider mutations,
credential assignment, migration execution, deployment, merge, model
publication or tenant activation are performed. This complements, but does
not execute or override, [7E.12.1 initializer](MODULE7E12_1_CLOUD_STAGING_PREPARATION.md)
and [7E.12.2 runtime launchers](MODULE7E12_2_HOSTED_RUNTIME_CONFIGURATION.md).
This validator is a human review aid, not an execution permission mechanism.

## 1. Ordered change gates

Each stage requires evidence for all earlier stages, independently reviewed
within seven UTC calendar days. Use distinct evidence reference IDs; store
the actual evidence in an access-controlled operator records system, not in
source or chat. A completed packet is merely eligible for human review.
Obtain separate, explicit approval for each actual mutation or live service
probe, with the exact target and reviewed commit. Never advance on an
operator's evidence claim alone.

| Stage | Required evidence / decision |
| --- | --- |
| target_creation | quota and cost review; provider inventory; independent synthetic isolation plan; rollback plan |
| initialization | new target metadata (no production-derived data); dedicated owner and empty catalog review; services disconnected; reviewed initializer and exact commit |
| credential_enablement | actual successful initializer transaction/ledger; four NOLOGIN roles and effective grant inventory; disposable backup/restore evidence; credential rotation procedure |
| deployment | actual four login privilege and pooled scope checks; test Clerk identity/mapping approval; reviewed existing Render service configuration; migration-free start and rollback review |
| hosted_verification | exact staging deployment evidence; API and ML health; confirmed workers/provider writes off; independent operator review |

Hosted verification is not release approval. ML health may be degraded
because the approved launcher intentionally has no model artifact. Record
that condition rather than claim successful prediction. Persistent RLS,
provider writes/delivery, real models and tenant activation are outside
this workflow.

## 2. Budget and existing infrastructure

The earlier read-only audit (2026-12-26) found three existing Render staging
services, auto-deploy disabled, free API and ML in Singapore, and static
client. Both compute services lacked explicit health check paths. The Neon
project was Ohio/PostgreSQL 18 with two archived branches, staging derived
from production. The two existing endpoints and branches are denied.

Target **zero incremental monthly and one-time cost**. This is a conservative
review policy, not a live quote or a guarantee of free service. Before any
cloud creation, inspect the signed-in Render and Neon billing/quota screens
and record separately: available project/branch/compute/storage allowances,
actual remaining usage, charges and overage behavior, compute autoscaling,
retention, region/latency tradeoff and whether an independently initialized
environment fits within the current plan. Review costs of backups and
restores too. Do not attach a payment method, purchase, or upgrade; if quota
or costs are unknown or nonzero, stop and obtain a separate budget decision.
No current billing figures were retrieved by this module.

Prefer a fresh independent Neon project if allowed by quota, or a new
independently initialized branch (not derived from production data) if
supported and independently verified. Never repurpose, unarchive, delete,
reset or clone either audited branch. Retain the three reviewed Render
staging services, with auto-deploy off; do not change current service settings
until the deployment stage is approved.

## 3. Offline packet (Windows)

From a committed clean checkout:
```powershell
node scripts/review-cloud-provisioning.mjs --plan
node --test scripts/tests/cloud-provisioning-review.test.mjs scripts/tests/cloud-runtime.test.mjs scripts/tests/cloud-staging-preparation.test.mjs scripts/tests/hosted-staging.test.mjs scripts/tests/staging-verification.test.mjs
```

Generate a packet outside the repository, using UTF-8 with no BOM (compatible
with Windows PowerShell 5.1):
```powershell
$packet = Join-Path $env:TEMP "crowdcast-staging-review.json"
$json = node scripts/review-cloud-provisioning.mjs --template
[System.IO.File]::WriteAllText($packet, ($json -join [Environment]::NewLine), [System.Text.UTF8Encoding]::new($false))
git rev-parse HEAD
notepad $packet
```

The same blank packet is in [examples/cloud-staging-review.example.json](examples/cloud-staging-review.example.json).
Fill only real independently reviewed evidence; keep unknown values null.
Type the exact clean commit SHA in reviewed_commit. Set stage to the next
stage being reviewed, not a later stage just to bypass prerequisites.
Budget values are integer USD cents, both must be 0, quota_fits must be true
after actual verified quota review. Each evidence value has just reference
(EV- followed by a distinct safe review identifier, e.g. EV-QUOTA-001)
and reviewed_on (UTC YYYY-MM-DD). Never put secrets, passwords, tokens, DSNs,
real customer data, screenshots or evidence contents into the packet.

Leave target null before a new environment exists. After separate approval
and creation, fill target with isolation (fresh_project or
fresh_independent_branch), project_id, branch_id, direct_host (new exact direct
Neon AWS host), database (crowdcast_staging_cloud_<suffix>), owner
(crowdcast_staging_owner). Name and TLS restrictions are mismatch guards,
not proof of independent ancestry. Verify provider metadata separately.

For deployment review, fill render with workspace, client, api, ml (the exact
reviewed Render workspace/service IDs), auto_deploy_off=true after review.
The validator pins the audited inventory; a changed service ID requires
independent review and a code update. Draft target or render fields may
remain null until their stage.

```powershell
node scripts/review-cloud-provisioning.mjs --review $packet
```

Incomplete packet exits 1 and reports only fixed missing gate names.
Complete packet exits 0 and reports COMPLETE FOR REVIEW, live evidence
unverified, approval NOT GRANTED and provisioning BLOCKED. No field can
grant approval. Review only a clean committed checkout; do not save packet
inside the repo. This command never calls cloud services or connects to SQL,
and has no --apply or deploy mode. Exit 0 must never be used as an
authorization signal or chained into an initializer or deploy command.

## 4. Future operator procedure (not authorized now)

**Target creation/initialization:** obtain explicit approval of target and
reviewed commit, create only the independently empty authorized staging
environment/owner, check quota and metadata again, confirm no services are
connected, review catalog and initializer. Apply only the existing
7E.12.1 guarded initializer after separate approval of its write operation.
If commit outcome is ambiguous, inspect the staging ledger and roles via
approved read-only review; never blindly rerun or reset. No production
database/grants are permitted.

**Credentials:** after initializer and restore evidence, the four roles
must be NOLOGIN. Verify their effective grants and exact staging target
again. Generate four independent high-entropy credentials in a trusted
password manager; use secure operator/provider credential workflow on
that approved target only. For psql, use interactive password prompts
(e.g. `\password crowdcast_cloud_staging_api_login` for that specific role)
rather than putting passwords in SQL source or shell history. Enable LOGIN
only for the reviewed dedicated role after its password and grants are
verified and separately authorized. Repeat for each role; never grant
CREATEROLE, CREATEDB, BYPASSRLS, superuser or cross-role membership. Check
actual role connections and transaction cleanup using 7E.12.2 read-only
verifier; keep worker and scheduler disabled. Do not share the owner
credential with any runtime. If a credential leaks, stop only authorized
staging services, revoke/rotate the affected credential under separate
approval, invalidate old connections as approved, then reverify actual grants.

**Backup/rollback:** before credential assignment or deployment, verify a
synthetic-only encrypted backup and a restore into a separate disposable
approved staging target; verify migration ledger checksums, fixture and
grant inventory without real customer data. Record restoration duration
and cleanup outcome. Provider history retention is not an independent
verified restore. Do not put backups or connection strings in Git, chat
or logs. If a step fails, preserve evidence and stop before the next stage.
Review rollback to exact known prior staging service commit/configuration
and disable newly introduced staging logins if approved. Do not reboot,
delete or change production, and do not automatically delete failed
resources. Review any new cleanup separately.

**Deployment:** after actual role login and Clerk mapping evidence, review
Render settings separately. Keep auto-deploy disabled. Only the approved
staging API and ML start commands from 7E.12.2 may use the new database;
migrations must not be part of API service startup. Do not run the worker,
forecast scheduler or model bootstrap. Separate owner/runtime secrets by
service; remove ambient DATABASE_URL and live provider credentials. Review
health routes, CORS/test Clerk, verified TLS, API-to-ML authentication and
rollback. Deploy only after explicit per-service approval (do not apply the
root render.yaml). Run the existing hosted GET-only verifier only after
the target is approved and identity/configuration are independently
verified. Never submit real visitor data or send notifications.

## 5. Limits

This review validates packet shape, freshness, commit binding, scope and
budget ceiling. It does not verify provider evidence, data provenance,
actual quota, role credentials, backup restoration or deployment state.
An incomplete or complete packet is never permission to mutate cloud
resources. Actual hosted isolation, positive multi-tenant flows, prospective
accuracy, provider reconciliation and release approval remain outstanding.
