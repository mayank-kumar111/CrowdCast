# Module 7E.12.11 — Provider compatibility and runtime risk decision

**2026-12-28 | Decision: defer hosted runtime release; retain strict isolation.**
This decision is repository-only. It does not authorize a provider exception,
credential enablement, cloud changes, RLS, delivery or tenant activation.

## Evidence and provider constraints

The independent synthetic Neon project and catalog results are recorded in
[7E.12.10](MODULE7E12_10_NEON_SYSTEM_ISOLATION_REVIEW.md). PR #62 merged at
`9c42aacf`; its code head `3a627f8` passed GitHub CI run 52244700598 and
user-confirmed Windows regression (402 tests, migration replay, local
disposable backup/restore and restored replay). This is not hosted recovery.

Official documentation reviewed on 2026-12-28:

- [Neon security overview](https://neon.com/docs/security/security-overview):
  managed `cloud_admin` owns postgres, template1 and built-in catalog
  functions; customer administrative roles cannot revoke PUBLIC privileges
  on those objects. Neon recommends independent projects for a hard
  boundary between application environments/databases.
- [Neon IP Allow](https://neon.com/docs/introduction/ip-allow) and
  [private networking](https://neon.com/docs/guides/neon-private-networking):
  network controls restrict connection origins, not effective PostgreSQL
  database privileges; these controls are on Scale, not Free. No paid
  service or upgrade is approved, and paying would not establish CONNECT
  denial to sibling databases.
- [PostgreSQL 18 privilege model](https://www.postgresql.org/docs/18/ddl-priv.html)
  and [pg_stat_statements](https://www.postgresql.org/docs/18/pgstatstatements.html):
  effective privileges include PUBLIC and inherited grants; statistics
  visibility is not identical to SQL text visibility. Do not assume a
  provider extension's exact behavior without evidence.

No supported customer-controlled remediation satisfying all existing
CONNECT, TEMP and provider-object denial gates was identified by this
documentation review. No provider support ticket was sent and no provider
function was invoked. Documentation cannot substitute for live verification.

## Residual risk and policy

| Finding | Consequence if enabled | Required disposition |
| --- | --- | --- |
| PUBLIC CONNECT to postgres and template1 | Runtime credentials could authenticate outside the application database | Hard CONNECT gate stays blocked |
| TEMP on postgres | Session objects/resource usage outside application database | Provider-supported denial or explicit bounded risk review |
| Monitoring relation access | Metadata/statistics exposure; query visibility not established for actual logins | Verify actual role visibility with synthetic evidence after separate approval |
| Executable provider functions | Side effects, information exposure and resource use not established | Provider confirmation of contract and documented privilege review; do not invoke unreviewed functions |
| Provider-managed drift | New objects/grants can expand access | Re-audit exact database, role and object inventory; fail closed on drift |
| Local-only backup | Cloud recoverability unknown | Separately approved isolated hosted recovery rehearsal |

Existing staging runtime login/group identities remain disabled as last
audited. Do not treat this document as a new live catalog check.

### Decision options for a future release

1. **Recommended now:** stop the hosted release path at this gate. Keep
   strict Node/Python checks and the local disposable PostgreSQL workflow.
   Continue product work with public/synthetic data and local mocks.
2. If hosted Neon is required, ask Neon support whether each residual
   privilege can be denied on this exact independently created project
   without affecting provider maintenance. Include the catalog findings,
   not credentials, PII, tokens or connection strings. If unavailable,
   the owner must explicitly accept the specific residual risks for a
   synthetic-only project before a separate narrowly scoped policy PR.
   No blanket database-name exceptions or environment-variable bypasses.
   Recheck identity, exact inventory, role memberships (including monitoring
   roles), effective schema/relation/function privileges, cross-database
   access and rollback/recovery; keep unexpected application database
   CONNECT denied. Never call that exception strict database isolation.
3. If hard per-database CONNECT denial is required, choose a separate
   operator-controlled PostgreSQL cluster that supports these grants and
   verify actual negative connections and privileges. Provisioning,
   cost, secrets, deployment and recovery each need separate review.

Owner risk acceptance for option 2 is **not granted**. Option 3 is
**not provisioned**. The proposed release policy remains strict target-only
CONNECT, dedicated non-owner roles, no elevated membership, verified TLS,
no production data, no live provider delivery, no tenant activation; hosted
runtime remains blocked until all applicable gates are independently met.

## Continue product development without loosening security

Module 8 design-system work may proceed in the existing branch using
local/synthetic fixtures only. Treat Module 7E as implementation-complete
for the current local readiness scope, **not cloud-release complete**.
Keep the hosted release backlog visible. Do not change authorization,
tenant visibility, booking semantics, receipt or scanner behavior, or
production infrastructure merely to make visual UI work possible.
Any change to runtime authorization or actual hosted activation remains a
separate explicitly reviewed milestone.

This is a documentation-only review. No new runtime code or migrations
were changed, so existing verified code-head test evidence is reused.
